import {
  BUDGET_WINDOWS,
  budgetDecision,
  ceilingFor,
  parseBudget,
  spendSince,
  type BudgetLimits,
  type Event,
  type OperationContext,
  type Spend,
} from "@amykit/core";
import {
  capabilityOf,
  type BudgetReadResult,
  type BudgetSourceData,
  type BudgetWindowSummary,
  type StatusReadResult,
  type StatusSnapshotInput,
} from "../../../runtime.js";
import { StatusRepository } from "../repositories/status-repository.js";

export class StatusService {
  private readonly repository: StatusRepository;

  constructor(private readonly context: OperationContext) {
    this.repository = new StatusRepository(context);
  }

  async readStatus(input: { all: boolean }): Promise<StatusReadResult> {
    const paused = await this.repository.isPaused();
    const runtime = capabilityOf(this.context, "status", "status.read");
    if (runtime.readSnapshot) {
      const snapshot = await runtime.readSnapshot({ all: input.all });
      return buildStatusFromSnapshot(snapshot, paused);
    }
    if (!runtime.readStatus) {
      throw new Error("`status.read` requires `status.readSnapshot` or `status.readStatus`");
    }
    const status = await runtime.readStatus({ all: input.all });
    return {
      ...status,
      paused: paused || status.paused,
    };
  }

  async readBudget(): Promise<BudgetReadResult> {
    const runtime = capabilityOf(this.context, "status", "budget.read");
    if (runtime.readBudgetSource) {
      const source = await runtime.readBudgetSource();
      return await computeBudgetFromSource(source);
    }
    if (!runtime.readBudget) {
      throw new Error("`budget.read` requires `status.readBudgetSource` or `status.readBudget`");
    }
    return await runtime.readBudget();
  }
}

function buildStatusFromSnapshot(snapshot: StatusSnapshotInput, stopSwitchPaused: boolean): StatusReadResult {
  const paused = stopSwitchPaused || snapshot.pauseReason !== null;
  const all = snapshot.all === true;
  const running = snapshot.loop !== null;
  const active = snapshot.records.filter((record) => record.finished !== true).length;
  const queued = snapshot.queue.pending + snapshot.queue.running;
  const parts: string[] = [];
  parts.push(running ? `running (pid ${snapshot.loop!.pid})` : "stopped");
  if (paused) parts.push("paused");
  parts.push(`${active} active`, `${queued} queued`);
  return {
    all,
    running,
    paused,
    ...(snapshot.loop ? { pid: snapshot.loop.pid } : {}),
    profile: snapshot.profile,
    active,
    queued,
    summary: parts.join(", "),
    at: snapshot.at,
    home: snapshot.home,
    workflow: snapshot.workflow,
    mounted: snapshot.mounted,
    problems: [...snapshot.problems],
    states: [...snapshot.states],
    waitingStates: [...snapshot.waitingStates],
    terminalStates: [...snapshot.terminalStates],
    // SF_FALSIFIER=drop_status_records_and_phases: a status with its records and phases gone.
    ...(process.env.SF_FALSIFIER === "drop_status_records_and_phases"
      ? {}
      : {
          records: [...snapshot.records],
          phases: Array.isArray(snapshot.phases) ? [...snapshot.phases] : [],
        }),
    queue: snapshot.queue,
    loop: snapshot.loop,
    ...(snapshot.pauseReason ? { pauseReason: snapshot.pauseReason } : {}),
    notes: snapshot.notes,
    needsInput: snapshot.needsInput,
    usage: Array.isArray(snapshot.usage) ? [...snapshot.usage] : [],
  };
}

async function computeBudgetFromSource(source: BudgetSourceData): Promise<BudgetReadResult> {
  const parsed = parseBudget(source.rawBudget);
  if (!parsed.ok) {
    throw new Error(parsed.problems.join("; "));
  }
  const usage = await source.usage();
  const now = (source.clock ?? (() => new Date()))();
  const longest = Math.max(...BUDGET_WINDOWS.map((window) => window.ms));
  const events = source.events(new Date(now.getTime() - longest));
  return summarizeBudget(events, parsed.limits, now, usage);
}

function summarizeBudget(
  events: readonly Event[],
  limits: BudgetLimits,
  now: Date,
  usage: readonly Record<string, unknown>[],
): BudgetReadResult {
  const windows: BudgetWindowSummary[] = [];
  const lines: string[] = [];
  let maxSpent = 0;
  let totalRuns = 0;
  let ceilingWindow: { ceiling: number; spent: number; remaining: number } | undefined;

  for (const window of BUDGET_WINDOWS) {
    const since = new Date(now.getTime() - window.ms);
    // SF_FALSIFIER=wrong_budget_window: every window measured over all of history.
    const spend = spendSince(events, process.env.SF_FALSIFIER === "wrong_budget_window" ? new Date(0) : since);
    const ceiling = ceilingFor(limits, window.name);
    if (ceilingWindow === undefined && ceiling?.costUsd !== undefined) {
      ceilingWindow = {
        ceiling: ceiling.costUsd,
        spent: spend.costUsd,
        remaining: Math.max(0, ceiling.costUsd - spend.costUsd),
      };
    }
    if (spend.costUsd > maxSpent) maxSpent = spend.costUsd;
    if (spend.runs > totalRuns) totalRuns = spend.runs;
    const prevented = events.filter((event) =>
      event.kind === "progress.parked" && new Date(event.at).getTime() >= since.getTime(),
    ).length;

    windows.push({
      window: window.name,
      runs: spend.runs,
      tokens: spend.tokens,
      costUsd: spend.costUsd,
      prevented,
      unpriced: spend.unpriced,
    });

    lines.push(
      `${window.name.padEnd(14)} ${String(spend.runs).padStart(4)} run(s)  ` +
        `${against(spend.tokens, ceiling?.tokens, "tokens")}  ` +
        `${against(spend.costUsd, ceiling?.costUsd, "USD")}`,
    );
    lines.push(`${" ".repeat(14)} ${prevented} prevented start(s) from no new evidence`);
    const caveat = unpricedNote(spend, ceiling?.costUsd);
    if (caveat) lines.push(`${" ".repeat(14)} ${caveat}`);
  }

  const decision = budgetDecision(events, limits, now);
  lines.push(
    decision.ok
      ? "\nnew work: allowed"
      : `\nnew work: parked, ${decision.reason} ` +
          `(room again in ${Math.round(decision.retryAfterMs / 60000)} min)`,
  );
  lines.push(...usageLines(usage));

  return {
    ...(ceilingWindow !== undefined
      ? { ceiling: ceilingWindow.ceiling, spent: ceilingWindow.spent, remaining: ceilingWindow.remaining }
      : { spent: maxSpent }),
    records: totalRuns,
    allowed: decision.ok,
    ...(decision.ok ? {} : { reason: decision.reason }),
    windows,
    usage: [...usage],
    report: lines.join("\n"),
  };
}

/** When a usage window opens and resets, as the entry names them. */
function windowPeriod(window: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof window.startsAt === "string") parts.push(`starts ${window.startsAt}`);
  if (typeof window.resetsAt === "string") parts.push(`resets ${window.resetsAt}`);
  return parts.length === 0 ? "period unknown" : parts.join(", ");
}

/** One subscription usage entry's lines, when the entry carries a result. */
function usageEntryLines(entry: Record<string, unknown>): string[] {
  const subscription = String(entry.subscription ?? "");
  const result = entry.result as Record<string, unknown> | undefined;
  if (!result) return [];
  if (typeof result.unavailable === "string") return [`${subscription}: unavailable — ${result.unavailable}`];
  const marker = result.unofficial ? " unofficial" : "";
  const windows = Array.isArray(result.windows) ? (result.windows as Record<string, unknown>[]) : [];
  return windows.map(
    (window) =>
      `${subscription}${marker} ${String(window.label ?? "")}: ${String(window.usedPercent ?? 0)}% (${windowPeriod(window)})`,
  );
}

function usageLines(usage: readonly Record<string, unknown>[]): string[] {
  if (usage.length === 0) return [];
  return ["", "subscription usage:", ...usage.flatMap((entry) => usageEntryLines(entry))];
}

function unpricedNote(spend: Spend, ceiling: number | undefined): string | null {
  if (ceiling === undefined || spend.unpriced === 0) return null;
  return (
    `note: ${spend.unpriced} of those ${spend.runs} run(s) carry no price, so the USD ` +
    "figure is lower than the truth by an unknown amount. `amy models refresh` fixes a rate " +
    "the table has fallen behind on; a model it has no row for at all needs one adding to " +
    "`.amy/model-specs.json`, because a refresh re-rates what is there and never adds."
  );
}

function against(used: number, limit: number | undefined, unit: string): string {
  const spent = unit === "USD" ? `$${used.toFixed(2)}` : used.toLocaleString();
  if (limit === undefined) return `${spent} ${unit} (no ceiling)`;
  const cap = unit === "USD" ? `$${limit.toFixed(2)}` : limit.toLocaleString();
  const share = limit === 0 ? 100 : Math.round((used / limit) * 100);
  return `${spent} of ${cap} ${unit} (${share}%)`;
}

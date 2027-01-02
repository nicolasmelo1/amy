import {
  invoke as runOperation,
  mount,
  operationContext,
  unmetNeeds,
  type Budget,
  type Engine,
  type HostServices,
  type Invocation,
  type Mounted,
  type Plugin,
  type Queue,
  type QueueItem,
  type StopSwitch,
  type Store,
  type WorkRecord,
} from "@amykit/core";
import { services } from "./contract.js";
import type {
  BudgetReadResult,
  QueueRuntime,
  ServicesRuntime,
  StatusReadResult,
  WorkLookSource,
  WorkMoveOutcome,
} from "./runtime.js";

/**
 * What a host mounts a machine with when it builds the machine itself:
 * the workflow, the ports already instantiated, and nothing read from
 * `config.yaml`, `amyHome` or `process.env`.
 */
export interface ProgrammaticMount {
  /** The workflow the host mounts, as the plugin that registers it. */
  readonly workflow?: Plugin;
  /**
   * The ports the host built, by kind: `store`, `queue`, `engine`, `notifier`,
   * `agent`, `budget`; `stopSwitch` rides the operation context instead.
   */
  readonly ports?: Readonly<Record<string, object | undefined>>;
  /** Other plugins mounted beside the workflow, when the host has any. */
  readonly plugins?: readonly Plugin[];
  /** Settings per plugin name, as the config would have sliced them. */
  readonly slices?: Readonly<Record<string, unknown>>;
  /** The runner, clock, log and paths the machine runs under. */
  readonly host?: HostServices;
  /** Capabilities the operations run on; built from the mounted ports when absent. */
  readonly runtime?: ServicesRuntime;
  /** The workflow label repeated in the boot refusal. */
  readonly workflowLabel?: string;
}

/** A machine that mounted, and the operations it answers. */
export interface MountedMachine {
  readonly ok: true;
  readonly mounted: Mounted;
  readonly engine: Engine;
  /** Runs one `@amykit/services` operation with the mounted ports. */
  invoke(id: string, input?: unknown): Promise<Invocation>;
}

export type ProgrammaticMountOutcome =
  | MountedMachine
  | { readonly ok: false; readonly problems: string[] };

/**
 * Mounts a machine from code: an explicit workflow and ports the host already
 * holds, refused by name when an engine, a workflow or a port the workflow
 * needs is missing, exactly as the command line refuses them.
 */
export async function mountMachine(input: ProgrammaticMount): Promise<ProgrammaticMountOutcome> {
  const stopSwitch = input.ports?.stopSwitch as StopSwitch | undefined;
  const workflow = input.workflow;
  const plugins = mountPlugins(input, workflow);
  const host = input.host ?? memoryHost();
  const outcome = await mount(plugins, input.slices ?? {}, host, {
    ...(input.workflowLabel ? { workflowLabel: input.workflowLabel } : {}),
    ...(workflow ? { workflowPlugin: workflow } : {}),
  });
  if (!outcome.ok) return { ok: false, problems: outcome.problems };

  const { mounted } = outcome;
  if (!mounted.engine) return { ok: false, problems: ["no plugin mounted an engine, so nothing can advance work"] };
  if (!mounted.workflow) return { ok: false, problems: ["no plugin mounted a workflow, so there is no order to follow"] };
  const unmet = unmetNeeds(mounted, mounted.workflow);
  if (unmet.length > 0) return { ok: false, problems: unmet };

  const runtime = input.runtime ?? runtimeFrom(mounted, stopSwitch, host.now);
  return {
    ok: true,
    mounted,
    engine: mounted.engine,
    invoke: async (id, value = {}) =>
      await runOperation(
        services,
        id,
        value,
        operationContext(services.operations.get(id) ?? { id, mount: true }, mounted.ports, stopSwitch, { host: runtime }),
      ),
  };
}

/**
 * The plugins in the order the host named them: ports first, so a workflow
 * that reads one while it registers finds it, then the host's plugins as they
 * were listed (a plugin that provides a port stays before the workflow that
 * consults it), and the explicit workflow at its place or after them.
 */
function mountPlugins(input: ProgrammaticMount, workflow: Plugin | undefined): Plugin[] {
  const listed = input.plugins ?? [];
  return [
    ...portPlugins(input.ports),
    ...listed,
    ...(workflow !== undefined && !listed.includes(workflow) ? [workflow] : []),
  ];
}

/**
 * One plugin per kind the host instantiated: a store, queue or engine takes
 * its own registration so the mount records it as the machine's own, and
 * every other port — the handbrake included in nothing — mounts by kind.
 */
function portPlugins(ports: ProgrammaticMount["ports"]): Plugin[] {
  const entries = Object.entries(ports ?? {}).filter(([kind, impl]) => kind !== "stopSwitch" && impl !== undefined);
  if (entries.length === 0) return [];
  return [
    {
      name: "@amykit/services",
      register(registry) {
        for (const [kind, impl] of entries) {
          if (kind === "engine") registry.engine(impl as Engine);
          else if (kind === "queue") registry.queue(impl as Queue);
          else if (kind === "store") registry.store(impl as Store);
          else registry.port(kind, impl as object);
        }
      },
    },
  ];
}

/** A host that runs nothing and keeps nothing, for a mount that brought its own ports. */
function memoryHost(): HostServices {
  return {
    runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
    now: () => new Date(),
    paths: { state: "" },
  };
}

/**
 * The capabilities `@amykit/services` operations run on, built from the
 * mounted ports: status and budget read the record store, the queue and the
 * budget; work looks at the queue and the store, and ticks the engine.
 */
function runtimeFrom(mounted: Mounted, stopSwitch: StopSwitch | undefined, now: () => Date): ServicesRuntime {
  const store = mounted.store;
  const queue = mounted.queue;
  const engine = mounted.engine;
  const budget = mounted.ports.get("budget") as Budget | undefined;
  return {
    status: {
      readStatus: async (input) => await statusOf(mounted, stopSwitch, input.all === true, now),
      readBudget: async () => budgetOf(budget, now()),
    },
    ...(queue ? { queue: queueRuntime(queue) } : {}),
    ...(store && queue && engine ? { work: workRuntime(store, queue, engine, now) } : {}),
  };
}

/** The queue operations' capability: the queue the host injected and its defaults. */
function queueRuntime(queue: Queue): QueueRuntime {
  return {
    openQueue: async () => queue,
    policy: async () => ({ retentionDays: 30, staleClaimMs: 30 * 60 * 1000 }),
  };
}

/** What the status operation reports off the mounted ports, without a daemon. */
async function statusOf(
  mounted: Mounted,
  stopSwitch: StopSwitch | undefined,
  all: boolean,
  now: () => Date,
): Promise<StatusReadResult> {
  const at = now();
  const workflow = mounted.workflow!;
  const records = mounted.store?.all() ?? [];
  const terminal = workflow.terminalStates;
  const active = records.filter((record) => !terminal.includes(record.state)).length;
  const queued = mounted.queue?.pending().length ?? 0;
  const paused = stopSwitch !== undefined && await stopSwitch.isRequested();
  const pauseReason = paused ? stopSwitch?.reason() : null;
  const summary = ["stopped", ...(paused ? ["paused"] : []), `${active} active`, `${queued} queued`].join(", ");
  return {
    all,
    running: false,
    paused,
    active,
    queued,
    summary,
    at: at.toISOString(),
    workflow: workflow.name,
    mounted: true,
    states: [...workflow.states],
    waitingStates: [...workflow.waitingStates],
    terminalStates: [...terminal],
    records: records.map((record) => ({ ...record }) as Record<string, unknown>),
    queue: {
      due: mounted.queue?.ready(at).length ?? 0,
      pending: mounted.queue?.pending().length ?? 0,
      running: runningOf(mounted.queue).length,
      finished: completedOf(mounted.queue).length,
    },
    ...(pauseReason ? { pauseReason } : {}),
  };
}

/** The budget the mounted port answers for: whether work may start, and why not. */
function budgetOf(budget: Budget | undefined, now: Date): BudgetReadResult {
  const decision = budget?.mayStart(now);
  if (!decision) return { spent: 0, records: 0 };
  return decision.ok
    ? { spent: 0, records: 0, allowed: true }
    : { spent: 0, records: 0, allowed: false, reason: decision.reason };
}

/** The work operation's capabilities: a look at the queue and store, a tick of the engine. */
function workRuntime(
  store: Store,
  queue: Queue,
  engine: Engine,
  now: () => Date,
): NonNullable<ServicesRuntime["work"]> {
  return {
    discoverOnTick: true,
    lookSource: async () => lookSourceOf(store, queue, now()),
    withSession: async (fn) =>
      await fn({
        onePass: async ({ discover }) => ({
          found: discover ? [...await engine.discover()] : [],
          moved: moveOf(await engine.tick()),
        }),
      }),
  };
}

/** Where a look reaches the queue and the store the host mounted. */
function lookSourceOf(store: Store, queue: Queue, now: Date): WorkLookSource {
  return {
    queue: {
      running: () => runningOf(queue),
      pending: () => queue.pending(),
      promote: (workId, at) => queue.promote(workId, at),
      enqueue: (request, at) => queue.enqueue(request, at),
    },
    store: {
      updateRecord: (workId, change) => {
        const record = store.load(workId);
        if (!record) return;
        const next = change(record as unknown as Record<string, unknown>);
        if (next !== undefined) store.save(next as unknown as WorkRecord);
      },
    },
    now,
  };
}

/** A queue's running items, when the queue it is can answer for them. */
function runningOf(queue: Queue | undefined): QueueItem[] {
  const asked = queue as { running?: () => QueueItem[] } | undefined;
  return typeof asked?.running === "function" ? asked.running() : [];
}

/** A queue's finished items, when the queue it is can answer for them. */
function completedOf(queue: Queue | undefined): QueueItem[] {
  const asked = queue as { completed?: () => QueueItem[] } | undefined;
  return typeof asked?.completed === "function" ? asked.completed() : [];
}

/** The engine's move as the work domain's discriminated result. */
function moveOf(result: unknown): WorkMoveOutcome {
  const tick = (result ?? {}) as Record<string, unknown>;
  switch (tick.kind) {
    case "worked":
      return {
        kind: "worked",
        workId: text(tick.workId),
        from: text(tick.from),
        to: text(tick.to),
        why: text(tick.why),
        ...(typeof tick.plan === "string" ? { plan: tick.plan } : {}),
        ...(typeof tick.retryAfterMs === "number" ? { retryAfterMs: tick.retryAfterMs } : {}),
      };
    case "failed":
      return { kind: "failed", workId: text(tick.workId), state: text(tick.state), error: text(tick.error) };
    case "parked":
      return {
        kind: "parked",
        workId: text(tick.workId),
        state: text(tick.state),
        reason: text(tick.reason),
        retryAfterMs: typeof tick.retryAfterMs === "number" ? tick.retryAfterMs : 0,
      };
    case "stopped":
      return { kind: "stopped", reason: text(tick.reason) };
    default:
      return { kind: "idle" };
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

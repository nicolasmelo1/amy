import { describePoke, poke } from "../poke.js";
import { DeclaredFailure, type OperationContext } from "@amykit/core";
import {
  capabilityOf,
  type WorkLookResult,
  type WorkMoveOutcome,
  type WorkPassOutcome,
  type WorkRunResult,
  type WorkRunStep,
  type WorkTickResult,
} from "../../../runtime.js";
import { WorkRepository } from "../repositories/work-repository.js";

/** Whether the run planted this mutation: a falsifier is a production branch. */
function planted(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
}

/**
 * The ceiling a run was asked for, read before anything opens a session.
 *
 * Only a whole, non-negative, safe integer written in digits is a number of
 * moves: `0` means no moves, and anything else is refused by the operation's
 * input schema before a pass or an agent could run.
 */
function runMaxOf(raw: string | undefined): number | undefined {
  // SF_FALSIFIER=skip_run_max_validation: whatever was typed becomes the ceiling.
  if (planted("skip_run_max_validation")) return Number(raw ?? "100");
  const text = raw ?? "100";
  if (!/^\d+$/.test(text)) return undefined;
  const moves = Number(text);
  return Number.isSafeInteger(moves) ? moves : undefined;
}

export class WorkService {
  private readonly repository: WorkRepository;

  constructor(private readonly context: OperationContext) {
    this.repository = new WorkRepository(context);
  }

  async look(input: { workId: string }): Promise<WorkLookResult> {
    const runtime = capabilityOf(this.context, "work", "work.look");
    const source = await runtime.lookSource?.();
    if (source === undefined) throw new Error("the work runtime offers no look source");
    const workId = input.workId;
    const outcome = poke(source.queue, workId, source.now ?? new Date());
    // A look is a person saying "try again": an attempt ceiling the record
    // gave up under is released, and the rest of the record stays as it was.
    // SF_FALSIFIER=skip_look_record_release: the look never releases a given-up record.
    if (process.env.SF_FALSIFIER !== "skip_look_record_release") {
      source.store.updateRecord(workId, (record) => {
        if (!record.gaveUp) return undefined;
        const { gaveUp: _released, ...rest } = record;
        return rest;
      });
    }
    return {
      ...(source.profile !== undefined ? { profile: source.profile } : {}),
      count: workId ? 1 : 0,
      items: workId ? [workId] : [],
      message: describePoke(workId, outcome),
    };
  }

  async tick(): Promise<WorkTickResult> {
    const runtime = capabilityOf(this.context, "work", "work.tick");
    if (runtime.withSession) {
      return await runtime.withSession(async (session) => {
        const pass = await session.onePass({ discover: runtime.discoverOnTick ?? true });
        return tickOf(pass);
      });
    }
    if (!runtime.tick) {
      throw new Error("`work.tick` requires `work.withSession` or `work.tick`");
    }
    return await runtime.tick({});
  }

  async run(input: { max: string }): Promise<WorkRunResult> {
    const runtime = capabilityOf(this.context, "work", "work.run");
    // The profile the runtime drives is resolved before an input is refused, so
    // an install with no runnable workflow answers that first, as it always has.
    await runtime.ensureRunnable?.();
    const requested = runMaxOf(input.max);
    if (requested === undefined) {
      throw new DeclaredFailure("work.invalid_max", "max must be a whole number of moves, 0 or more");
    }
    if (await this.repository.isPaused()) {
      return { ran: false, paused: true, processed: 0, summary: "paused by handbrake" };
    }
    if (runtime.withSession) {
      const max = requested;
      const steps: WorkRunStep[] = [];
      let processed = 0;
      let stopped = false;
      await runtime.withSession(async (session) => {
        let stopping = false;
        const stopSwitch = this.context.stopSwitch as { watch?: (cb: () => void) => () => void } | undefined;
        const unwatch = typeof stopSwitch?.watch === "function"
          ? stopSwitch.watch(() => {
              stopping = true;
              session.cancelRunning?.();
            })
          : undefined;
        try {
          for (let move = 0; move < max && !stopping; move += 1) {
            const pass = await session.onePass({ discover: runtime.discoverOnRun ?? true });
            steps.push({ found: [...pass.found], moved: pass.moved, ...(pass.missed ? { missed: pass.missed } : {}) });
            if (pass.moved.kind === "idle" || pass.moved.kind === "stopped") {
              // SF_FALSIFIER=skip_idle_termination: a run that spends its ceiling
              // on a queue with nothing in it.
              if (planted("skip_idle_termination")) continue;
              // A pass that ends the loop after the watcher fired still names the
              // stop and its reason; idle without an interruption stays idle.
              stopped = stopping;
              return;
            }
            processed += 1;
          }
          stopped = stopping;
        } finally {
          unwatch?.();
        }
      });
      // SF_FALSIFIER=report_requested_max_on_interrupt: an interrupted run reports its ceiling, not what it did.
      const interrupted = planted("report_requested_max_on_interrupt") ? max : processed;
      const summary = stopped
        ? `stopped after ${interrupted} move(s)`
        : steps.length > 0 && (steps.at(-1)!.moved.kind === "idle" || steps.at(-1)!.moved.kind === "stopped")
          ? `${processed} move(s), ${steps.at(-1)!.moved.kind}`
          : `stopped after ${processed} move(s)`;
      return {
        ran: true,
        paused: await this.repository.isPaused(),
        processed,
        summary,
        steps,
        max,
        stopped,
        ...(stopped ? { stopReason: this.context.stopSwitch?.reason() ?? undefined } : {}),
        failed: steps.some((step) => step.moved.kind === "failed"),
      };
    }
    if (!runtime.run) {
      throw new Error("`work.run` requires `work.withSession` or `work.run`");
    }
    return await runtime.run({ max: input.max });
  }
}

/** A pass as the tick operation reports it: the full move, what was found and what was missed. */
function tickOf(pass: WorkPassOutcome): WorkTickResult {
  // SF_FALSIFIER=discard_tick_transition_details: the pass keeps only its kind,
  // losing the transition, the work id, the miss and the parked reason.
  if (planted("discard_tick_transition_details")) {
    return { ticked: true, processed: 0, summary: pass.moved.kind };
  }
  return {
    ticked: true,
    processed: pass.moved.kind === "worked" ? 1 : 0,
    summary: tickSummary(pass.moved),
    found: [...pass.found],
    moved: pass.moved,
    ...(pass.missed ? { missed: pass.missed } : {}),
    failed: pass.moved.kind === "failed",
  };
}

/** One line over the domain result, never a bare kind. */
function tickSummary(moved: WorkMoveOutcome): string {
  switch (moved.kind) {
    case "idle":
      return "nothing due";
    case "stopped":
      return `stopped: ${moved.reason}`;
    case "worked":
      return `${moved.workId}  ${moved.from === moved.to ? moved.from : `${moved.from} -> ${moved.to}`}  ${moved.why}`;
    case "parked":
      return `${moved.workId}  ${moved.state}  parked: ${moved.reason}`;
    case "failed":
      return `${moved.workId}  ${moved.state}  failed: ${moved.error}`;
  }
}

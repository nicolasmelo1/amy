import { deadlineOf } from "@amykit/core";
import type { Engine } from "@amykit/core";

/** What one pass over the world found, and the move it made. */
export interface Pass<M = unknown> {
  readonly found: readonly string[];
  readonly moved: M;
  /**
   * Set when discovery ran out of time. The pass is still a pass: the work
   * already on the queue was advanced, and the caller says what it missed.
   */
  readonly missed?: { readonly host: string; readonly deadlineMs: number };
}

/**
 * What a pass may leave out.
 *
 * A skipped look is still a pass: the queue is advanced exactly as it would
 * have been, and only the look at the world waits for a later pass. The
 * daemon is the one caller that skips — `amy tick` and `amy run` look first —
 * because noticing work that arrived while nothing was due is why a pass
 * looks at all.
 */
export interface PassOptions {
  readonly discover?: boolean;
}

/** Whether the run planted this mutation: a falsifier is a production branch. */
function planted(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
}

/**
 * One pass: discover, then advance one item.
 *
 * `amy run`, `amy tick` and the daemon all look at the world the same way.
 * Work appears in the world rather than being handed over, so a pass that
 * only ticked would advance what is already queued and never notice the
 * ticket that arrived while nothing was due.
 *
 * A tracker that ran out of time is a discovery this pass did without, not a
 * reason to abandon the queue: the pass moves what it already holds, names
 * the host and deadline it missed, and the loop comes back to the world on
 * its next turn. An error that is not a deadline is a defect, and is thrown.
 */
export async function onePass<M = unknown>(engine: Engine, options: PassOptions = {}): Promise<Pass<M>> {
  if (options.discover === false) return { found: [], moved: await tickOnce<M>(engine) };

  let found: readonly string[] = [];
  let missed: { host: string; deadlineMs: number } | undefined;
  try {
    found = await engine.discover();
  } catch (error) {
    const deadline = deadlineOf(error);
    // SF_FALSIFIER=swallow_discovery_defect: a defect read as a missed look.
    if (deadline === undefined && !planted("swallow_discovery_defect")) throw error;
    missed = deadline === undefined
      ? { host: "unknown", deadlineMs: 0 }
      : { host: deadline.host, deadlineMs: deadline.deadlineMs };
    // SF_FALSIFIER=abandon_tick_after_discovery_deadline: the miss takes the
    // queued work with it, which is the one thing a missed look may not do.
    if (planted("abandon_tick_after_discovery_deadline")) return { found, moved: undefined as unknown as M };
  }
  const moved = await tickOnce<M>(engine);
  // SF_FALSIFIER=drop_discovery_missed: a pass that says nothing about the host.
  if (missed === undefined || planted("drop_discovery_missed")) return { found, moved };
  return { found, moved, missed };
}

/**
 * The one tick a pass makes.
 *
 * A tick that rejects is the tick's failure and reaches the caller even when
 * discovery was missed: reading it as an empty queue would hide the defect
 * behind the deadline that happened first.
 */
async function tickOnce<M>(engine: Engine): Promise<M> {
  try {
    return (await engine.tick()) as M;
  } catch (error) {
    // SF_FALSIFIER=swallow_tick_failure: a failed tick read as a quiet one.
    if (!planted("swallow_tick_failure")) throw error;
    return undefined as unknown as M;
  }
}

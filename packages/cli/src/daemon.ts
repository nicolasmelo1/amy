import fs from "node:fs";
import path from "node:path";
import { isDeadlineExceeded, processAlive, takeLock } from "@amykit/core";

/**
 * What is written down about the loop that is running.
 *
 * A file rather than a lock: it survives the process that wrote it, which is
 * the case worth handling — a machine that was rebooted mid-run leaves one
 * behind, and a second `amy start` has to be able to tell that from a loop
 * that is genuinely up.
 */
export interface DaemonRecord {
  pid: number;
  /** Which profile it is driving, so `amy status` says so without guessing. */
  workflow: string;
  startedAt: string;
}

export function readDaemon(file: string): DaemonRecord | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as DaemonRecord;
  } catch {
    return undefined;
  }
}

export function writeDaemon(file: string, record: DaemonRecord): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
}

export function clearDaemon(file: string): void {
  fs.rmSync(file, { force: true });
}

/** Claims a stopped daemon record without removing a newer loop's record. */
export function claimExitedDaemon(file: string, pid: number): DaemonRecord | undefined {
  const claim = `${file}.exited-${process.pid}`;
  try {
    fs.renameSync(file, claim);
  } catch {
    return undefined;
  }

  const record = readDaemon(claim);
  if (!record || record.pid !== pid || processAlive(record.pid)) {
    if (!fs.existsSync(file)) fs.renameSync(claim, file);
    else fs.rmSync(claim, { force: true });
    return undefined;
  }

  fs.rmSync(claim, { force: true });
  return record;
}

/**
 * Claims the short boundary where a loop becomes visible, or an update owns
 * the machine: a start cannot slip between an update's running check and its
 * package move. The core's lock is published whole, so a lock being taken is
 * never read as one its owner abandoned.
 */
export function claimDaemonBoundary(pidFile: string): (() => void) | undefined {
  const lock = takeLock(`${pidFile}.lock`);
  return lock ? () => lock.release() : undefined;
}

/** The loop that is running, or nothing — a record naming a dead pid is nothing. */
export function running(file: string): DaemonRecord | undefined {
  const record = readDaemon(file);
  if (!record) return undefined;
  if (processAlive(record.pid)) return record;

  // Cleared here rather than reported, because a stale file is not news: it
  // is what a reboot leaves behind, and the next `amy start` should just work.
  clearDaemon(file);
  return undefined;
}

/** A live record belongs to the profile that wrote it, not merely its path. */
export function runningForWorkflow(file: string, workflow: string): DaemonRecord | undefined {
  const record = running(file);
  return record?.workflow === workflow ? record : undefined;
}

/** What one loop needs from the process around it, so the order of its moves can be driven in a test. */
export interface Loop {
  readonly idleMs: number;
  stopping(): boolean;
  paused(): boolean;
  /** One pass: discovery, then a tick. Idle when there was nothing to do. */
  turn(): Promise<{ idle: boolean }>;
  /** Whether a fork or a workflow of your own changed since it was mounted. */
  changed(): boolean;
  /** Mounts again from the config alone; only ever called between two turns. */
  remount(): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** An iteration that did no work at all: no turn ran, so no pass was spent. */
  skipped?(): void;
}

/** Whether the run planted this mutation: a falsifier is a production branch. */
function planted(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
}

/**
 * Which work passes look at the world.
 *
 * The first one does, and then one after every `skip` busy or idle passes;
 * zero looks every pass. The count belongs to this loop: it starts with the
 * process rather than being written down, so a restart looks on its first
 * pass, and an iteration that did no work is not a pass and spends nothing.
 */
export class DiscoveryCadence {
  private passes = 0;

  constructor(private readonly skip: number) {}

  /** Whether this work pass discovers, counted from the first. */
  due(): boolean {
    const every = this.every();
    const look = planted("discover_one_pass_early")
      ? this.passes % every === every - 1
      : planted("delay_first_daemon_discovery")
        ? this.passes > 0 && this.passes % every === 0
        : this.passes % every === 0;
    this.passes += 1;
    return look;
  }

  /** The look this pass took: a discovery that ran out of time is still one. */
  took(missed: boolean): void {
    // SF_FALSIFIER=retry_discovery_immediately_after_miss: the miss is undone,
    // so the next pass asks the world again rather than waiting its cadence.
    if (missed && planted("retry_discovery_immediately_after_miss")) this.passes -= 1;
  }

  /** A paused, chat-only or unmounted iteration spends no skip. */
  skipped(): void {
    // SF_FALSIFIER=count_nonwork_iterations: those iterations are counted.
    if (planted("count_nonwork_iterations")) this.passes += 1;
  }

  private every(): number {
    if (planted("discover_on_every_daemon_pass")) return 1;
    // SF_FALSIFIER=ignore_daemon_discovery_setting: the shipped default always.
    const skip = planted("ignore_daemon_discovery_setting") ? 3 : this.skip;
    return skip + 1;
  }
}

/**
 * What the loop does with a turn that threw.
 *
 * A tracker that ran out of time is one failed pass, not the end of the
 * machine: it is said, waited on, and looked at again. Anything else is a
 * defect, and stays the caller's to see.
 */
function afterAFailedTurn(error: unknown): boolean {
  const deadline = isDeadlineExceeded(error);
  if (!deadline) {
    // SF_FALSIFIER=swallow_unrelated_turn_failure: a defect read as a pass.
    if (!planted("swallow_unrelated_turn_failure")) throw error;
    return true;
  }
  // SF_FALSIFIER=exit_on_turn_deadline: the deadline ends the loop.
  if (planted("exit_on_turn_deadline")) throw error;
  // SF_FALSIFIER=omit_turn_deadline_report: a loop that stopped looking silently.
  if (!planted("omit_turn_deadline_report")) console.error(`pass failed: ${(error as Error).message}`);
  // SF_FALSIFIER=skip_turn_deadline_wait: it looks again with no wait at all.
  return !planted("skip_turn_deadline_wait");
}

/**
 * The daemon's loop. A change to what is mounted is noticed at the top of a
 * pass and answered there (S17): a tick in progress always finishes on the
 * mount it started with, and the next one starts on the new mount.
 */
export async function runLoop(loop: Loop): Promise<void> {
  while (!loop.stopping()) {
    if (loop.paused()) {
      loop.skipped?.();
      await loop.sleep(loop.idleMs);
      continue;
    }
    if (loop.changed()) {
      await loop.remount();
      if (loop.stopping()) break;
    }
    let idle: boolean;
    try {
      ({ idle } = await loop.turn());
    } catch (error) {
      idle = afterAFailedTurn(error);
    }
    if (idle) await loop.sleep(loop.idleMs);
  }
}

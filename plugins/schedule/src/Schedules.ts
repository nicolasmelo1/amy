import fs from "node:fs";
import path from "node:path";
import { writeAtomically } from "@amykit/core";

/** One job: a cron, and the operation it calls when it is due. */
export interface Job {
  readonly name: string;
  readonly operation: string;
  readonly input: unknown;
  readonly missed: "once" | "skip";
  /** The cron and zone its times are read from, as written: another one is another set of times. */
  readonly when: string;
  /** The first due time after `after`, in the job's own zone. Held apart so a test can plant a wrong clock. */
  next(after: Date): Date | null;
}

/** The instant up to which each job's due times are dealt with, and the cron and zone they were read from, by job. */
export type ScheduleState = Record<string, { readonly through: string; readonly when: string }>;

export interface ScheduleStore {
  /** Throws when the state exists and cannot be read: firing on a guess would fire twice. */
  read(): ScheduleState;
  write(state: ScheduleState): void;
}

/**
 * The most due times one job walks in one turn. A year asleep under a
 * one-minute cron is half a million of them, and walking them all freezes the
 * loop; past this the rest are not listed, and the line says there were more.
 */
const MAX_TIMES = 1000;

/** What a firing and a skipped time say to the event log. */
export type ScheduleEvent =
  | { kind: "schedule.fired"; detail: { job: string; operation: string; due: string; coalesced: number; more?: boolean; error?: string } }
  | { kind: "schedule.skipped"; detail: { job: string; due: string; more?: boolean } };

export interface SchedulesOptions {
  readonly jobs: readonly Job[];
  readonly store: ScheduleStore;
  readonly now: () => Date;
  /** How late a due time may run and still be on time. */
  readonly graceMs: number;
  /** Calls the job's operation; answers the refusal, or nothing when it ran. */
  fire(job: Job): Promise<string | undefined>;
  record(event: ScheduleEvent): void;
  report(message: string): void;
}

/**
 * The jobs of one profile, asked once each turn of its loop.
 *
 * A job's state is the instant its due times were last dealt with. It is
 * written before anything fires, so a crash between the two loses a firing
 * and never repeats one. A due time further past than `graceMs` was missed
 * while the loop was not running: `once` folds every one in a gap into a
 * single catch-up, `skip` records each and runs none.
 */
export class Schedules {
  private unreadable: string | undefined;

  constructor(private readonly options: SchedulesOptions) {}

  async ask(): Promise<void> {
    let found: Found[];
    try {
      found = this.settle(this.options.now());
    } catch (error) {
      this.cannotRead(error);
      return;
    }
    for (const times of found) await this.run(times);
  }

  /** What is due, with every job's state moved past it and written before anything fires. */
  private settle(at: Date): Found[] {
    const { jobs, store } = this.options;
    const graceMs = process.env.SF_FALSIFIER === "once_fires_every_missed_time" ? Number.POSITIVE_INFINITY : this.options.graceMs;
    const state = store.read();
    const fresh = Object.keys(state).length === 0;
    const found: Found[] = [];
    let changed = false;
    for (const job of jobs) {
      const through = dealtWith(job, state);
      const times = through === undefined ? undefined : dueSince(job, new Date(through), at, graceMs);
      // First sight of a job: nothing before it was ever due for it.
      if (through === undefined || times) {
        state[job.name] = { through: at.toISOString(), when: job.when };
        changed = true;
      }
      if (times) found.push(times);
    }
    if (changed && !(process.env.SF_FALSIFIER === "refires_after_restart" && !fresh)) store.write(state);
    this.unreadable = undefined;
    return found;
  }

  /** Said once per cause, not every turn; and nothing fires until it is fixed. */
  private cannotRead(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== this.unreadable) this.options.report(`schedules did not run: ${message}`);
    this.unreadable = message;
  }

  private async run({ job, onTime, late, more }: Found): Promise<void> {
    if (job.missed === "skip") {
      late.forEach((time, i) => this.options.record({ kind: "schedule.skipped", detail: { job: job.name, due: time.toISOString(), ...(more && i === late.length - 1 ? { more } : {}) } }));
      for (const time of onTime) await this.fire(job, time, 0, false);
    } else if (onTime.length === 0) {
      // A gap with nothing on time after it: one catch-up, for the latest time it held.
      await this.fire(job, late[late.length - 1]!, late.length - 1, more);
    } else {
      // The gap is folded into the first time that is on time, so a gap and the time
      // after it are one firing and not two.
      for (const [i, time] of onTime.entries()) await this.fire(job, time, i === 0 ? late.length : 0, i === 0 && more);
    }
  }

  private async fire(job: Job, time: Date, coalesced: number, more: boolean): Promise<void> {
    if (process.env.SF_FALSIFIER === "fire_nothing") return;
    let error: string | undefined;
    try {
      error = await this.options.fire(job);
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : String(thrown);
    }
    this.options.record({
      kind: "schedule.fired",
      detail: { job: job.name, operation: job.operation, due: time.toISOString(), coalesced, ...(more ? { more } : {}), ...(error === undefined ? {} : { error }) },
    });
  }
}

/** One job's due times in a turn, told apart by whether they are still on time. */
interface Found {
  readonly job: Job;
  readonly onTime: Date[];
  readonly late: Date[];
  readonly more: boolean;
}

/**
 * The instant a job's due times are dealt with up to, nothing for one first seen.
 *
 * A job whose cron or zone was edited is first seen too: the times its new cron
 * names before the edit were never due, and would all read as missed.
 */
function dealtWith(job: Job, state: ScheduleState): string | undefined {
  const kept = state[job.name];
  if (kept?.when !== job.when && process.env.SF_FALSIFIER !== "edited_job_keeps_its_gap") return undefined;
  return kept?.through;
}

/** What a job has come due for since `through`, nothing when nothing. */
function dueSince(job: Job, through: Date, at: Date, graceMs: number): Found | undefined {
  const { times, more } = dueTimes(job, through, at);
  if (times.length === 0) return undefined;
  const isLate = (time: Date) => at.getTime() - time.getTime() > graceMs;
  return { job, onTime: times.filter((time) => !isLate(time)), late: times.filter(isLate), more };
}

/** The due times after `through` up to and including `at`, oldest first, and whether more followed the cap. */
function dueTimes(job: Job, through: Date, at: Date): { times: Date[]; more: boolean } {
  const times: Date[] = [];
  let next = job.next(through);
  for (; next !== null && next.getTime() <= at.getTime() && times.length < MAX_TIMES; next = job.next(next)) times.push(next);
  return { times, more: next !== null && next.getTime() <= at.getTime() };
}

/** The state as one JSON file under the profile's state, replaced whole, so a crash leaves the old one. */
export class FileScheduleStore implements ScheduleStore {
  constructor(private readonly file: string) {}

  read(): ScheduleState {
    let text: string;
    try {
      text = fs.readFileSync(this.file, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw new Error(`${this.file} cannot be read: ${(error as Error).message}`, { cause: error });
    }
    try {
      const state: unknown = JSON.parse(text);
      if (typeof state !== "object" || state === null || Array.isArray(state)) throw new Error("it is not a mapping of job to instant");
      return state as ScheduleState;
    } catch (error) {
      throw new Error(`${this.file} is not readable state: ${(error as Error).message}`, { cause: error });
    }
  }

  write(state: ScheduleState): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    writeAtomically(this.file, JSON.stringify(state, null, 2));
  }
}

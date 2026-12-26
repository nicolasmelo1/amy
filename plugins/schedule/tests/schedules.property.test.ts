import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Job, ScheduleEvent, ScheduleState, ScheduleStore } from "../src/index.js";
// Loaded when the file is, so a module not written yet fails each test on its first use, as an assertion, and not the whole file.
const { Schedules, readJobs } = await import("../src/index.js").catch(() => ({}) as never);
type Schedules = import("../src/index.js").Schedules;

const MINUTE = 60_000;
const GRACE = 5 * MINUTE;

/** A store that keeps its state in memory, and so outlives the Schedules a restart replaces. */
class MemoryStore implements ScheduleStore {
  protected state: ScheduleState = {};
  read(): ScheduleState {
    return { ...this.state };
  }
  write(state: ScheduleState): void {
    this.state = { ...state };
  }
}

/** One loop's world: a clock the test moves, and everything its schedules said and fired. */
function world(store: ScheduleStore, jobs: readonly Job[], graceMs = GRACE) {
  const clock = { at: new Date(0) };
  const events: ScheduleEvent[] = [];
  const fired: { job: string; due: Date; at: Date }[] = [];
  /** A loop start: new schedules over the same state, as a restart is. */
  const start = () => new Schedules({
    jobs,
    store,
    now: () => clock.at,
    graceMs,
    fire: async () => undefined,
    record: (event) => {
      events.push(event);
      if (event.kind === "schedule.fired") fired.push({ job: event.detail.job, due: new Date(event.detail.due), at: clock.at });
    },
    report: () => {},
  });
  return { clock, events, fired, start };
}

const jobsOf = (cron: string, missed: "once" | "skip", timezone = "UTC") =>
  readJobs({ jobs: { job: { cron, operation: "test.queue-item", missed, timezone } } });

const CRONS = ["*/30 * * * *", "0 * * * *", "0 9 * * 1", "30 2 * * *", "15 10 1 * *", "*/20 8-18 * * 1-5"];
const START = new Date("2026-12-01T00:00:00.000Z");

/** The due times of a job in a window, read straight from its cron. */
function duesIn(job: Job, after: Date, through: Date): Date[] {
  const times: Date[] = [];
  for (let next = job.next(after); next !== null && next <= through; next = job.next(next)) times.push(next);
  return times;
}

describe("a schedule over any wake times", () => {
  const FALSIFIER = "refires_after_restart";
  const planted = process.env.SF_FALSIFIER === FALSIFIER;

  /** The mutation the property must reject: a state that never moves past the first look, so a restart finds the same times due. */
  class ForgetfulStore extends MemoryStore {
    override write(state: ScheduleState): void {
      if (Object.keys(this.state).length === 0) super.write(state);
    }
  }

  it("fires no due time twice across restarts, and none before it is due (refires_after_restart)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CRONS),
        fc.constantFrom<"once" | "skip">("once", "skip"),
        fc.array(fc.integer({ min: 0, max: 3 * 24 * 60 }), { minLength: 1, maxLength: 12 }),
        async (cron, missed, gaps) => {
          const { clock, fired, start } = world(planted ? new ForgetfulStore() : new MemoryStore(), jobsOf(cron, missed));
          clock.at = START;
          await start().ask();
          for (const gap of gaps) {
            clock.at = new Date(clock.at.getTime() + gap * MINUTE);
            // Every wake is a restart of the loop over the state it left.
            await start().ask();
          }
          const dues = fired.map(({ due }) => due.getTime());
          expect(new Set(dues).size).toBe(dues.length);
          for (const firing of fired) expect(firing.due.getTime()).toBeLessThanOrEqual(firing.at.getTime());
        },
      ),
    );
  }, 120_000);
});

describe("a schedule over any gap the loop was down", () => {
  const FALSIFIER = "once_fires_every_missed_time";
  const planted = process.env.SF_FALSIFIER === FALSIFIER;

  /** The mutation the property must reject: no time is ever late, so every missed one fires on its own. */
  const grace = planted ? Number.POSITIVE_INFINITY : GRACE;

  it("fires exactly one catch-up under once and none under skip, saying each skipped time (once_fires_every_missed_time)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CRONS),
        fc.constantFrom<"once" | "skip">("once", "skip"),
        fc.integer({ min: 6, max: 10 * 24 * 60 }),
        async (cron, missed, gap) => {
          const jobs = jobsOf(cron, missed);
          const { clock, events, fired, start } = world(new MemoryStore(), jobs, grace);
          clock.at = START;
          await start().ask();
          const wake = new Date(START.getTime() + gap * MINUTE);
          clock.at = wake;
          await start().ask();

          const dues = duesIn(jobs[0]!, START, wake);
          const late = dues.filter((due) => wake.getTime() - due.getTime() > GRACE).map((due) => due.toISOString());
          const onTime = dues.length - late.length;
          const skipped = events.flatMap((event) => (event.kind === "schedule.skipped" ? [event.detail.due] : []));
          const folded = events.flatMap((event) => (event.kind === "schedule.fired" ? [event.detail.coalesced] : []));

          // A gap is one firing: a catch-up when nothing on time follows it, else part of the first time that is.
          expect(fired.length).toBe(missed === "once" && onTime === 0 && late.length > 0 ? 1 : onTime);
          expect(skipped).toEqual(missed === "skip" ? late : []);
          // Every due time is a firing, or folded into one, or skipped: none is lost and none is counted twice.
          expect(fired.length + folded.reduce((sum, n) => sum + n, 0) + skipped.length).toBe(dues.length);
        },
      ),
    );
  }, 120_000);
});

describe("a schedule in a zone with daylight saving", () => {
  const FALSIFIER = "dst_fires_twice";
  const planted = process.env.SF_FALSIFIER === FALSIFIER;

  /** Each zone, with the day its clocks went back and the day they went forward in 2026. */
  const ZONES = [
    { zone: "America/New_York", days: ["2026-11-01", "2026-03-08"] },
    { zone: "Europe/Berlin", days: ["2026-10-25", "2026-03-29"] },
    { zone: "Australia/Sydney", days: ["2026-04-05", "2026-10-04"] },
  ];

  // Built once per zone: constructing a formatter is what costs, not using one.
  const dates = new Map<string, Intl.DateTimeFormat>();
  const times = new Map<string, Intl.DateTimeFormat>();
  const formatter = (cache: Map<string, Intl.DateTimeFormat>, zone: string, options: Intl.DateTimeFormatOptions) =>
    cache.get(zone) ?? cache.set(zone, new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options })).get(zone)!;
  const localDate = (zone: string, at: Date) => formatter(dates, zone, { year: "numeric", month: "2-digit", day: "2-digit" }).format(at).split("/").reverse().join("-");
  const localTime = (zone: string, at: Date) => formatter(times, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

  /** The mutation the property must reject: the wall clock matched minute by minute, so a repeated hour counts twice and a skipped one never. */
  function wallClock(job: Job, zone: string, hour: number, minute: number): Job {
    const wanted = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    return {
      ...job,
      next(after) {
        for (let at = new Date(Math.floor(after.getTime() / MINUTE) * MINUTE + MINUTE); at.getTime() < after.getTime() + 3 * 24 * 60 * MINUTE; at = new Date(at.getTime() + MINUTE)) {
          if (localTime(zone, at) === wanted) return at;
        }
        return null;
      },
    };
  }

  it("fires a fixed time once on the repeated hour and once after the skipped one (dst_fires_twice)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ZONES),
        fc.nat({ max: 1 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 0, max: 59 }),
        async ({ zone, days }, which, hour, minute) => {
          const cron = `${minute} ${hour} * * *`;
          const real = jobsOf(cron, "once", zone)[0]!;
          const job = planted ? wallClock(real, zone, hour, minute) : real;
          const { clock, fired, start } = world(new MemoryStore(), [job]);
          const day = new Date(`${days[which]}T00:00:00.000Z`);
          clock.at = new Date(day.getTime() - 3 * 24 * 60 * MINUTE);
          const loop = start();
          await loop.ask();
          // Looked at every five minutes, as a loop that is never down.
          for (const end = day.getTime() + 3 * 24 * 60 * MINUTE; clock.at.getTime() < end; ) {
            clock.at = new Date(clock.at.getTime() + 5 * MINUTE);
            await loop.ask();
          }

          // The day before, the day itself and the day after, each whole in the zone.
          const counts = new Map<string, number>();
          for (const { due } of fired) counts.set(localDate(zone, due), (counts.get(localDate(zone, due)) ?? 0) + 1);
          for (const offset of [-1, 0, 1]) {
            const date = new Date(day.getTime() + offset * 24 * 60 * MINUTE).toISOString().slice(0, 10);
            expect({ date, fired: counts.get(date) ?? 0 }).toEqual({ date, fired: 1 });
          }
        },
      ),
      { numRuns: 40 },
    );
  }, 120_000);
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { Event, EventLog, HostServices, NodeCommandRunner, Plugin, checkEvent, defineOperation, mount } from "@amykit/core";
import { FileQueue, plugin as fileQueue } from "@amykit/plugin-file-queue";
import type { ScheduleEvent, ScheduleState } from "../src/index.js";
// Loaded when the file is, so a module not written yet fails each test on its first use, as an assertion, and not the whole file.
const { FileScheduleStore, Schedules, plugin: schedule, readJobs } = await import("../src/index.js").catch(() => ({}) as never);
type FileScheduleStore = import("../src/index.js").FileScheduleStore;
type Schedules = import("../src/index.js").Schedules;

/** An operation that does what `amy btw` does to the queue and nothing else: one item, named by its input. */
const enqueueItem = defineOperation({
  id: "test.queue-item",
  domain: "test",
  summary: "puts one item on the queue",
  description: "writes the queue and nothing else",
  input: z.object({ text: z.string() }),
  output: z.object({ queued: z.boolean() }),
  errors: { "test.refused": { description: "the text is refused" } },
  writes: ["queue"],
  mount: true,
  http: { method: "post", path: "/test/queue-item" },
  examples: [{ summary: "one", input: { text: "weekly" }, output: { queued: true } }],
  async handler({ text }, context) {
    const queue = context.port("queue") as FileQueue;
    queue.enqueue({ workId: text, reason: "scheduled" }, new Date());
    return { queued: true };
  },
});

const operations: Plugin = { name: "test-operations", operations: [enqueueItem], register() {} };

/** A log that keeps what it is told, so a test reads what the schedule said. */
class KeptLog implements EventLog {
  readonly events: Event[] = [];
  append(event: Event): void {
    this.events.push(event);
  }
  read(): Event[] {
    return this.events;
  }
}

const MONDAY_NINE = { monday: { cron: "0 9 * * 1", operation: "test.queue-item", input: { text: "weekly" }, timezone: "UTC" } };

let root: string;
let at: Date;
let log: KeptLog;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-"));
  at = new Date("2026-12-07T08:58:00.000Z");
  log = new KeptLog();
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** A profile with a queue, the schedule and an operation to call, on a clock the test moves. */
async function profile(jobs: Record<string, unknown>, settings: Record<string, unknown> = {}) {
  const host: HostServices = { runner: new NodeCommandRunner(), now: () => at, log, paths: { state: root } };
  const outcome = await mount([fileQueue, schedule, operations], { "@amykit/plugin-schedule": { jobs, ...settings } }, host);
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const schedules = outcome.mounted.contributions.get("schedule")!.get("schedule") as Schedules;
  return { schedules, queue: outcome.mounted.queue as FileQueue };
}

describe("a job that comes due", () => {
  it("puts one item on its profile's queue at the first turn at or after its time, by calling its operation with its input (schedule_fires_a_due_job)", async () => {
    const { schedules, queue } = await profile(MONDAY_NINE);

    await schedules.ask();
    at = new Date("2026-12-07T08:59:30.000Z");
    await schedules.ask();
    expect(queue.pending()).toEqual([]);

    at = new Date("2026-12-07T09:00:20.000Z");
    await schedules.ask();
    expect(queue.pending().map((item) => item.workId)).toEqual(["weekly"]);

    at = new Date("2026-12-07T09:01:20.000Z");
    await schedules.ask();
    expect(queue.pending()).toHaveLength(1);
  });

  it("says what it did in lines the event contract accepts", async () => {
    const { schedules } = await profile(MONDAY_NINE);
    await schedules.ask();
    at = new Date("2026-12-07T09:00:20.000Z");
    await schedules.ask();

    expect(log.events).toEqual([
      { at: "2026-12-07T09:00:20.000Z", kind: "schedule.fired", detail: { job: "monday", operation: "test.queue-item", due: "2026-12-07T09:00:00.000Z", coalesced: 0 } },
    ]);
    expect(log.events.flatMap((event) => checkEvent(event))).toEqual([]);
  });

  it("carries the refusal in the line and waits for its next due time", async () => {
    const { schedules, queue } = await profile({ monday: { ...MONDAY_NINE.monday, input: { text: 7 } } });
    await schedules.ask();
    at = new Date("2026-12-07T09:00:20.000Z");
    await schedules.ask();
    at = new Date("2026-12-07T09:01:20.000Z");
    await schedules.ask();

    expect(queue.pending()).toEqual([]);
    expect(log.events).toHaveLength(1);
    expect(log.events[0]!.detail?.error).toContain("test.queue-item");
  });

  it("fires nothing for a time before the job was first seen", async () => {
    at = new Date("2026-12-07T09:30:00.000Z");
    const { schedules, queue } = await profile(MONDAY_NINE);
    await schedules.ask();

    expect(queue.pending()).toEqual([]);
  });
});

describe("a gap the loop was down for", () => {
  it("is one firing with the time after it that is on time, not a catch-up and another", async () => {
    at = new Date("2026-12-07T05:30:00.000Z");
    const { schedules, queue } = await profile({ hourly: { cron: "0 * * * *", operation: "test.queue-item", input: { text: "hourly" }, timezone: "UTC" } });
    await schedules.ask();
    at = new Date("2026-12-07T09:02:00.000Z");
    await schedules.ask();

    expect(queue.pending()).toHaveLength(1);
    expect(log.events).toMatchObject([{ kind: "schedule.fired", detail: { due: "2026-12-07T09:00:00.000Z", coalesced: 3 } }]);
  });

  /** A job on every minute, asked once at the start and once a year later. */
  async function ayearAsleep(missed: "once" | "skip") {
    const events: ScheduleEvent[] = [];
    let state: ScheduleState = {};
    let now = new Date("2026-01-01T00:00:00.000Z");
    const schedules = new Schedules({
      jobs: readJobs({ jobs: { minute: { cron: "* * * * *", operation: "test.queue-item", missed, timezone: "UTC" } } }),
      store: { read: () => ({ ...state }), write: (next) => void (state = { ...next }) },
      now: () => now,
      graceMs: 5 * 60 * 1000,
      fire: async () => undefined,
      record: (event) => void events.push(event),
      report: () => {},
    });
    await schedules.ask();
    now = new Date("2027-01-01T00:00:00.000Z");
    const started = Date.now();
    await schedules.ask();
    return { events, took: Date.now() - started, state };
  }

  it("is walked a bounded number of times, and says that there were more, under once", async () => {
    const { events, took, state } = await ayearAsleep("once");

    expect(took).toBeLessThan(5000);
    expect(events).toMatchObject([{ kind: "schedule.fired", detail: { coalesced: 999, more: true } }]);
    expect(state.minute?.through).toBe("2027-01-01T00:00:00.000Z");
  });

  it("is walked a bounded number of times, and says that there were more, under skip", async () => {
    const { events, took } = await ayearAsleep("skip");

    expect(took).toBeLessThan(5000);
    expect(events).toHaveLength(1000);
    expect(events.every((event) => event.kind === "schedule.skipped")).toBe(true);
    expect(events.filter((event) => event.detail.more)).toEqual([events[999]]);
    expect(events.flatMap((event) => checkEvent({ at: "2027-01-01T00:00:00.000Z", ...event }))).toEqual([]);
  });
});

describe("a job somebody edited", () => {
  const THURSDAY = new Date("2026-12-10T15:00:00.000Z");
  const daily = { ...MONDAY_NINE.monday, cron: "0 9 * * *" };

  for (const [edited, missed] of [
    [{ monday: daily }, "once"],
    [{ monday: daily }, "skip"],
    [{ monday: { ...MONDAY_NINE.monday, cron: "0 9 * * 1", timezone: "Asia/Tokyo" } }, "once"],
  ] as const) {
    it(`starts over from the edit, firing and skipping no time before it: ${edited.monday.cron} ${edited.monday.timezone} ${missed} (an_edited_job_starts_over)`, async () => {
      const before = await profile(MONDAY_NINE, { missed });
      await before.schedules.ask();
      at = new Date("2026-12-07T09:00:20.000Z");
      await before.schedules.ask();
      expect(log.events).toHaveLength(1);

      // The loop restarts over the state it left, with the job edited: a zone further east has had a Monday since.
      at = edited.monday.timezone === "UTC" ? THURSDAY : new Date("2026-12-14T03:00:00.000Z");
      const after = await profile(edited, { missed });
      await after.schedules.ask();
      expect(log.events).toHaveLength(1);

      at = new Date(edited.monday.timezone === "UTC" ? "2026-12-11T09:00:20.000Z" : "2026-12-21T00:00:20.000Z");
      await after.schedules.ask();
      expect(log.events).toHaveLength(2);
      expect(log.events[1]).toMatchObject({ kind: "schedule.fired", detail: { coalesced: 0 } });
    });
  }

  it("keeps its place when anything else about it changes (an_edited_job_starts_over)", async () => {
    const before = await profile(MONDAY_NINE);
    await before.schedules.ask();
    at = new Date("2026-12-07T10:00:00.000Z");
    const after = await profile({ monday: { ...MONDAY_NINE.monday, input: { text: "renamed" } } });
    await after.schedules.ask();

    expect(after.queue.pending().map((item) => item.workId)).toEqual(["renamed"]);
  });
});

describe("a state that cannot be read", () => {
  it("fires nothing until it is fixed, rather than firing twice, and says so once", async () => {
    const { schedules, queue } = await profile(MONDAY_NINE);
    await schedules.ask();
    fs.writeFileSync(path.join(root, "schedules.json"), "{ not json", "utf-8");
    const said: string[] = [];
    const error = console.error;
    console.error = (line: string) => said.push(line);
    try {
      at = new Date("2026-12-07T09:00:20.000Z");
      await schedules.ask();
      at = new Date("2026-12-07T09:01:20.000Z");
      await schedules.ask();
    } finally {
      console.error = error;
    }

    expect(queue.pending()).toEqual([]);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("schedules.json");
  });

  it("is named by the doctor's check", async () => {
    fs.writeFileSync(path.join(root, "schedules.json"), "[]", "utf-8");
    const check = schedule.checks![0]!;

    const result = await check.run({ state: root, home: root, settings: {}, out: { line() {}, error() {} } });

    expect(result).toMatchObject({ ok: false });
    expect(result.detail).toContain("schedules.json");
    expect(() => new FileScheduleStore(path.join(root, "schedules.json")).read()).toThrow("not a mapping");
  });
});

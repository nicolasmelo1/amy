import { describe, expect, it } from "vitest";
import { z } from "zod";
import { HostServices, NodeCommandRunner, Plugin, defineOperation, mount } from "@amykit/core";
import { plugin as fileQueue } from "@amykit/plugin-file-queue";
// Loaded when the file is, so a module not written yet fails each test on its first use, as an assertion, and not the whole file.
const { plugin: schedule } = await import("../src/index.js").catch(() => ({}) as never);

/** An operation declared to write what the test says, to be named by a job. */
function operation(id: string, writes: string[]) {
  return defineOperation({
    id,
    domain: "test",
    summary: "does something",
    description: "does something",
    input: z.object({}),
    output: z.object({}),
    writes,
    http: { method: "post", path: `/${id}` },
    examples: [{ summary: "one", input: {}, output: {} }],
    async handler() {
      return {};
    },
  });
}

const operations: Plugin = {
  name: "test-operations",
  operations: [operation("test.queue-only", ["queue"]), operation("test.queue-and-store", ["queue", "store"]), operation("test.read", [])],
  register() {},
};

const host: HostServices = { runner: new NodeCommandRunner(), now: () => new Date("2026-12-07T08:00:00.000Z"), paths: { state: "/state" }, readOnly: true };

/** What mounting this schedule's settings says, as the refusal or as nothing. */
async function mounting(jobs: Record<string, unknown>, settings: Record<string, unknown> = {}): Promise<string> {
  const outcome = await mount([fileQueue, schedule, operations], { "@amykit/plugin-schedule": { jobs, ...settings } }, host);
  return outcome.ok ? "" : outcome.problems.join("\n");
}

const job = { cron: "0 9 * * 1", operation: "test.queue-only" };

describe("a job's operation", () => {
  it("mounts when it writes only the queue", async () => {
    expect(await mounting({ monday: job })).toBe("");
  });

  it("is refused, naming the job and the operation, when nothing mounted it (schedule_refuses_unmounted_operations)", async () => {
    const problem = await mounting({ monday: { ...job, operation: "test.nowhere" } });

    expect(problem).toContain("monday");
    expect(problem).toContain("test.nowhere");
  });

  it("is refused, naming the job and the operation, when it writes anything besides the queue (schedule_refuses_unmounted_operations)", async () => {
    const problem = await mounting({ monday: { ...job, operation: "test.queue-and-store" } });

    expect(problem).toContain("monday");
    expect(problem).toContain("test.queue-and-store");
    expect(problem).toContain("`store`");
  });

  it("is refused when it writes nothing at all (schedule_refuses_unmounted_operations)", async () => {
    const problem = await mounting({ monday: { ...job, operation: "test.read" } });

    expect(problem).toContain("test.read");
    expect(problem).toContain("writes nothing");
  });
});

describe("a job's settings", () => {
  it("refuse a cron nobody can read, naming the job and the setting (schedule_refuses_unreadable_settings)", async () => {
    const problem = await mounting({ monday: { ...job, cron: "every monday" } });

    expect(problem).toContain("job `monday`: `cron`");
  });

  it("refuse a time zone that does not exist, in the job or in the plugin (schedule_refuses_unreadable_settings)", async () => {
    expect(await mounting({ monday: { ...job, timezone: "Mars/Base" } })).toContain("job `monday`: `timezone`");
    expect(await mounting({ monday: job }, { timezone: "Mars/Base" })).toContain("`timezone`");
  });

  it("refuse a missed value other than once or skip, in the job or in the plugin (schedule_refuses_unreadable_settings)", async () => {
    expect(await mounting({ monday: { ...job, missed: "later" } })).toContain("job `monday`: `missed`");
    expect(await mounting({ monday: job }, { missed: "later" })).toContain("`missed`");
  });

  it("name every job that is wrong, not only the first", async () => {
    const problem = await mounting({ monday: { ...job, cron: "x" }, friday: { ...job, missed: "never" } });

    expect(problem).toContain("job `monday`");
    expect(problem).toContain("job `friday`");
  });

  it("accept a time zone, and a missed of once or skip", async () => {
    expect(await mounting({ monday: { ...job, timezone: "America/Sao_Paulo", missed: "skip" } })).toBe("");
    expect(await mounting({ monday: job }, { timezone: "Europe/Berlin", missed: "skip" })).toBe("");
  });
});

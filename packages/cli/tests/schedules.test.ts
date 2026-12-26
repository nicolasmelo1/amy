import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { Engine, HostServices, NodeCommandRunner, Plugin, defineOperation, mount } from "@amykit/core";
import { FileQueue, plugin as fileQueue } from "@amykit/plugin-file-queue";
// Loaded when the file is, so a module not written yet fails each test on its first use, as an assertion, and not the whole file.
const { plugin: schedule } = await import("@amykit/plugin-schedule").catch(() => ({}) as never);
import type { Profile } from "../src/profiles.js";

/** An engine that writes down what the loop asked of it, in order. */
function engineSaying(said: string[], seen: () => string = () => ""): Engine {
  return {
    discover: async () => {
      said.push(`discover${seen()}`);
      return [];
    },
    tick: async () => {
      said.push("tick");
      return { kind: "idle" };
    },
  };
}

describe("a loop turn", () => {
  // The host module is large and reads the machine's home on import, so it is read once, against an empty home, and given the time.
  let scheduledPass: typeof import("../src/index.js").scheduledPass;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-home-"));
  const before = process.env.AMY_HOME;
  beforeAll(async () => {
    process.env.AMY_HOME = home;
    ({ scheduledPass } = await import("../src/index.js"));
  }, 120_000);
  afterAll(() => {
    if (before === undefined) delete process.env.AMY_HOME;
    else process.env.AMY_HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const cleanup: string[] = [];
  afterEach(() => {
    for (const directory of cleanup.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
  });

  it("asks its mounted schedules before discovery, every turn (loop_asks_its_schedules)", async () => {
    const said: string[] = [];
    const schedules = { ask: async () => void said.push("schedules") };
    const mounted = { contributions: new Map([["schedule", new Map([["schedule", schedules]])]]) };

    await scheduledPass(engineSaying(said), mounted);
    await scheduledPass(engineSaying(said), mounted);

    expect(said).toEqual(["schedules", "discover", "tick", "schedules", "discover", "tick"]);
  });

  it("asks its schedules on a pass that skips its look at the world, and still skips it (loop_asks_its_schedules)", async () => {
    const said: string[] = [];
    const schedules = { ask: async () => void said.push("schedules") };
    const mounted = { contributions: new Map([["schedule", new Map([["schedule", schedules]])]]) };

    await scheduledPass(engineSaying(said), mounted, { discover: true });
    await scheduledPass(engineSaying(said), mounted, { discover: false });

    expect(said).toEqual(["schedules", "discover", "tick", "schedules", "tick"]);
  });

  it("is the pass it always was for a profile that mounts none (loop_asks_its_schedules)", async () => {
    const said: string[] = [];

    await scheduledPass(engineSaying(said), { contributions: new Map() });
    await scheduledPass(engineSaying(said), undefined);

    expect(said).toEqual(["discover", "tick", "discover", "tick"]);
  });

  it("finds on the queue, in the same pass, what a job that came due put there (loop_asks_its_schedules)", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "turn-"));
    cleanup.push(root);
    const enqueue = defineOperation({
      id: "test.queue-item",
      domain: "test",
      summary: "puts one item on the queue",
      description: "writes the queue and nothing else",
      input: z.object({ text: z.string() }),
      output: z.object({}),
      writes: ["queue"],
      mount: true,
      http: { method: "post", path: "/test/queue-item" },
      examples: [{ summary: "one", input: { text: "weekly" }, output: {} }],
      async handler({ text }, context) {
        (context.port("queue") as FileQueue).enqueue({ workId: text, reason: "scheduled" }, new Date());
        return {};
      },
    });
    const operations: Plugin = { name: "test-operations", operations: [enqueue], register() {} };
    let at = new Date("2026-12-07T08:59:00.000Z");
    const host: HostServices = { runner: new NodeCommandRunner(), now: () => at, paths: { state: root } };
    const job = { cron: "0 9 * * 1", operation: "test.queue-item", input: { text: "weekly" }, timezone: "UTC" };
    const outcome = await mount([fileQueue, schedule, operations], { "@amykit/plugin-schedule": { jobs: { monday: job } } }, host);
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));
    const queue = outcome.mounted.queue as FileQueue;
    const said: string[] = [];
    const engine = engineSaying(said, () => `:${queue.pending().length}`);

    await scheduledPass(engine, outcome.mounted);
    at = new Date("2026-12-07T09:00:20.000Z");
    await scheduledPass(engine, outcome.mounted);

    expect(said).toEqual(["discover:0", "tick", "discover:1", "tick"]);
  });
});

describe("where the loop keeps its schedules", () => {
  it("is the directory the doctor's check reads, for a plain profile and for a project's", async () => {
    const { hostPaths } = await import("../src/slices.js");
    const { stateDirectory } = await import("../src/plugin-commands.js");
    const profile: Profile = { name: "errands", workflow: "@amykit/workflow-errand", plugins: [], takesNotes: false, takesTasks: false, settings: {} };
    const inProject = { ...profile, project: { root: path.join(os.tmpdir(), "invoices"), phase: "workflow" as const } };

    for (const each of [profile, inProject]) {
      expect(hostPaths("/amy", each).profile).toBe(stateDirectory("/amy", each));
    }
  });
});

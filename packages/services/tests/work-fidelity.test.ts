import { operationContext, type StopSwitch } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { services, type ServicesRuntime } from "../src/index.js";
import { invoke as run } from "./support/invoke.js";

function stopSwitch(): StopSwitch {
  return {
    isRequested: () => false,
    reason: () => null,
    request: () => {},
    clear: () => {},
    watch: () => () => {},
  };
}

const workflows: ServicesRuntime["workflows"] = {
  create: async ({ name }) => ({ created: true, name, directory: `/tmp/${name}` }),
  add: async ({ spec }) => ({ added: true, spec }),
  check: async ({ name, mode }) => ({
    name,
    mode,
    ok: true,
    problems: [],
    summary: `${name} ok`,
  }),
  patch: async ({ name }) => ({ patched: true, name, summary: "patched" }),
  list: async () => ({ workflows: [] }),
};

describe("work execution keeps its domain result", () => {
  it("a pass keeps its tick_details: the transition, the work id, the miss and the parked reason", async () => {
    const runtime: ServicesRuntime = {
      workflows,
      work: {
        lookSource: async () => ({
        profile: "p",
        queue: {
          running: () => [],
          pending: () => [],
          promote: () => 0,
          enqueue: (request: { workId: string; reason: string }, now: Date) => ({
            id: "q-1",
            workId: request.workId,
            reason: request.reason,
            attempt: 1,
            notBefore: now.toISOString(),
            enqueuedAt: now.toISOString(),
          }),
        },
        store: { updateRecord: () => {} },
      }),
        withSession: async (fn) =>
          await fn({
            onePass: async () => ({
              found: ["PAGE-1"],
              moved: { kind: "worked", workId: "PAGE-1", from: "paged", to: "acknowledged", why: "the page was picked up" },
              missed: { host: "tracker", deadlineMs: 250 },
            }),
          }),
      },
    };
    const op = services.operations.get("work.tick")!;
    const result = await run(services, "work.tick", {}, operationContext(op, {}, stopSwitch(), { host: runtime }));
    expect(result).toMatchObject({
      kind: "output",
      output: {
        found: ["PAGE-1"],
        moved: { kind: "worked", workId: "PAGE-1", from: "paged", to: "acknowledged", why: "the page was picked up" },
        missed: { host: "tracker", deadlineMs: 250 },
      },
    });
  });

  it("a parked pass keeps its reason and its retry, and a failed one its error", async () => {
    const parked: ServicesRuntime = {
      workflows,
      work: {
        lookSource: async () => ({
        profile: "p",
        queue: {
          running: () => [],
          pending: () => [],
          promote: () => 0,
          enqueue: (request: { workId: string; reason: string }, now: Date) => ({
            id: "q-1",
            workId: request.workId,
            reason: request.reason,
            attempt: 1,
            notBefore: now.toISOString(),
            enqueuedAt: now.toISOString(),
          }),
        },
        store: { updateRecord: () => {} },
      }),
        withSession: async (fn) =>
          await fn({
            onePass: async () => ({
              found: [],
              moved: { kind: "parked", workId: "PAGE-2", state: "paged", reason: "budget spent", retryAfterMs: 30000 },
            }),
          }),
      },
    };
    const tick = services.operations.get("work.tick")!;
    const parkedOut = await run(services, "work.tick", {}, operationContext(tick, {}, stopSwitch(), { host: parked }));
    expect(parkedOut).toMatchObject({
      kind: "output",
      output: { moved: { kind: "parked", workId: "PAGE-2", reason: "budget spent", retryAfterMs: 30000 } },
    });

    const failed: ServicesRuntime = {
      workflows,
      work: {
        lookSource: async () => ({
        profile: "p",
        queue: {
          running: () => [],
          pending: () => [],
          promote: () => 0,
          enqueue: (request: { workId: string; reason: string }, now: Date) => ({
            id: "q-1",
            workId: request.workId,
            reason: request.reason,
            attempt: 1,
            notBefore: now.toISOString(),
            enqueuedAt: now.toISOString(),
          }),
        },
        store: { updateRecord: () => {} },
      }),
        withSession: async (fn) =>
          await fn({
            onePass: async () => ({
              found: [],
              moved: { kind: "failed", workId: "PAGE-3", state: "paged", error: "the agent refused" },
            }),
          }),
      },
    };
    const failedOut = await run(services, "work.tick", {}, operationContext(tick, {}, stopSwitch(), { host: failed }));
    expect(failedOut).toMatchObject({
      kind: "output",
      output: { failed: true, moved: { kind: "failed", error: "the agent refused" } },
    });
  });

  it("a run stops at idle_termination before spending its ceiling", async () => {
    let passes = 0;
    const runtime: ServicesRuntime = {
      workflows,
      work: {
        lookSource: async () => ({
        profile: "p",
        queue: {
          running: () => [],
          pending: () => [],
          promote: () => 0,
          enqueue: (request: { workId: string; reason: string }, now: Date) => ({
            id: "q-1",
            workId: request.workId,
            reason: request.reason,
            attempt: 1,
            notBefore: now.toISOString(),
            enqueuedAt: now.toISOString(),
          }),
        },
        store: { updateRecord: () => {} },
      }),
        withSession: async (fn) =>
          await fn({
            onePass: async () => {
              passes += 1;
              return { found: [], moved: { kind: "idle" } };
            },
          }),
      },
    };
    const op = services.operations.get("work.run")!;
    const result = await run(services, "work.run", { max: "5" }, operationContext(op, {}, stopSwitch(), { host: runtime }));
    expect(result.kind).toBe("output");
    if (result.kind === "output") {
      const out = result.output as { processed: number; steps: unknown[]; summary: string };
      expect(out.processed).toBe(0);
      expect(out.steps).toHaveLength(1);
      expect(out.summary).toContain("idle");
    }
    expect(passes).toBe(1);
  });
});

describe("status and composition keep their structured results", () => {
  it("status keeps its records and phases in the structured result", async () => {
    const runtime: ServicesRuntime = {
      workflows,
      status: {
        readSnapshot: async () => ({
          at: "2026-01-01T00:00:00.000Z",
          home: "/tmp/amy",
          profile: "errand",
          workflow: "@amykit/workflow-errand",
          mounted: true,
          problems: [],
          states: ["OPEN", "DONE"],
          waitingStates: [],
          terminalStates: ["DONE"],
          records: [{ id: "T-1", state: "OPEN", finished: false }],
          queue: { due: 1, pending: 2, running: 1, finished: 3 },
          phases: [{ phase: "brief", absent: false, reason: null }],
          loop: null,
          pauseReason: null,
          notes: 0,
          needsInput: 0,
          usage: [],
        }),
      },
    };
    const op = services.operations.get("status.read")!;
    const result = await run(services, "status.read", { all: false }, operationContext(op, {}, undefined, { host: runtime }));
    expect(result).toMatchObject({
      kind: "output",
      output: {
        records: [{ id: "T-1", state: "OPEN", finished: false }],
        phases: [{ phase: "brief", absent: false, reason: null }],
      },
    });
  });

  it("the budget_window keeps ceiling, spent and remaining in the same window", async () => {
    const now = new Date("2026-01-15T12:00:00.000Z");
    const runtime: ServicesRuntime = {
      workflows,
      status: {
        readBudgetSource: async () => ({
          rawBudget: { perFiveHours: { costUsd: 10 }, perWeek: { costUsd: 50 } },
          clock: () => now,
          events: () => [
            { at: "2026-01-15T11:30:00.000Z", kind: "agent.run", detail: { tokens: { input: 600, output: 400 }, costUsd: 3, costSource: "reported" } },
            { at: "2026-01-14T02:00:00.000Z", kind: "agent.run", detail: { tokens: { input: 3000, output: 2000 }, costUsd: 20, costSource: "reported" } },
          ],
          usage: async () => [],
        }),
      },
    };
    const op = services.operations.get("budget.read")!;
    const result = await run(services, "budget.read", {}, operationContext(op, {}, undefined, { host: runtime }));
    expect(result.kind).toBe("output");
    if (result.kind === "output") {
      const out = result.output as { ceiling: number; spent: number; remaining: number };
      expect(out.ceiling).toBe(10);
      expect(out.spent).toBe(3);
      expect(out.remaining).toBe(7);
    }
  });

  it("a green composition keeps its diagnostics", async () => {
    const runtime: ServicesRuntime = {
      workflows: {
        ...workflows,
        check: async ({ name, mode }) => ({
          name,
          mode,
          ok: true,
          problems: [],
          summary: `${name} composition passed`,
          status: "passed",
          diagnostics: [{ code: "INFO", message: "every binding matched" }],
          composition: { status: "passed" },
        }),
      },
    };
    const op = services.operations.get("workflows.check")!;
    const result = await run(services, "workflows.check", { name: "errand", mode: "compose" }, operationContext(op, {}, undefined, { host: runtime }));
    expect(result).toMatchObject({
      kind: "output",
      output: { diagnostics: [{ code: "INFO", message: "every binding matched" }] },
    });
  });
});

describe("failures are never reported as successes", () => {
  it("a fabricated installation is reported as plugins.add_failed with added false", async () => {
    const runtime: ServicesRuntime = {
      workflows,
      plugins: {
        list: async () => ({ plugins: [] }),
        add: async ({ spec }) => ({ ok: false, added: false, spec, message: "refused: not a package" }),
      },
    };
    const op = services.operations.get("plugins.add")!;
    const result = await run(
      services,
      "plugins.add",
      { spec: "not-a-package", fork: false, package: false },
      operationContext(op, {}, undefined, { host: runtime }),
    );
    expect(result).toMatchObject({
      kind: "error",
      error: { code: "plugins.add_failed", details: { added: false } },
    });
  });

  it("a failed mount never answers zero: machine.mount_failed is a declared error", async () => {
    const runtime: ServicesRuntime = {
      workflows,
      machine: {
        startDaemon: async () => ({ started: true, message: "started" }),
        stopDaemon: async () => ({ stopped: true, message: "stopped" }),
        checkMount: async () => ({ ok: false, problems: ["errand: missing plugin"] }),
      },
    };
    const op = services.operations.get("machine.mountCheck")!;
    const result = await run(services, "machine.mountCheck", { all: false }, operationContext(op, {}, undefined, { host: runtime }));
    expect(result).toMatchObject({ kind: "error", error: { code: "machine.mount_failed" } });
  });

  it("update keeps its three failure exits: busy is 2 and incomplete is 3", async () => {
    for (const [code, expected, exit] of [
      [2, "install.update_busy", 2],
      [3, "install.update_incomplete", 3],
    ] as const) {
      const runtime: ServicesRuntime = {
        workflows,
        install: {
          doctor: async () => ({ ok: true, findings: [] }),
          update: async () => ({ ok: false, updated: false, message: `update exited with ${code}`, code }),
        },
      };
      const op = services.operations.get("install.update")!;
      const result = await run(
        services,
        "install.update",
        { check: false, repair: false },
        operationContext(op, {}, undefined, { host: runtime }),
      );
      expect(result).toMatchObject({ kind: "error", error: { code: expected } });
      expect(op.errors?.[expected]?.exit).toBe(exit);
    }
  });
});

describe("a look decides in the domain and reaches only storage in the host", () => {
  function lookRuntime(options: { running?: string[]; pending?: string[]; promoted?: number } = {}) {
    const calls: string[] = [];
    const changes: { workId: string; change: (record: Record<string, unknown>) => Record<string, unknown> | undefined }[] = [];
    const runtime: ServicesRuntime = {
      work: {
        lookSource: () => ({
          profile: "work",
          now: new Date("2026-01-02T03:04:05.000Z"),
          queue: {
            running: () =>
              (options.running ?? []).map((workId) => ({ id: `q-${workId}`, workId, reason: "due", attempt: 1, notBefore: "", enqueuedAt: "" })),
            pending: () =>
              (options.pending ?? []).map((workId) => ({ id: `q-${workId}`, workId, reason: "due", attempt: 1, notBefore: "", enqueuedAt: "" })),
            promote: (workId, now) => {
              calls.push(`promote:${workId}:${now.toISOString()}`);
              return options.promoted ?? 0;
            },
            enqueue: (request, now) => {
              calls.push(`enqueue:${request.workId}:${request.reason}:${now.toISOString()}`);
              return {
                id: `q-${request.workId}`,
                workId: request.workId,
                reason: request.reason,
                attempt: 1,
                notBefore: now.toISOString(),
                enqueuedAt: now.toISOString(),
              };
            },
          },
          store: {
            updateRecord: (workId, change) => {
              calls.push(`update:${workId}`);
              changes.push({ workId, change });
            },
          },
        }),
      },
    };
    return { runtime, calls, changes };
  }

  async function look(runtime: ServicesRuntime, workId = "A-1") {
    const op = services.operations.get("work.look")!;
    return await run(services, "work.look", { workId }, operationContext(op, {}, undefined, { host: runtime }));
  }

  it("queues work nothing knew about, releases its gave-up ceiling and leaves other entries alone", async () => {
    const { runtime, calls, changes } = lookRuntime();
    const result = await look(runtime);
    expect(result).toEqual({
      kind: "output",
      output: { profile: "work", count: 1, items: ["A-1"], message: "A-1 queued" },
    });
    expect(calls).toEqual(["promote:A-1:2026-01-02T03:04:05.000Z", "enqueue:A-1:poked:2026-01-02T03:04:05.000Z", "update:A-1"]);
    expect(changes[0]!.change({ id: "A-1", gaveUp: true, attempts: 3 })).toEqual({ id: "A-1", attempts: 3 });
    expect(changes[0]!.change({ id: "A-1", attempts: 3 })).toBeUndefined();
  });

  it("brings a held-back look forward without enqueueing a second", async () => {
    const { runtime, calls } = lookRuntime({ pending: ["A-1"], promoted: 2 });
    const result = await look(runtime);
    expect(result).toMatchObject({ kind: "output", output: { message: "A-1 is due now (2 look(s) brought forward)" } });
    expect(calls.filter((one) => one.startsWith("enqueue"))).toEqual([]);
  });

  it("does not touch the queue for work already running or already due", async () => {
    const running = lookRuntime({ running: ["A-1"] });
    expect(await look(running.runtime)).toMatchObject({
      kind: "output",
      output: { message: "A-1 is being worked on now — its next look is already chained" },
    });
    expect(running.calls).toEqual(["update:A-1"]);

    const due = lookRuntime({ pending: ["A-1"], promoted: 0 });
    expect(await look(due.runtime)).toMatchObject({ kind: "output", output: { message: "A-1 is on the queue and already due" } });
    expect(due.calls).toEqual(["promote:A-1:2026-01-02T03:04:05.000Z", "update:A-1"]);
  });
});

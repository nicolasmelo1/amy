import { operationContext, type OperationContext } from "@amykit/core";
import { invoke } from "./support/invoke.js";
import { describe, expect, it } from "vitest";
import { services } from "../src/index.js";
import { WorkService } from "../src/domains/work/services/work.js";

function context(host: unknown, extra: Record<string, unknown> = {}): OperationContext {
  return {
    host,
    stopSwitch: { isRequested: async () => false, reason: () => null, ...extra },
  } as unknown as OperationContext;
}

const worked = {
  found: ["A-1"],
  moved: { kind: "worked" as const, workId: "A-1", from: "OPEN", to: "DONE", plan: "finish", why: "done" },
};

describe("a run's ceiling through invoke", () => {
  it("refuses a max that is not a whole, safe number of moves before a session or a pass", async () => {
    const op = services.operations.get("work.run")!;
    let sessions = 0;
    const result = await invoke(
      services,
      "work.run",
      { max: "1.5" },
      operationContext(op, {}, undefined, {
        host: { work: { withSession: async () => { sessions += 1; } } },
      }),
    );
    expect(result).toMatchObject({ kind: "error", error: { code: "work.invalid_max" } });
    expect(sessions).toBe(0);
  });
});

describe("the work service keeps one pass's result whole", () => {
  it("ticks through a session and falls back to a runtime that ticks itself", async () => {
    const onePass = {
      onePass: async () => worked,
    };
    const viaSession = new WorkService(
      context({ work: { withSession: async (fn: (session: typeof onePass) => unknown) => await fn(onePass) } }),
    );
    await expect(viaSession.tick()).resolves.toMatchObject({ moved: worked.moved, found: ["A-1"] });

    const viaRuntime = new WorkService(
      context({ work: { tick: async () => ({ ticked: true, processed: 1, summary: "ticked" }) } }),
    );
    await expect(viaRuntime.tick()).resolves.toMatchObject({ summary: "ticked" });

    const none = new WorkService(context({ work: {} }));
    await expect(none.tick()).rejects.toThrow(/work\.tick/);
  });

  it("looks at one piece of work: pokes the queue and releases a record the attempt ceiling held", async () => {
    const calls: string[] = [];
    const records: Record<string, unknown>[] = [{ id: "A-1", gaveUp: true, attempts: 3 }];
    const service = new WorkService(
      context({
        work: {
          lookSource: async () => ({
            profile: "work",
            now: new Date("2026-01-01T00:00:00.000Z"),
            queue: {
              running: () => [],
              pending: () => [],
              promote: (_workId: string, _now: Date) => {
                calls.push("promote");
                return 0;
              },
              enqueue: (request: { workId: string; reason: string }, now: Date) => {
                calls.push(`enqueue:${request.workId}:${request.reason}:${now.toISOString()}`);
                return {
                  id: "q-1",
                  workId: request.workId,
                  reason: request.reason,
                  attempt: 1,
                  notBefore: now.toISOString(),
                  enqueuedAt: now.toISOString(),
                };
              },
            },
            store: {
              updateRecord: (workId: string, change: (record: Record<string, unknown>) => Record<string, unknown> | undefined) => {
                calls.push(`update:${workId}`);
                const changed = change(records[0]!);
                if (changed !== undefined) records[0] = changed;
              },
            },
          }),
        },
      }),
    );
    await expect(service.look({ workId: "A-1" })).resolves.toEqual({
      profile: "work",
      count: 1,
      items: ["A-1"],
      message: "A-1 queued",
    });
    expect(calls).toEqual(["promote", "enqueue:A-1:poked:2026-01-01T00:00:00.000Z", "update:A-1"]);
    expect(records[0]).toEqual({ id: "A-1", attempts: 3 });
  });

  it("runs until idle, until the ceiling, and records the idle stop", async () => {
    const idle = {
      onePass: async () => ({ found: [], moved: { kind: "idle" as const } }),
    };
    const untilIdle = new WorkService(
      context({ work: { withSession: async (fn: (session: typeof idle) => unknown) => await fn(idle) } }),
    );
    await expect(untilIdle.run({ max: "5" })).resolves.toMatchObject({ processed: 0, summary: "0 move(s), idle" });

    const busy = {
      onePass: async () => worked,
    };
    const untilCeiling = new WorkService(
      context({ work: { withSession: async (fn: (session: typeof busy) => unknown) => await fn(busy) } }),
    );
    await expect(untilCeiling.run({ max: "2" })).resolves.toMatchObject({ processed: 2, max: 2 });
  });

  it("stops when the handbrake is pulled mid-run and names why", async () => {
    let watcher: (() => void) | undefined;
    let cancelled = false;
    let requested = false;
    const session = {
      onePass: async () => {
        requested = true;
        watcher?.();
        return worked;
      },
      cancelRunning: () => {
        cancelled = true;
      },
    };
    const service = new WorkService(
      context(
        { work: { withSession: async (fn: (one: typeof session) => unknown) => await fn(session) } },
        {
          isRequested: async () => requested,
          reason: () => "by hand",
          watch: (cb: () => void) => {
            watcher = cb;
            return () => {};
          },
        },
      ),
    );
    const result = await service.run({ max: "5" });
    expect(cancelled).toBe(true);
    expect(result).toMatchObject({
      ran: true,
      paused: true,
      stopped: true,
      stopReason: "by hand",
      summary: "stopped after 1 move(s)",
      processed: 1,
      max: 5,
    });
  });

  it("runs through a runtime that runs itself, and refuses none", async () => {
    const viaRuntime = new WorkService(
      context({
        work: {
          run: async () => ({ ran: true, paused: false, processed: 1, summary: "one move", failed: false }),
        },
      }),
    );
    await expect(viaRuntime.run({ max: "1" })).resolves.toMatchObject({ summary: "one move" });

    const none = new WorkService(context({ work: {} }));
    await expect(none.run({ max: "1" })).rejects.toThrow(/work\.run/);
  });

  it("marks a run with a failed move and refuses a paused machine before it starts", async () => {
    const failing = {
      onePass: async () => ({
        found: [],
        moved: { kind: "failed" as const, workId: "A-9", state: "OPEN", error: "refused" },
      }),
    };
    const service = new WorkService(
      context({ work: { withSession: async (fn: (session: typeof failing) => unknown) => await fn(failing) } }),
    );
    await expect(service.run({ max: "1" })).resolves.toMatchObject({ failed: true, processed: 1 });

    const paused = new WorkService(
      context(
        { work: { withSession: async () => { throw new Error("never called"); } } },
        { isRequested: async () => true },
      ),
    );
    await expect(paused.run({ max: "1" })).resolves.toMatchObject({ paused: true, ran: false, processed: 0 });
  });
});

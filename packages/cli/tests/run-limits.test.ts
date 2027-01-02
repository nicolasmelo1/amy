import { type OperationContext, defineContract, invoke } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { services } from "../../services/src/index.js";
import { answer, type Speaker } from "../src/operations/answer.js";

function speakers(): Speaker & { said: string[]; errors: string[] } {
  const said: string[] = [];
  const errors: string[] = [];
  return { said, errors, line: (text = "") => said.push(text), error: (text) => errors.push(text) };
}

function stopSwitch(overrides: Record<string, unknown> = {}) {
  return {
    isRequested: async () => false,
    reason: () => null,
    request: () => {},
    clear: () => {},
    watch: () => () => {},
    ...overrides,
  };
}

const runOperation = () => services.operations.get("work.run")!;

function context(runtime: unknown, sw: unknown = stopSwitch()): OperationContext {
  return {
    host: runtime,
    stopSwitch: sw,
  } as unknown as OperationContext;
}

const worked = {
  found: ["A-1"],
  moved: { kind: "worked" as const, workId: "A-1", from: "OPEN", to: "DONE", plan: "finish", why: "done" },
};

describe("a run's input limits reach no session when they are not a whole number of moves", () => {
  it("refused_before_execution: rejects fractional, negative, non-finite, malformed, empty and unsafe max before opening a session", async () => {
    for (const value of ["1.5", "-1", "NaN", "Infinity", "abc", "", " 5", "1e2", "9007199254740992"]) {
      let sessions = 0;
      let passes = 0;
      let pauses = 0;
      const runtime = {
        work: {
          withSession: async (fn: (session: unknown) => Promise<unknown>) => {
            sessions += 1;
            return await fn({ onePass: async () => { passes += 1; return worked; } });
          },
        },
      };
      const sw = stopSwitch({
        isRequested: async () => {
          pauses += 1;
          return false;
        },
      });
      const op = runOperation();
      const result = await invoke(defineContract([op]), "work.run", { max: value }, context(runtime, sw));
      expect({ value, kind: result.kind, code: result.kind === "error" ? result.error.code : undefined }).toEqual({
        value,
        kind: "error",
        code: "work.invalid_max",
      });
      expect({ value, sessions, passes, pauses }).toEqual({ value, sessions: 0, passes: 0, pauses: 0 });

      // The command line refuses it too, as JSON and as a person reads it, without executing a move.
      const json = speakers();
      expect(await answer(op, { max: value }, context(runtime, sw), { json: true, color: false }, json)).toBe(2);
      expect(JSON.parse(json.errors[0]!)).toMatchObject({ code: "work.invalid_max" });
      expect(json.said).toEqual([]);
      const human = speakers();
      expect(await answer(op, { max: value }, context(runtime, sw), { json: false, color: false }, human)).toBe(2);
      expect(human.errors.join("\n")).toContain("max must be a whole number of moves");
      expect({ value, sessions, passes }).toEqual({ value, sessions: 0, passes: 0 });
    }
  });

  it("keeps zero as no moves: a session opens and no pass runs", async () => {
    let sessions = 0;
    let passes = 0;
    const runtime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) => {
          sessions += 1;
          return await fn({ onePass: async () => { passes += 1; return worked; } });
        },
      },
    };
    const result = await invoke(defineContract([runOperation()]), "work.run", { max: "0" }, context(runtime));
    expect(result).toMatchObject({
      kind: "output",
      output: { ran: true, processed: 0, max: 0, steps: [], summary: "stopped after 0 move(s)" },
    });
    expect({ sessions, passes }).toEqual({ sessions: 1, passes: 0 });
  });
});

describe("a run interrupted after producing effects reports what actually happened", () => {
  it("interrupted_run: keeps the actual processed count, steps and stop reason through invoke, JSON and human lines, and a machine paused before it starts is a different answer", async () => {
    let cancel = false;
    let watcher: (() => void) | undefined;
    let requested = false;
    const runtime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) =>
          await fn({
            onePass: async () => {
              requested = true;
              watcher?.();
              return worked;
            },
            cancelRunning: () => {
              cancel = true;
            },
          }),
      },
    };
    const sw = stopSwitch({
      isRequested: async () => requested,
      reason: () => "by hand",
      watch: (cb: () => void) => {
        watcher = cb;
        return () => {};
      },
    });
    const op = runOperation();
    const result = await invoke(defineContract([op]), "work.run", { max: "100" }, context(runtime, sw));
    expect(cancel).toBe(true);
    expect(result).toMatchObject({
      kind: "output",
      output: {
        ran: true,
        paused: true,
        processed: 1,
        max: 100,
        stopped: true,
        stopReason: "by hand",
        summary: "stopped after 1 move(s)",
        steps: [{ found: ["A-1"], moved: worked.moved }],
      },
    });

    // A move that failed before the interruption still exits 1 through the declared rule.
    let failedWatcher: (() => void) | undefined;
    let failedRequested = false;
    const failingRuntime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) =>
          await fn({
            onePass: async () => {
              failedRequested = true;
              failedWatcher?.();
              return { found: [], moved: { kind: "failed", workId: "A-9", state: "OPEN", error: "refused" } };
            },
          }),
      },
    };
    const failingSwitch = stopSwitch({
      isRequested: async () => failedRequested,
      reason: () => "by hand",
      watch: (cb: () => void) => {
        failedWatcher = cb;
        return () => {};
      },
    });
    const failedRun = await answer(op, { max: "100" }, context(failingRuntime, failingSwitch), { json: true, color: false }, speakers());
    expect(failedRun).toBe(1);

    requested = false;
    const json = speakers();
    expect(await answer(op, { max: "100" }, context(runtime, sw), { json: true, color: false }, json)).toBe(0);
    const parsed = JSON.parse(json.said.join("\n")) as {
      processed: number;
      stopReason?: string;
      steps?: { moved: { workId: string } }[];
      max?: number;
    };
    expect({ processed: parsed.processed, stopReason: parsed.stopReason, workId: parsed.steps?.[0]?.moved.workId, max: parsed.max }).toEqual({
      processed: 1,
      stopReason: "by hand",
      workId: "A-1",
      max: 100,
    });

    requested = false;
    const human = speakers();
    expect(await answer(op, { max: "100" }, context(runtime, sw), { json: false, color: false }, human)).toBe(0);
    expect(human.errors).toEqual(["stopping: by hand"]);
    expect(human.said.join("\n")).toContain("stopped after 1 moves");
    expect(human.said.join("\n")).not.toContain("100 moves");

    // A machine whose handbrake was already on before the run opened: no session, no move, its own answer.
    let sessions = 0;
    const pausedRuntime = {
      work: {
        withSession: async () => {
          sessions += 1;
          throw new Error("no session may open while paused");
        },
      },
    };
    const pausedSwitch = stopSwitch({ isRequested: async () => true, reason: () => "by hand" });
    const paused = await invoke(defineContract([op]), "work.run", { max: "100" }, context(pausedRuntime, pausedSwitch));
    expect(paused).toMatchObject({
      kind: "error",
      error: {
        code: "work.paused",
        details: { ran: false, paused: true, processed: 0 },
      },
    });
    expect(sessions).toBe(0);
    const pausedHuman = speakers();
    expect(await answer(op, { max: "100" }, context(pausedRuntime, pausedSwitch), { json: false, color: false }, pausedHuman)).toBe(1);
    expect(pausedHuman.errors[0]).toContain("the handbrake is on: by hand");
    expect(pausedHuman.said).toEqual([]);
    const pausedJson = speakers();
    expect(await answer(op, { max: "100" }, context(pausedRuntime, pausedSwitch), { json: true, color: false }, pausedJson)).toBe(1);
    expect(JSON.parse(pausedJson.errors[0]!)).toMatchObject({
      code: "work.paused",
      details: { ran: false, paused: true, processed: 0 },
    });
  });

  it("interrupted_run: a worked move then a stopped pass after the watcher fires keeps stopped, stopReason, processed and ordered steps", async () => {
    let watcher: (() => void) | undefined;
    let requested = false;
    let cancels = 0;
    let passes = 0;
    const runtime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) =>
          await fn({
            onePass: async () => {
              passes += 1;
              if (passes === 1) return worked;
              requested = true;
              watcher?.();
              return { found: [], moved: { kind: "stopped" as const, reason: "by hand" } };
            },
            cancelRunning: () => {
              cancels += 1;
            },
          }),
      },
    };
    const sw = stopSwitch({
      isRequested: async () => requested,
      reason: () => "by hand",
      watch: (cb: () => void) => {
        watcher = cb;
        return () => {};
      },
    });
    const op = runOperation();
    const result = await invoke(defineContract([op]), "work.run", { max: "10" }, context(runtime, sw));
    expect(cancels).toBe(1);
    expect(result).toMatchObject({
      kind: "output",
      output: {
        ran: true,
        paused: true,
        processed: 1,
        max: 10,
        stopped: true,
        stopReason: "by hand",
        summary: "stopped after 1 move(s)",
        steps: [
          { found: ["A-1"], moved: worked.moved },
          { found: [], moved: { kind: "stopped", reason: "by hand" } },
        ],
      },
    });

    passes = 0;
    requested = false;
    const json = speakers();
    expect(await answer(op, { max: "10" }, context(runtime, sw), { json: true, color: false }, json)).toBe(0);
    expect(JSON.parse(json.said.join("\n"))).toMatchObject({
      processed: 1,
      stopped: true,
      stopReason: "by hand",
      summary: "stopped after 1 move(s)",
    });

    passes = 0;
    requested = false;
    const human = speakers();
    expect(await answer(op, { max: "10" }, context(runtime, sw), { json: false, color: false }, human)).toBe(0);
    expect(human.errors).toEqual(["stopping: by hand"]);
    expect(human.said.join("\n")).toContain("stopped: by hand");
    expect(human.said.join("\n")).toContain("A-1  OPEN -> DONE  done");
    expect(human.said.join("\n")).toContain("stopped after 1 moves");
  });

  it("interrupted_run: a worked move then an idle pass after the watcher fires still names the stop and its reason", async () => {
    let watcher: (() => void) | undefined;
    let requested = false;
    let passes = 0;
    const runtime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) =>
          await fn({
            onePass: async () => {
              passes += 1;
              if (passes === 1) return worked;
              requested = true;
              watcher?.();
              return { found: [], moved: { kind: "idle" as const } };
            },
          }),
      },
    };
    const sw = stopSwitch({
      isRequested: async () => requested,
      reason: () => "by hand",
      watch: (cb: () => void) => {
        watcher = cb;
        return () => {};
      },
    });
    const op = runOperation();
    const result = await invoke(defineContract([op]), "work.run", { max: "10" }, context(runtime, sw));
    expect(result).toMatchObject({
      kind: "output",
      output: {
        ran: true,
        paused: true,
        processed: 1,
        stopped: true,
        stopReason: "by hand",
        summary: "stopped after 1 move(s)",
        steps: [
          { found: ["A-1"], moved: worked.moved },
          { found: [], moved: { kind: "idle" } },
        ],
      },
    });

    passes = 0;
    requested = false;
    const json = speakers();
    expect(await answer(op, { max: "10" }, context(runtime, sw), { json: true, color: false }, json)).toBe(0);
    expect(JSON.parse(json.said.join("\n"))).toMatchObject({
      processed: 1,
      stopped: true,
      stopReason: "by hand",
    });

    passes = 0;
    requested = false;
    const human = speakers();
    expect(await answer(op, { max: "10" }, context(runtime, sw), { json: false, color: false }, human)).toBe(0);
    expect(human.errors).toEqual(["stopping: by hand"]);
    expect(human.said.join("\n")).toContain("nothing due");
    expect(human.said.join("\n")).toContain("stopped after 1 moves");
  });

  it("interrupted_run: a normal idle pass without an interruption keeps idle termination and reports no stop", async () => {
    let cancels = 0;
    const runtime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) =>
          await fn({
            onePass: async () => ({ found: [], moved: { kind: "idle" as const } }),
            cancelRunning: () => {
              cancels += 1;
            },
          }),
      },
    };
    const sw = stopSwitch({ reason: () => "by hand" });
    const op = runOperation();
    const result = await invoke(defineContract([op]), "work.run", { max: "5" }, context(runtime, sw));
    expect(result).toMatchObject({
      kind: "output",
      output: { ran: true, paused: false, processed: 0, stopped: false, summary: "0 move(s), idle" },
    });
    expect(result.kind === "output" && "stopReason" in (result.output as Record<string, unknown>)).toBe(false);
    expect(cancels).toBe(0);

    const human = speakers();
    expect(await answer(op, { max: "5" }, context(runtime, sw), { json: false, color: false }, human)).toBe(0);
    expect(human.errors).toEqual([]);
    expect(human.said.join("\n")).toContain("nothing due");
    expect(human.said.join("\n")).not.toContain("stopped after 0 moves");
  });

  it("interrupted_run: a failed move after a worked move stays ordered, marks failed, keeps the stop reason and exits 1", async () => {
    let watcher: (() => void) | undefined;
    let requested = false;
    let passes = 0;
    const runtime = {
      work: {
        withSession: async (fn: (session: unknown) => Promise<unknown>) =>
          await fn({
            onePass: async () => {
              passes += 1;
              if (passes === 1) return worked;
              requested = true;
              watcher?.();
              return { found: [], moved: { kind: "failed" as const, workId: "A-9", state: "OPEN", error: "refused" } };
            },
          }),
      },
    };
    const sw = stopSwitch({
      isRequested: async () => requested,
      reason: () => "by hand",
      watch: (cb: () => void) => {
        watcher = cb;
        return () => {};
      },
    });
    const op = runOperation();
    const result = await invoke(defineContract([op]), "work.run", { max: "10" }, context(runtime, sw));
    expect(result).toMatchObject({
      kind: "output",
      output: {
        ran: true,
        paused: true,
        processed: 2,
        stopped: true,
        stopReason: "by hand",
        failed: true,
        steps: [
          { found: ["A-1"], moved: worked.moved },
          { found: [], moved: { kind: "failed", workId: "A-9", state: "OPEN", error: "refused" } },
        ],
      },
    });

    passes = 0;
    requested = false;
    const json = speakers();
    expect(await answer(op, { max: "10" }, context(runtime, sw), { json: true, color: false }, json)).toBe(1);
    expect(JSON.parse(json.said.join("\n"))).toMatchObject({
      processed: 2,
      stopped: true,
      stopReason: "by hand",
      failed: true,
    });

    passes = 0;
    requested = false;
    const human = speakers();
    expect(await answer(op, { max: "10" }, context(runtime, sw), { json: false, color: false }, human)).toBe(1);
    expect(human.errors).toEqual(["A-9  OPEN  failed: refused", "stopping: by hand"]);
  });
});

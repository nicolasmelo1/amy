import { defineOperation, operationContext, type Queue, type QueueItem, type StopSwitch } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { services, type ServicesRuntime } from "../src/index.js";
import { invoke } from "./support/invoke.js";

function memoryStopSwitch(initial = false): StopSwitch {
  let requested = initial;
  let why: string | null = initial ? "paused" : null;
  return {
    isRequested: () => requested,
    reason: () => why,
    request: (reason: string) => {
      requested = true;
      why = reason;
    },
    clear: () => {
      requested = false;
      why = null;
    },
    watch: () => () => {},
  };
}

function memoryQueue(initial: QueueItem[] = []): Queue {
  let items = [...initial];
  return {
    enqueue: (req, now) => {
      const item: QueueItem = { id: `q-${items.length + 1}`, workId: req.workId, reason: req.reason, attempt: req.attempt ?? 1, notBefore: now.toISOString(), enqueuedAt: now.toISOString() };
      items.push(item);
      return item;
    },
    claim: () => items.shift() ?? null,
    complete: () => {},
    release: (item) => {
      items.push(item);
    },
    promote: () => 0,
    recover: () => {
      const recovered = items.slice(0, 1);
      return recovered;
    },
    prune: () => {
      const count = items.length;
      items = [];
      return count;
    },
    ready: () => items,
    pending: () => items,
  };
}

describe("headless adapter execution (without CLI)", () => {
  it("executes contract.read standalone and merges scoped mounted operations", async () => {
    const extraOp = defineOperation({
      id: "custom.ping",
      domain: "custom",
      summary: "Ping a custom plugin",
      description: "Returns pong.",
      input: z.object({}),
      output: z.object({ pong: z.boolean().describe("always true") }),
      errors: {},
      writes: [],
      mount: false,
      localOnly: false,
      http: { method: "get", path: "/v1/custom/ping" },
      examples: [{ summary: "ping", input: {}, output: { pong: true } }],
      async handler() {
        return { pong: true };
      },
    });
    const runtime: ServicesRuntime = {
      contract: { install: async () => ({ contributions: [{ operations: [extraOp], profiles: [] }] }) },
    };
    const op = services.operations.get("contract.read")!;
    const ctx = operationContext(op, {}, undefined, { host: runtime });
    const result = await invoke(services, "contract.read", { check: false }, ctx);
    expect(result.kind).toBe("output");
    if (result.kind === "output") {
      const out = result.output as { valid: boolean; operationCount: number; documentJson?: string };
      expect(out.valid).toBe(true);
      expect(out.operationCount).toBeGreaterThan(25);
      const doc = JSON.parse(out.documentJson ?? "{}") as { paths?: Record<string, unknown> };
      expect(doc.paths?.["/v1/custom/ping"]).toBeDefined();
    }

    const brokenRuntime: ServicesRuntime = {
      contract: {
        install: async () => {
          throw new Error("bad config.yaml");
        },
      },
    };
    const broken = await invoke(services, "contract.read", { check: true }, operationContext(op, {}, undefined, { host: brokenRuntime }));
    expect(broken).toMatchObject({ kind: "error", error: { code: "contract.unbuildable" } });
  });

  it("executes queue operations directly through a mounted Queue port", async () => {
    const queue = memoryQueue([
      { id: "item-1", workId: "PROJ-42", reason: "discovered", attempt: 1, notBefore: new Date().toISOString(), enqueuedAt: new Date().toISOString() },
    ]);
    const listOp = services.operations.get("queue.list")!;
    const ctx = operationContext(listOp, { Queue: queue });
    const listed = await invoke(services, "queue.list", {}, ctx);
    expect(listed).toEqual({
      kind: "output",
      output: {
        items: ["item-1:PROJ-42:discovered"],
        count: 1,
      },
    });

    const pruneOp = services.operations.get("queue.prune")!;
    const pruned = await invoke(services, "queue.prune", { days: "7" }, operationContext(pruneOp, { Queue: queue }));
    expect(pruned).toEqual({ kind: "output", output: { pruned: 1, retiredBriefs: 0, days: 7 } });
  });

  it("governs machine.stop, machine.start, and work.run through the injected StopSwitch", async () => {
    const sw = memoryStopSwitch(false);
    const runtime: ServicesRuntime = {
      machine: {
        startDaemon: async () => ({ started: true, pid: 1234, message: "started" }),
        stopDaemon: async () => ({ stopped: true, pid: 1234, message: "stopped" }),
        checkMount: async () => ({ ok: true, problems: [] }),
      },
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
        tick: async () => ({ ticked: true, processed: 1, summary: "ticked" }),
        run: async () => ({ ran: true, paused: false, processed: 2, summary: "ran" }),
      },
    };

    const stopOp = services.operations.get("machine.stop")!;
    const stopped = await invoke(services, "machine.stop", { all: true }, operationContext(stopOp, {}, sw, { host: runtime }));
    expect(stopped).toMatchObject({ kind: "output", output: { stopped: true, paused: true } });
    expect(sw.isRequested()).toBe(true);

    const runOp = services.operations.get("work.run")!;
    const blocked = await invoke(services, "work.run", { max: "10" }, operationContext(runOp, {}, sw, { host: runtime }));
    expect(blocked).toMatchObject({
      kind: "error",
      error: { code: "work.paused", details: { ran: false, paused: true, processed: 0 } },
    });

    const startOp = services.operations.get("machine.start")!;
    const started = await invoke(services, "machine.start", { every: "60", detached: false }, operationContext(startOp, {}, sw, { host: runtime }));
    expect(started).toMatchObject({ kind: "output", output: { started: true, resumed: true } });
    expect(sw.isRequested()).toBe(false);
  });

  it("passes compose mode through workflows.check and returns structured results", async () => {
    const runtime: ServicesRuntime = {
      workflows: {
        create: async ({ name }) => ({ created: true, name, directory: `/tmp/${name}` }),
        add: async ({ spec }) => ({ added: true, spec }),
        check: async ({ name, mode }) => ({
          name,
          mode,
          ok: true,
          problems: [],
          summary: `${name} ${mode} ok`,
        }),
        patch: async ({ name }) => ({ patched: true, name, summary: "patched" }),
        list: async () => ({ workflows: [] }),
      },
    };
    const op = services.operations.get("workflows.check")!;
    const res = await invoke(services, "workflows.check", { name: "errand", mode: "compose" }, operationContext(op, {}, undefined, { host: runtime }));
    expect(res).toEqual({
      kind: "output",
      output: { name: "errand", mode: "compose", ok: true, problems: [], summary: "errand compose ok" },
    });
  });

  it("preserves declared skills.harness_question with detected harnesses and propagates runtime exceptions", async () => {
    const runtime: ServicesRuntime = {
      skills: {
        detectHarnesses: async () => ["claude", "codex"],
        install: async () => {
          throw new Error("disk full");
        },
      },
    };
    const op = services.operations.get("skills.install")!;
    const ctx = operationContext(op, {}, undefined, { host: runtime });

    const question = await invoke(services, "skills.install", {}, ctx);
    expect(question.kind).toBe("error");
    if (question.kind === "error") {
      expect(question.error.code).toBe("skills.harness_question");
      expect(question.error.details).toEqual({
        question: "Which harnesses should amy's skills be written to?",
        choices: ["all", "claude", "codex"],
        harnesses: ["claude", "codex"],
      });
    }

    const failed = await invoke(services, "skills.install", { all: true }, ctx);
    expect(failed.kind).toBe("internal");
    if (failed.kind === "internal") {
      expect(failed.error.message).toContain("disk full");
    }
  });

  it("returns declared errors for mount check, doctor, update, workflow check, and plugin add failures", async () => {
    const runtime: ServicesRuntime = {
      machine: {
        startDaemon: async () => ({ started: true, message: "started" }),
        stopDaemon: async () => ({ stopped: true, message: "stopped" }),
        checkMount: async () => ({ ok: false, problems: ["errand: broken"] }),
      },
      install: {
        doctor: async () => ({ ok: false, findings: ["FAIL config file"] }),
        update: async () => ({ ok: false, updated: false, message: "update exited with 1" }),
      },
      workflows: {
        create: async ({ name }) => ({ created: true, name, directory: `/tmp/${name}` }),
        add: async ({ spec }) => ({ added: true, spec }),
        check: async ({ name, mode }) => ({
          name,
          mode,
          ok: false,
          problems: ["missing binding"],
          summary: `${name} failed`,
        }),
        patch: async ({ name }) => ({ patched: true, name, summary: "patched" }),
        list: async () => ({ workflows: [] }),
      },
      plugins: {
        add: async ({ spec }) => ({ ok: false, added: false, spec, message: "refused" }),
        list: async () => ({ plugins: [] }),
      },
    };

    const mountOp = services.operations.get("machine.mountCheck")!;
    const mountRes = await invoke(services, "machine.mountCheck", { all: false }, operationContext(mountOp, {}, undefined, { host: runtime }));
    expect(mountRes).toMatchObject({ kind: "error", error: { code: "machine.mount_failed" } });

    const doctorOp = services.operations.get("install.doctor")!;
    const doctorRes = await invoke(services, "install.doctor", {}, operationContext(doctorOp, {}, undefined, { host: runtime }));
    expect(doctorRes).toMatchObject({ kind: "output", output: { ok: false, findings: ["FAIL config file"] } });

    const updateOp = services.operations.get("install.update")!;
    const updateRes = await invoke(services, "install.update", { check: false, repair: false }, operationContext(updateOp, {}, undefined, { host: runtime }));
    expect(updateRes).toMatchObject({ kind: "error", error: { code: "install.update_failed" } });

    const wfOp = services.operations.get("workflows.check")!;
    const wfRes = await invoke(services, "workflows.check", { name: "errand", mode: "compose" }, operationContext(wfOp, {}, undefined, { host: runtime }));
    expect(wfRes).toMatchObject({ kind: "error", error: { code: "workflows.check_failed" } });

    const pluginOp = services.operations.get("plugins.add")!;
    const pluginRes = await invoke(services, "plugins.add", { spec: "bad", fork: false, package: false }, operationContext(pluginOp, {}, undefined, { host: runtime }));
    expect(pluginRes).toMatchObject({ kind: "error", error: { code: "plugins.add_failed" } });
  });

  it("enforces mount: false through operationContext", () => {
    const doctor = services.operations.get("install.doctor")!;
    const ctx = operationContext(doctor, { Queue: memoryQueue() });
    expect(() => ctx.port("Queue")).toThrow(/runs before anything mounts/);
  });
});

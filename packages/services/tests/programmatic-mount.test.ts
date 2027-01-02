import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  WORKFLOW_RUNTIME,
  type Budget,
  type Engine,
  type EnqueueRequest,
  type Queue,
  type QueueItem,
  type StopSwitch,
  type Store,
  type Workflow,
  type WorkflowPlugin,
  type WorkflowRuntime,
  type WorkRecord,
} from "@amykit/core";
import { describe, expect, it } from "vitest";

interface Invoked {
  readonly kind: string;
  readonly output?: Record<string, unknown>;
  readonly error?: { readonly code: string; readonly message: string };
}

type MountMachine = (input: Record<string, unknown>) => Promise<
  | { readonly ok: true; invoke(id: string, input?: unknown): Promise<Invoked> }
  | { readonly ok: false; readonly problems: readonly string[] }
>;

/** Loaded through a variable specifier so a missing entry fails as an assertion. */
async function mountEntry(): Promise<MountMachine> {
  const specifier = "../src/mount.js";
  const module = (await import(specifier).catch(() => ({}))) as { mountMachine?: MountMachine };
  expect(typeof module.mountMachine).toBe("function");
  return module.mountMachine as MountMachine;
}

class MemoryStore implements Store {
  private readonly records = new Map<string, WorkRecord>();

  load(workId: string): WorkRecord | null {
    return this.records.get(workId) ?? null;
  }

  save(record: WorkRecord): void {
    this.records.set(record.id, structuredClone(record));
  }

  all(): WorkRecord[] {
    return [...this.records.values()];
  }
}

class MemoryQueue implements Queue {
  private readonly items: QueueItem[] = [];
  private sequence = 0;

  enqueue(request: EnqueueRequest, now: Date): QueueItem {
    this.sequence += 1;
    const item: QueueItem = {
      id: `item-${this.sequence}`,
      workId: request.workId,
      reason: request.reason,
      attempt: request.attempt ?? 1,
      enqueuedAt: now.toISOString(),
      notBefore: new Date(now.getTime() + (request.delayMs ?? 0)).toISOString(),
    };
    this.items.push(item);
    return item;
  }

  claim(_now: Date): QueueItem | null {
    return null;
  }

  complete(_item: QueueItem): void {}

  release(_item: QueueItem): void {}

  promote(workId: string, now: Date): number {
    let moved = 0;
    for (const item of this.items) {
      if (item.workId !== workId) continue;
      if (new Date(item.notBefore).getTime() <= now.getTime()) continue;
      item.notBefore = now.toISOString();
      moved += 1;
    }
    return moved;
  }

  recover(_olderThanMs: number, _now: Date): QueueItem[] {
    return [];
  }

  prune(_retentionDays: number, _now: Date): number {
    return 0;
  }

  ready(now: Date): QueueItem[] {
    return this.items.filter((item) => new Date(item.notBefore).getTime() <= now.getTime());
  }

  pending(): QueueItem[] {
    return [...this.items];
  }
}

function memoryStopSwitch(): StopSwitch {
  let pulled: string | null = null;
  return {
    isRequested: () => pulled !== null,
    reason: () => pulled,
    request: (why: string) => {
      pulled = why;
    },
    clear: () => {
      pulled = null;
    },
    watch: () => () => {},
  };
}

const TOY: Workflow = {
  name: "toy",
  states: ["START", "DONE"],
  waitingStates: [],
  initialState: "START",
  terminalStates: ["DONE"],
  plan: () => ({ kind: "settled", why: "toy" }),
};

function toyWorkflow(name = "toy", actions: WorkflowRuntime["actions"] = {}): WorkflowPlugin {
  const workflow: Workflow = { ...TOY, name };
  return {
    name: `@amykit/workflow-${name}`,
    workflow,
    newRecord: (workId: string, now: Date): WorkRecord => ({
      id: workId,
      state: workflow.initialState,
      updatedAt: now.toISOString(),
      attempts: {},
      history: [],
    }),
    register(registry) {
      registry.workflow(workflow);
      registry.contribute(WORKFLOW_RUNTIME, workflow.name, { actions });
    },
  };
}

function memoryEngine(called: { seen: boolean } = { seen: false }): Engine {
  return {
    discover: async () => {
      called.seen = true;
      return [];
    },
    tick: async () => {
      called.seen = true;
      return { kind: "idle" };
    },
  };
}

describe("programmatic mount", () => {
  it("mounts and invokes operations with no config file", async () => {
    const mountMachine = await mountEntry();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-programmatic-mount-"));
    const previousHome = process.env.AMY_HOME;
    process.env.AMY_HOME = home;
    try {
      const engine = memoryEngine();
      const queue = new MemoryQueue();
      queue.enqueue({ workId: "T-1", reason: "seeded" }, new Date("2026-01-02T09:00:00.000Z"));
      const clock = new Date("2026-01-02T10:00:00.000Z");
      let askedBudgetAt: Date | undefined;
      const outcome = await mountMachine({
        workflow: toyWorkflow(),
        host: {
          runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
          now: () => clock,
          paths: { state: "" },
        },
        ports: {
          store: new MemoryStore(),
          queue,
          engine,
          notifier: { announce: async () => {} },
          agent: { ask: async () => ({}) },
          stopSwitch: memoryStopSwitch(),
          budget: {
            mayStart: (at: Date) => {
              askedBudgetAt = at;
              return { ok: true };
            },
          } satisfies Budget,
        },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;

      const status = await outcome.invoke("status.read", { all: false });
      expect(status).toMatchObject({
        kind: "output",
        output: { mounted: true, workflow: "toy", paused: false, at: "2026-01-02T10:00:00.000Z", queue: { due: 1 } },
      });

      const queueList = await outcome.invoke("queue.list", {});
      expect(queueList).toMatchObject({ kind: "output", output: { count: 1, items: ["item-1:T-1:seeded"] } });

      const look = await outcome.invoke("work.look", { workId: "T-1" });
      expect(look).toMatchObject({ kind: "output", output: { count: 1, items: ["T-1"] } });

      const tick = await outcome.invoke("work.tick", {});
      expect(tick).toMatchObject({ kind: "output", output: { ticked: true, moved: { kind: "idle" } } });

      const budget = await outcome.invoke("budget.read", {});
      expect(budget).toMatchObject({ kind: "output", output: { spent: 0, allowed: true } });
      expect(askedBudgetAt?.toISOString()).toBe("2026-01-02T10:00:00.000Z");

      expect(fs.existsSync(path.join(home, "config.yaml"))).toBe(false);
    } finally {
      if (previousHome === undefined) delete process.env.AMY_HOME;
      else process.env.AMY_HOME = previousHome;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("refuses a mount with an unmet port", async () => {
    const mountMachine = await mountEntry();
    const engine = { seen: false };
    const outcome = await mountMachine({
      workflow: toyWorkflow("needs-agent", { triage: { port: "agent", method: "ask" } }),
      ports: {
        store: new MemoryStore(),
        queue: new MemoryQueue(),
        engine: memoryEngine(engine),
        stopSwitch: memoryStopSwitch(),
      },
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.problems.join("\n")).toContain("action `triage`: needs the `agent` port, which nothing mounted");
    expect("invoke" in outcome).toBe(false);
    expect(engine.seen).toBe(false);
  });
});

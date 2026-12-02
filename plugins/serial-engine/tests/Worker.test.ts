import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  EnqueueRequest,
  HostServices,
  Moved,
  Plan,
  WORKFLOW_RUNTIME,
  Workflow,
  WorkflowRuntime,
  WorkRecord,
  acceptsAction,
  advance,
  call,
  defineWorkflow,
  mount,
  settled,
  step,
  withDiagram,
} from "@amykit/core";
import { Worker } from "../src/Worker.js";
import { FileQueue } from "@amykit/plugin-file-queue";
import { DEFAULT_POLICY } from "@amykit/workflow-ticket-to-qa";
import { newTicketRecord as newRecord } from "@amykit/test-fixtures";
import { HEAD, WORKDAY, botReview, pullRequest, thread, ticket,
  TicketWorkerOverrides,
} from "@amykit/test-fixtures";
import {
  ticketWorkerDeps,
  InMemoryStore,
  RecordingNotifier,
  fakeAgent,
  fakeHost,
  fakeTracker,
  workerConfig,
} from "@amykit/test-fixtures";

describe("Worker", () => {
  let root: string;
  let queue: FileQueue;
  let records: InMemoryStore;
  let notifier: RecordingNotifier;
  let clock: Date;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-worker-"));
    queue = new FileQueue(path.join(root, "queue"));
    records = new InMemoryStore();
    notifier = new RecordingNotifier();
    clock = new Date(WORKDAY);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function build(overrides: TicketWorkerOverrides = {}): Promise<Worker> {
    return new Worker({
      queue,
      records,
      ...(await ticketWorkerDeps({
        notifier,
        now: () => clock,
        ...overrides,
      })),
    });
  }

  it("is idle when nothing is due", async () => {
    await expect((await build()).tick()).resolves.toEqual({ kind: "idle" });
  });

  it("is idle when the only item is held back", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "later", delayMs: 60_000 }, clock);

    await expect((await build()).tick()).resolves.toEqual({ kind: "idle" });
  });

  it("reads the ticket on the first look and stays put", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "discovered" }, clock);
    const agent = fakeAgent();

    const result = await (await build({ agent })).tick();

    expect(agent.triage).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ kind: "worked", from: "DISCOVERED", to: "DISCOVERED", plan: "act" });
  });

  it("chains the next look immediately after doing work", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "discovered" }, clock);

    await (await build()).tick();

    // No schedule involved: the successor is already due.
    expect(queue.ready(clock)).toHaveLength(1);
    expect(queue.running()).toHaveLength(0);
  });

  it("chains the next look behind the wait when it is holding", async () => {
    records.save({ ...newRecord("PROJ-1239", clock), state: "CLARIFYING" });
    queue.enqueue({ workId: "PROJ-1239", reason: "asked" }, clock);

    const result = await (await build()).tick();

    expect(result).toMatchObject({ plan: "wait", retryAfterMs: DEFAULT_POLICY.pollBackoffMs });
    expect(queue.ready(clock)).toHaveLength(0);
    expect(queue.pending()).toHaveLength(1);
  });

  it("stops chaining once the ticket is settled", async () => {
    records.save({ ...newRecord("PROJ-1239", clock), state: "DONE" });
    queue.enqueue({ workId: "PROJ-1239", reason: "final look" }, clock);

    const result = await (await build()).tick();

    expect(result).toMatchObject({ plan: "settled" });
    expect(queue.pending()).toHaveLength(0);
    expect(queue.running()).toHaveLength(0);
  });

  it("walks a ticket forward one move per tick", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "discovered" }, clock);
    const worker = (await build());

    const seen: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const result = await worker.tick();
      if (result.kind === "worked") seen.push(`${result.from}->${result.to}`);
    }

    expect(seen).toEqual([
      "DISCOVERED->DISCOVERED",
      "DISCOVERED->READY",
      "READY->IMPLEMENTING",
      "IMPLEMENTING->IMPLEMENTING",
    ]);
  });

  it("opens the pull request with the ticket id in the title and no body", async () => {
    records.save({
      ...newRecord("PROJ-1239", clock),
      state: "PR_OPEN",
    });
    queue.enqueue({ workId: "PROJ-1239", reason: "gate is green" }, clock);
    const host = fakeHost();

    await (await build({ host })).tick();

    expect(host.openPullRequest).toHaveBeenCalledWith({
      repo: "Northwind/northwind-backend",
      branch: "ada/proj-1239-total-is-wrong",
      title: "PROJ-1239: The total is wrong on the invoice",
      // The base the layout resolved for this repository, named explicitly —
      // an absent base would leave the choice to the host.
      base: "main",
      body: "",
    });
  });

  it("opens the pull request on the base the repository named, not the fallback", async () => {
    // The fixture's ticket names Northwind/northwind-backend, so the layout
    // is what decides. A repository whose base is its own is opened against
    // that one, and every other in the same install keeps the fallback.
    const layout = {
      workspaceRoot: "/tmp/amy-fixture",
      defaultBranch: "main",
      baseBranch: { "Northwind/northwind-backend": "trunk" },
    };
    records.save({
      ...newRecord("PROJ-1239", clock),
      state: "PR_OPEN",
    });
    queue.enqueue({ workId: "PROJ-1239", reason: "gate is green" }, clock);
    const host = fakeHost();

    await (await build({ host, layout })).tick();

    expect(host.openPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ base: "trunk" }),
    );
  });

  it("only counts review load when it is about to pick a reviewer", async () => {
    records.save({ ...newRecord("PROJ-1239", clock), state: "CLARIFYING" });
    queue.enqueue({ workId: "PROJ-1239", reason: "waiting" }, clock);
    const host = fakeHost();

    await (await build({ host })).tick();

    expect(host.reviewLoad).not.toHaveBeenCalled();
  });

  it("counts review load and asks the lightest reviewer", async () => {
    records.save({
      ...newRecord("PROJ-1239", clock),
      state: "REVIEWER_ASSIGNED",
      pullRequestNumber: 4940,
    });
    queue.enqueue({ workId: "PROJ-1239", reason: "bot is done" }, clock);
    const host = fakeHost(pullRequest(), {
      reviewLoad: vi.fn().mockResolvedValue({ "ada": 5, alan: 1, edsger: 3 }),
    });

    await (await build({ host })).tick();

    expect(host.reviewLoad).toHaveBeenCalledWith(["Northwind/northwind-backend"]);
    expect(host.requestReview).toHaveBeenCalledWith(
      "Northwind/northwind-backend",
      4940,
      "alan",
    );
    expect(records.load("PROJ-1239")?.reviewer).toBe("alan");
  });

  it("hands the ticket to QA by moving it and reassigning it", async () => {
    records.save({ ...newRecord("PROJ-1239", clock), state: "QA_HANDOFF" });
    queue.enqueue({ workId: "PROJ-1239", reason: "approved" }, clock);
    const tracker = fakeTracker();

    await (await build({ tracker })).tick();

    expect(tracker.setStatus).toHaveBeenCalledWith("PROJ-1239", "In QA");
    expect(tracker.assign).toHaveBeenCalledWith("PROJ-1239", "grace@example.test");
    expect(records.load("PROJ-1239")?.state).toBe("DONE");
  });

  it("posts the questions on the ticket and tells the operator", async () => {
    records.save({
      ...newRecord("PROJ-1239", clock),
      state: "DISCOVERED",
      triage: {
        clear: false,
        questions: ["Does a write-off reduce the balance?"],
        askedQuestions: ["Does a write-off reduce the balance?"],
        at: clock.toISOString(),
      },
    });
    queue.enqueue({ workId: "PROJ-1239", reason: "read" }, clock);
    const tracker = fakeTracker();

    await (await build({ tracker })).tick();

    expect(tracker.comment).toHaveBeenCalledWith(
      "PROJ-1239",
      "- Does a write-off reduce the balance?",
    );
    expect(notifier.sent[0]).toContain("needs an answer");
  });

  it("opens a follow-up ticket when a review comment needs the owner", async () => {
    records.save({
      ...newRecord("PROJ-1239", clock),
      // A review the work was waiting on, carrying the one thing the machine
      // will not decide for itself: a disagreement with the reviewer.
      state: "HUMAN_REVIEW",
      reviewer: "edsger",
      judged: [{ threadId: "T1", verdict: "disagreed", note: "the types already prove this" }],
    });
    queue.enqueue({ workId: "PROJ-1239", reason: "judged" }, clock);
    const tracker = fakeTracker();
    const host = fakeHost(pullRequest({ threads: [thread()] }));

    await (await build({ tracker, host })).tick();

    expect(tracker.createFollowUp).toHaveBeenCalledWith({
      parentTicketId: "PROJ-1239",
      title: "FUP PROJ-1239: review comments need a decision",
      body: "T1: the types already prove this",
    });
    expect(records.load("PROJ-1239")?.escalation?.followUpTicketId).toBe("PROJ-9999");
    expect(notifier.sent[0]).toContain("PROJ-9999");
  });

  it("gives the agent only the threads it was asked to judge", async () => {
    records.save({ ...newRecord("PROJ-1239", clock), state: "COPILOT_WAIT" });
    queue.enqueue({ workId: "PROJ-1239", reason: "bot found things" }, clock);
    const agent = fakeAgent();
    const host = fakeHost(
      pullRequest({
        reviews: [botReview(HEAD)],
        threads: [
          thread({ id: "B1", author: "copilot-pull-request-reviewer" }),
          thread({ id: "H1", author: "edsger" }),
        ],
      }),
    );

    // One look moves the work to IMPLEMENTING with those comments taken up;
    // the next asks the agent about them, and nobody's comment but those.
    const worker = await build({ agent, host });
    await worker.tick();
    await worker.tick();

    const [prompt] = agent.implement.mock.calls[0]!;
    expect(prompt).toContain("[B1]");
    expect(prompt).not.toContain("[H1]");
    expect(prompt).toContain("An automated reviewer left comments");
  });

  it("retries after an error, behind a backoff", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "discovered" }, clock);
    const agent = fakeAgent({ triage: vi.fn().mockRejectedValue(new Error("the agent died")) });

    const result = await (await build({ agent })).tick();

    expect(result).toMatchObject({ kind: "failed", error: "the agent died" });
    expect(queue.ready(clock)).toHaveLength(0);
    expect(queue.pending()).toHaveLength(1);
    expect(queue.pending()[0]?.attempt).toBe(1);
  });

  it("stops retrying and tells the operator once it has tried enough", async () => {
    queue.enqueue(
      { workId: "PROJ-1239", reason: "retrying", attempt: workerConfig.maxItemAttempts - 1 },
      clock,
    );
    const agent = fakeAgent({ triage: vi.fn().mockRejectedValue(new Error("still dead")) });

    await (await build({ agent })).tick();

    expect(queue.pending()).toHaveLength(0);
    // Exactly one, so the ceiling can never quietly become two warnings:
    // this item had already failed, so the fall was announced ticks ago.
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0]).toContain("is off the queue");
  });

  it("fails loudly when the ticket has left the tracker", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "discovered" }, clock);
    const tracker = fakeTracker({ get: vi.fn().mockResolvedValue(null) });

    await expect((await build({ tracker })).tick()).resolves.toMatchObject({
      kind: "failed",
      error: "PROJ-1239 is not in the tracker any more",
    });
  });

  it("sweeps finished queue items as it goes", async () => {
    queue.enqueue({ workId: "PROJ-1239", reason: "old work" }, clock);
    const done = queue.claim(clock)!;
    queue.complete(done);
    // The queue ages a finished item by its file's mtime, which is the real
    // clock; pin it to the test's, or this passes only near WORKDAY. The item
    // the tick itself finishes keeps a real mtime, so only the old one is asked
    // about.
    fs.utimesSync(path.join(root, "queue", "done", `${done.id}.json`), clock, clock);
    queue.enqueue({ workId: "PROJ-1239", reason: "discovered" }, clock);

    clock = new Date(WORKDAY.getTime() + 40 * 24 * 60 * 60 * 1000);
    await (await build()).tick();

    expect(queue.completed().map((item) => item.id)).not.toContain(done.id);
  });
});

describe("Worker.discover", () => {
  let root: string;
  let queue: FileQueue;
  let records: InMemoryStore;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-discover-"));
    queue = new FileQueue(path.join(root, "queue"));
    records = new InMemoryStore();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function build(tracker = fakeTracker()): Promise<Worker> {
    return new Worker({
      queue,
      records,
      ...(await ticketWorkerDeps({ tracker, now: () => WORKDAY })),
    });
  }

  it("queues every ticket in the working status", async () => {
    const tracker = fakeTracker({
      inProgress: vi.fn().mockResolvedValue([ticket({ id: "PROJ-1239" }), ticket({ id: "PROJ-1201" })]),
    });

    await expect((await build(tracker)).discover()).resolves.toEqual(["PROJ-1239", "PROJ-1201"]);
  });

  it("does not queue a ticket that is already finished", async () => {
    records.save({ ...newRecord("PROJ-1239", WORKDAY), state: "DONE" });

    await expect((await build()).discover()).resolves.toEqual([]);
  });

  it("does not queue a ticket twice", async () => {
    const worker = (await build());

    await worker.discover();

    await expect(worker.discover()).resolves.toEqual([]);
    expect(queue.pending()).toHaveLength(1);
  });
});

describe("Worker dispatch", () => {
  let root: string;
  let queue: FileQueue;
  let records: InMemoryStore;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-actions-"));
    queue = new FileQueue(path.join(root, "queue"));
    records = new InMemoryStore();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  /**
   * A runtime written out in full, because it is the extension point:
   * driving a second workflow means handing the engine one of these, not
   * forking it. Every fold it is asked for is kept, move included.
   */
  function thin(actions: WorkflowRuntime["actions"], folds: (Moved | null)[] = []): WorkflowRuntime {
    return {
      policy: {},
      found: async () => [],
      newRecord: (id, at) => ({ id, state: "NEW", updatedAt: at.toISOString(), attempts: {}, history: [] }),
      observe: async () => ({}),
      actions,
      apply: (record, _plan, outcomes, _observation, _now, moved) => {
        folds.push(moved);
        return { ...record, outcomes } as WorkRecord;
      },
    };
  }

  async function build(
    runtime: WorkflowRuntime,
    plan: (record: WorkRecord) => Plan,
    port?: (kind: string) => object | undefined,
    initial: Partial<EnqueueRequest> = {},
  ): Promise<Worker> {
    queue.enqueue({ workId: "W-1", reason: "test", ...initial }, WORKDAY);
    return new Worker({
      queue,
      records,
      ...(await ticketWorkerDeps({ now: () => WORKDAY, plan: plan as never })),
      runtime,
      port,
    });
  }

  it("refuses a plan carrying an undeclared action before any of its actions run", async () => {
    const ran: string[] = [];
    const runtime = thin({ announce: async () => void ran.push("announce") });

    const result = await (await build(runtime, () => ({
      kind: "act",
      why: "one declared, one not",
      effects: [{ type: "announce" }, { type: "hand-off-to-qa" }],
    }))).tick();

    expect(result).toMatchObject({ kind: "failed", state: "NEW" });
    expect(result.kind === "failed" && result.error).toContain('"hand-off-to-qa"');
    // Nothing half-done: the declared action ahead of it never ran.
    expect(ran).toEqual([]);
  });

  it("runs a port-and-method action on the mounted port and folds what it returned", async () => {
    const forge = { merge: acceptsAction(vi.fn(async () => ({ merged: 42 }))) };
    const runtime = thin({ merge: { port: "forge", method: "merge" } });

    await (await build(runtime, () => ({ kind: "act", why: "merge it", effects: [{ type: "merge", pr: 42 }] }),
      (kind) => (kind === "forge" ? forge : undefined))).tick();

    expect(forge.merge).toHaveBeenCalledWith({ type: "merge", pr: 42 }, expect.objectContaining({ outcomes: expect.any(Object) }));
    expect(records.load("W-1")).toMatchObject({ outcomes: { merge: { merged: 42 } } });
  });

  it("names the port a port-and-method action needed when nothing mounted it", async () => {
    const runtime = thin({ merge: { port: "forge", method: "merge" } });

    const result = await (await build(runtime, () => ({ kind: "act", why: "merge it", effects: [{ type: "merge" }] }))).tick();

    expect(result.kind === "failed" && result.error).toBe("action `merge`: needs the `forge` port, which nothing mounted");
  });

  it("tells the fold the state the tick started in on an advance", async () => {
    const folds: (Moved | null)[] = [];

    await (await build(thin({}, folds), () => ({ kind: "advance", to: "DONE", why: "go", effects: [] }))).tick();

    expect(folds).toEqual([{ from: "NEW", to: "DONE" }]);
    // The record the fold was handed had already moved, which is why it is told.
    expect(records.load("W-1")?.state).toBe("DONE");
  });

  it("tells the fold nothing moved when the plan did not advance", async () => {
    const folds: (Moved | null)[] = [];

    await (await build(thin({}, folds), () => ({ kind: "act", why: "work", effects: [] }))).tick();
    await (await build(thin({}, folds), () => ({ kind: "wait", retryAfterMs: 0, why: "hold", effects: [] }))).tick();

    expect(folds).toEqual([null, null]);
  });

  it("refunds a completed action that reports it never became a try and holds the next look", async () => {
    const retryAfterMs = 60_000;
    const runtime = thin({
      implement: async (_action, context) => {
        context.outcomes.implementation = { notATry: true, retryAfterMs };
      },
    });

    const result = await (await build(runtime, () => ({
      kind: "act",
      why: "the quota stopped it",
      effects: [{ type: "implement" }],
    }))).tick();

    expect(records.load("W-1")).toMatchObject({
      attempts: {},
      looks: { NEW: 1 },
      outcomes: { implementation: { notATry: true, retryAfterMs } },
    });
    expect(queue.pending()[0]?.notBefore).toBe(new Date(WORKDAY.getTime() + retryAfterMs).toISOString());
    expect(result).toMatchObject({ kind: "worked", retryAfterMs });
  });

  it("holds a refunded look for its whole delay, counted from when the action finished", async () => {
    const retryAfterMs = 60_000;
    let now = WORKDAY;
    const finishedAt = new Date(WORKDAY.getTime() + 120_000);
    const runtime = thin({
      implement: async (_action, context) => {
        now = finishedAt;
        context.outcomes.implementation = { notATry: true, retryAfterMs };
      },
    });
    queue.enqueue({ workId: "W-1", reason: "test" }, WORKDAY);
    const worker = new Worker({
      queue,
      records,
      ...(await ticketWorkerDeps({
        now: () => now,
        plan: (() => ({ kind: "act", why: "the quota stopped it", effects: [{ type: "implement" }] })) as never,
      })),
      runtime,
    });

    await worker.tick();

    expect(queue.pending()[0]?.notBefore).toBe(new Date(finishedAt.getTime() + retryAfterMs).toISOString());
  });

  it("parks before the next agent run after the configured unchanged evidence ceiling", async () => {
    let runs = 0;
    const runtime: WorkflowRuntime = {
      ...thin({
        implement: async (_action, context) => {
          runs += 1;
          context.outcomes.implementation = {
            ok: true,
            output: "",
            at: WORKDAY.toISOString(),
            progress: { kind: "unchanged", key: "implementation", detail: "the checkout did not change" },
          };
        },
      }),
      progress: { maxUnchanged: 2, handoff: "park" },
    };
    const worker = (await build(runtime, () => ({
      kind: "act",
      why: "implement it",
      effects: [{ type: "implement" }],
    })));

    await worker.tick();
    await worker.tick();
    const parked = await worker.tick();

    expect(runs).toBe(2);
    expect(parked).toMatchObject({ kind: "parked", reason: expect.stringContaining("checkout did not change") });
    expect(queue.pending()[0]?.attempt).toBe(0);
  });

  it("preserves an unchanged streak across a rate-limit wait before a genuine unchanged run reaches its ceiling", async () => {
    let limited = true;
    let runs = 0;
    const runtime: WorkflowRuntime = {
      ...thin({
        implement: async (_action, context) => {
          runs += 1;
          context.outcomes.implementation = limited
            ? { notATry: true, retryAfterMs: 0 }
            : { progress: { kind: "unchanged", key: "implementation", detail: "the checkout did not change" } };
        },
      }),
      progress: { maxUnchanged: 2, handoff: "park" },
    };
    const worker = await build(
      runtime,
      () => ({ kind: "act", why: "implement it", effects: [{ type: "implement" }] }),
      undefined,
      { progress: { "NEW:implementation": { count: 1, detail: "the checkout did not change" } } },
    );

    await worker.tick();
    expect(queue.pending()[0]?.progress).toMatchObject({ "NEW:implementation": { count: 1 } });
    limited = false;
    await worker.tick();
    const parked = await worker.tick();

    expect(runs).toBe(2);
    expect(parked).toMatchObject({ kind: "parked", reason: expect.stringContaining("checkout did not change") });
  });

  it("parks custom actions that the runtime binds to the agent after unchanged evidence", async () => {
    let runs = 0;
    const runtime: WorkflowRuntime = {
      ...thin({ "custom-agent": { port: "agent", method: "ask" } }),
      progress: { maxUnchanged: 2, handoff: "park" },
    };
    const agent = {
      ask: acceptsAction(async () => {
        runs += 1;
        return { progress: { kind: "unchanged", key: "custom-agent", detail: "the brief did not change" } };
      }),
    };
    const worker = (await build(
      runtime,
      () => ({ kind: "act", why: "ask the custom agent", effects: [{ type: "custom-agent" }] }),
      (kind) => (kind === "agent" ? agent : undefined),
    ));

    await worker.tick();
    await worker.tick();
    const parked = await worker.tick();

    expect(runs).toBe(2);
    expect(parked).toMatchObject({ kind: "parked", reason: expect.stringContaining("brief did not change") });
  });

  it("folds and saves an action that parks itself before handing work off", async () => {
    const runtime: WorkflowRuntime = {
      ...thin({
        implement: async (_action, context) => {
          context.outcomes.implementation = {
            ok: true,
            output: "",
            at: WORKDAY.toISOString(),
            progress: { kind: "handoff", detail: "a person must choose the migration" },
          };
        },
      }),
      progress: { maxUnchanged: 2, handoff: "park" },
    };
    const worker = (await build(runtime, () => ({
      kind: "act",
      why: "implement it",
      effects: [{ type: "implement" }],
    })));

    await expect(worker.tick()).resolves.toMatchObject({ kind: "parked" });

    expect(records.load("W-1")).toMatchObject({
      attempts: { NEW: 1 },
      outcomes: { implementation: { progress: { kind: "handoff" } } },
    });
    expect(queue.pending()[0]?.progress).toMatchObject({
      "NEW:handoff": { count: 2, detail: "a person must choose the migration" },
    });
  });

  it("parks a handoff under the state that the completed plan resumes", async () => {
    const runtime: WorkflowRuntime = {
      ...thin({
        implement: async (_action, context) => {
          context.outcomes.implementation = {
            ok: true,
            output: "",
            at: WORKDAY.toISOString(),
            progress: { kind: "handoff", detail: "a person must choose the migration" },
          };
        },
      }),
      progress: { maxUnchanged: 2, handoff: "park" },
    };
    const worker = (await build(runtime, () => ({
      kind: "advance",
      to: "ESCALATED",
      why: "handoff to the owner",
      effects: [{ type: "implement" }],
    })));

    await expect(worker.tick()).resolves.toMatchObject({ kind: "parked", state: "ESCALATED" });

    expect(records.load("W-1")?.state).toBe("ESCALATED");
    expect(queue.pending()[0]?.progress).toMatchObject({
      "ESCALATED:handoff": { count: 2, detail: "a person must choose the migration" },
    });
  });

  it("clears source and destination streaks when advancing evidence moves work", async () => {
    const runtime: WorkflowRuntime = {
      ...thin({
        implement: async (_action, context) => {
          context.outcomes.implementation = {
            ok: true,
            output: "",
            at: WORKDAY.toISOString(),
            progress: { kind: "advanced", key: "implementation" },
          };
        },
      }),
      progress: { maxUnchanged: 2, handoff: "park" },
    };

    await (await build(
      runtime,
      () => ({ kind: "advance", to: "DONE", why: "evidence moved it", effects: [{ type: "implement" }] }),
      undefined,
      {
        progress: {
          "NEW:implementation": { count: 1, detail: "the checkout did not change" },
          "DONE:implementation": { count: 2, detail: "old target evidence" },
        },
      },
    )).tick();

    expect(records.load("W-1")?.state).toBe("DONE");
    expect(queue.pending()[0]?.progress).toBeUndefined();
  });
});

describe("a managed workflow moves only where its diagram draws", () => {
  const NOW = new Date(WORKDAY);
  const HOST: HostServices = {
    runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
    now: () => new Date(WORKDAY),
    paths: { state: "/state" },
  };

  const DRAWN = `stateDiagram-v2
    [*] --> BUILD
    BUILD --> REVIEW: passed
    BUILD --> HOLD: failed
    HOLD --> REVIEW
    REVIEW --> DONE
    DONE --> [*]
    class BUILD step
`;

  /** A managed workflow: one state is a step, so every automatic move it makes is checked. */
  function managed(drawn: string, review: Plan, extra: Record<string, () => Plan> = {}) {
    return withDiagram(defineWorkflow({
      name: "managed",
      configSchema: {},
      policy: {},
      needs: {},
      decide: { HOLD: () => advance("REVIEW", "held work is reviewed"), REVIEW: () => review, ...extra },
      steps: { BUILD: step({ action: "build", outcomes: ["passed", "failed"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: { build: async () => undefined },
    }), drawn);
  }

  /** A store the test record fits, rather than the ticket-shaped fixture's. */
  function memoryStore(): { load(id: string): WorkRecord | null; save(record: WorkRecord): void; all(): WorkRecord[]; held: Map<string, WorkRecord> } {
    const held = new Map<string, WorkRecord>();
    return { held, load: (id) => held.get(id) ?? null, save: (record) => { held.set(record.id, record); }, all: () => [...held.values()] };
  }

  async function drive(workflow: ReturnType<typeof managed>, record: WorkRecord): Promise<{ worker: Worker; records: ReturnType<typeof memoryStore>; queue: FileQueue }> {
    const outcome = await mount([workflow], {}, HOST);
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));
    const mounted = outcome.mounted.workflow as unknown as Workflow;
    const runtime = outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(mounted.name) as WorkflowRuntime;
    const store = memoryStore();
    store.save(record);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amy-managed-"));
    const localQueue = new FileQueue(path.join(dir, "queue"));
    localQueue.enqueue({ workId: record.id, reason: "test" }, NOW);
    return {
      worker: new Worker({
        queue: localQueue,
        records: store,
        workflow: mounted,
        runtime,
        notifier: new RecordingNotifier(),
        now: () => NOW,
        config: { ...workerConfig },
      }),
      records: store,
      queue: localQueue,
    };
  }

  function reviewRecord(state = "REVIEW", history: WorkRecord["history"] = []): WorkRecord {
    return {
      id: "W-1",
      state,
      updatedAt: NOW.toISOString(),
      attempts: {},
      looks: {},
      history,
    };
  }

  it("refuses an automatic move its diagram does not draw, before any effect runs", async () => {
    const { worker, records, queue } = await drive(managed(DRAWN, advance("BUILD", "the review sent it back")), reviewRecord());

    const result = await worker.tick();

    expect(result).toMatchObject({ kind: "failed", workId: "W-1", state: "REVIEW" });
    expect(result.kind === "failed" && result.error).toContain("the managed workflow would move W-1 from `REVIEW` to `BUILD`");
    expect(result.kind === "failed" && result.error).toContain("its diagram draws no such edge");
    // The record does not move, and the work keeps its place in the queue for repair.
    expect(records.load("W-1")).toMatchObject({ state: "REVIEW" });
    expect(queue.pending()).toHaveLength(1);
  });

  it("lets a move to an `anywhere` state through", async () => {
    const anywhere = DRAWN.replace("    REVIEW --> DONE\n", "    REVIEW --> DONE\n    REVIEW --> PAUSED\n").replace("    DONE --> [*]\n", "    DONE --> [*]\n    class PAUSED anywhere\n");
    const { worker } = await drive(managed(anywhere, advance("PAUSED", "the review is paused"), { PAUSED: () => settled("paused") }), reviewRecord());

    const result = await worker.tick();

    expect(result).toMatchObject({ kind: "worked", from: "REVIEW", to: "PAUSED" });
  });

  it("lets a `returns` state go back to where the record came from", async () => {
    const returning = DRAWN.replace("    REVIEW --> DONE\n", "    REVIEW --> DONE\n").replace("    DONE --> [*]\n", "    DONE --> [*]\n    class REVIEW returns\n");
    const history = [{ at: NOW.toISOString(), from: "BUILD", to: "REVIEW", why: "passed" }];
    const { worker } = await drive(managed(returning, advance("BUILD", "the review handed it back")), reviewRecord("REVIEW", history));

    const result = await worker.tick();

    expect(result).toMatchObject({ kind: "worked", from: "REVIEW", to: "BUILD" });
  });
});

describe("a managed workflow's fork is held to its diagram too", () => {
  const NOW = new Date(WORKDAY);
  const HOST: HostServices = {
    runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
    now: () => NOW,
    paths: { state: "/state" },
  };

  function lane(): ReturnType<typeof defineWorkflow> {
    return withDiagram(defineWorkflow({
      name: "lane",
      configSchema: {},
      policy: {},
      needs: {},
      decide: { WORKING: () => settled("done") },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), "stateDiagram-v2\n    [*] --> WORKING\n    WORKING --> DONE\n    DONE --> [*]\n");
  }

  /** Managed, because START is a step; its interrupt would leave the fork for a state the fork does not draw. */
  function forked(effects: string[]) {
    return withDiagram(defineWorkflow({
      name: "splitting",
      configSchema: {},
      policy: {},
      needs: {},
      calls: { LANE_A: call(lane()), LANE_B: call(lane()) },
      steps: { START: step({ action: "begin", outcomes: ["ready"] }) },
      decide: { merge: () => settled("merged") },
      before: (record) =>
        record.state === "split" ? advance("DONE", "an operator gave up", { type: "note" }) : undefined,
      record: () => ({}),
      discover: async () => ["PLAN-1"],
      observe: async () => ({}),
      actions: {
        begin: async (_scope, work) => { work.outcomes.begin = { outcome: "ready" }; },
        note: async () => { effects.push("note"); },
      },
    }), `stateDiagram-v2
    state split <<fork>>
    state merge <<join>>
    [*] --> START
    START --> split: ready
    split --> LANE_A
    split --> LANE_B
    LANE_A --> merge: DONE
    LANE_B --> merge: DONE
    merge --> DONE
    DONE --> [*]
    class START step
    class LANE_A, LANE_B call
`);
  }

  it("refuses its interrupt's undrawn move before any effect, leaving the record waiting in the fork", async () => {
    const effects: string[] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amy-fork-interrupt-"));
    const queue = new FileQueue(path.join(dir, "queue"));
    const store = (() => {
      const held = new Map<string, WorkRecord>();
      return { held, load: (id: string) => held.get(id) ?? null, save: (record: WorkRecord) => { held.set(record.id, record); }, all: () => [...held.values()] };
    })();
    const outcome = await mount([forked(effects)], {}, HOST);
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));
    const workflow = outcome.mounted.workflow as unknown as Workflow;
    const runtime = outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime;
    queue.enqueue({ workId: "PLAN-1", reason: "test" }, NOW);
    const worker = new Worker({ queue, records: store, workflow, runtime, notifier: new RecordingNotifier(), now: () => NOW, config: { ...workerConfig } });

    const results = [];
    for (let tick = 0; tick < 4; tick += 1) results.push(await worker.tick());
    const failed = results.find((result) => result.kind === "failed");

    expect(failed).toMatchObject({ kind: "failed", workId: "PLAN-1", state: "split" });
    expect(failed?.kind === "failed" && failed.error).toContain("the splitting workflow would move PLAN-1 from `split` to `DONE`");
    expect(effects).toEqual([]);
    expect(store.load("PLAN-1")).toMatchObject({ state: "split" });
    expect(queue.pending()).toHaveLength(1);
  });
});

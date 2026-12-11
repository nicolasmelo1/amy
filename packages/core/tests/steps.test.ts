import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  ConfigSchema,
  HostServices,
  Plan,
  Plugin,
  WORKFLOW_RUNTIME,
  WorkRecord,
  Workflow,
  WorkflowRuntime,
  act,
  actionsOf,
  advance,
  applyPlan,
  defineWorkflow,
  implementationOf,
  mount,
  movedBy,
  runAction,
  settled,
  step,
  wait,
  withDiagram,
} from "../src/index.js";
import { ResolvedStep, stepPlan } from "../src/steps.js";

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-02T12:00:00.000Z"),
  paths: { state: "/state" },
};

const NO_SETTINGS = {} satisfies ConfigSchema;

const TWO_OUTCOMES = `stateDiagram-v2
    [*] --> BUILD
    BUILD --> REVIEW: passed
    BUILD --> FIXING: failed
    REVIEW --> DONE
    FIXING --> BUILD
    DONE --> [*]
    class BUILD step
`;

/** What the step's action says, and how many times it was asked. */
const said = { outcome: "passed" as string, runs: 0 };

function builder(diagram = TWO_OUTCOMES, outcomes: readonly string[] = ["passed", "failed"]) {
  return withDiagram(defineWorkflow({
    name: "builder",
    configSchema: NO_SETTINGS,
    policy: {},
    needs: {},
    decide: {
      REVIEW: () => advance("DONE", "reviewed"),
      FIXING: () => advance("BUILD", "fixed"),
    },
    steps: { BUILD: step({ action: "build", outcomes }) },
    record: () => ({}),
    observe: async () => ({}),
    actions: {
      build: async (_scope, work) => {
        said.runs += 1;
        work.outcomes.build = { outcome: said.outcome };
      },
    },
  }), diagram);
}

async function mounted(plugins: readonly Plugin[]): Promise<{ workflow: Workflow; runtime: WorkflowRuntime }> {
  const outcome = await mount(plugins, {}, HOST);
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const workflow = outcome.mounted.workflow as unknown as Workflow;
  return { workflow, runtime: outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime };
}

async function refusal(plugins: readonly Plugin[]): Promise<string> {
  const outcome = await mount(plugins, {}, HOST);
  if (outcome.ok) throw new Error("the mount was expected to refuse");
  return outcome.problems.join("; ");
}

/** One look, the way an engine takes it. */
async function look(workflow: Workflow, runtime: WorkflowRuntime, record: WorkRecord): Promise<{ record: WorkRecord; plan: Plan }> {
  const observation = await runtime.observe(record);
  const plan = workflow.plan(record, observation, runtime.policy);
  const outcomes: Record<string, unknown> = {};
  for (const action of actionsOf(plan)) {
    await runAction(implementationOf(runtime, action.type), action, { record, observation, outcomes }, () => undefined);
  }
  const next = runtime.apply(applyPlan(record, plan, HOST.now(), outcomes), plan, outcomes, observation, HOST.now(), movedBy(record, plan));
  return { record: next, plan };
}

describe("a step acts once per visit and leaves on the outcome it saved", () => {
  it("acts on the first look, and the following look advances without asking the action again", async () => {
    said.runs = 0;
    said.outcome = "passed";
    const { workflow, runtime } = await mounted([builder()]);
    const first = await look(workflow, runtime, runtime.newRecord("W-1", HOST.now()));

    expect(first.plan.kind).toBe("act");
    expect(said.runs).toBe(1);
    expect(first.record.step).toMatchObject({ v: 1, state: "BUILD", outcome: "passed" });

    const second = await look(workflow, runtime, first.record);

    expect(second.plan).toMatchObject({ kind: "advance", to: "REVIEW" });
    expect(said.runs).toBe(1);
  });

  it("follows the edge the other outcome names", async () => {
    said.runs = 0;
    said.outcome = "failed";
    const { workflow, runtime } = await mounted([builder()]);
    const first = await look(workflow, runtime, runtime.newRecord("W-2", HOST.now()));
    const second = await look(workflow, runtime, first.record);

    expect(second.plan).toMatchObject({ kind: "advance", to: "FIXING" });
    expect(said.runs).toBe(1);
  });

  it("acts again when the work comes back to the state, and the earlier result decides nothing", async () => {
    said.runs = 0;
    said.outcome = "failed";
    const { workflow, runtime } = await mounted([builder()]);
    const first = await look(workflow, runtime, runtime.newRecord("W-3", HOST.now()));
    const second = await look(workflow, runtime, first.record);
    // FIXING sends it back to BUILD: the next look there starts a new visit.
    const back = await look(workflow, runtime, second.record);
    expect(back.record.state).toBe("BUILD");
    expect(back.record.step).toBeUndefined();

    const again = await look(workflow, runtime, back.record);

    expect(again.plan.kind).toBe("act");
    expect(said.runs).toBe(2);
  });

  it("refuses an outcome its step does not declare, and moves nothing", async () => {
    said.runs = 0;
    said.outcome = "maybe";
    const { workflow, runtime } = await mounted([builder()]);
    const record = runtime.newRecord("W-4", HOST.now());
    const observation = await runtime.observe(record);
    const plan = workflow.plan(record, observation, runtime.policy);
    const outcomes: Record<string, unknown> = {};
    for (const action of actionsOf(plan)) {
      await runAction(implementationOf(runtime, action.type), action, { record, observation, outcomes }, () => undefined);
    }

    expect(() => runtime.apply(applyPlan(record, plan, HOST.now(), outcomes), plan, outcomes, observation, HOST.now(), movedBy(record, plan)))
      .toThrow(/reported `maybe`, which it does not declare/);
  });
});

describe("a step's mount refuses what the diagram cannot say", () => {
  it("refuses a state marked step with no declaration", async () => {
    const plugins = [withDiagram(defineWorkflow({
      name: "builder",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { REVIEW: () => settled("done"), FIXING: () => advance("BUILD", "fixed") },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), TWO_OUTCOMES)];
    await expect(refusal(plugins)).resolves.toContain("marks `BUILD` as a step, and it declares none");
  });

  it("refuses a declared step its diagram does not mark", async () => {
    const plugins = [withDiagram(defineWorkflow({
      name: "builder",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { REVIEW: () => settled("done"), FIXING: () => advance("BUILD", "fixed"), DONE: () => settled("done") },
      steps: { BUILD: step({ action: "build", outcomes: ["passed", "failed"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: { build: async () => undefined },
    }), TWO_OUTCOMES.replace("    class BUILD step\n", ""))];
    await expect(refusal(plugins)).resolves.toContain("does not mark `BUILD` as a step");
  });

  it("refuses an outcome with no edge", async () => {
    await expect(refusal([builder(TWO_OUTCOMES, ["passed", "failed", "skipped"])]))
      .resolves.toContain("declares the outcome `skipped`, and its diagram draws no `skipped` edge");
  });

  it("refuses two edges for one outcome", async () => {
    const doubled = TWO_OUTCOMES.replace("    BUILD --> FIXING: failed\n", "    BUILD --> FIXING: failed\n    BUILD --> FIXING: passed\n");
    await expect(refusal([builder(doubled)])).resolves.toContain("draws 2 `passed` edges out of `BUILD`");
  });

  it("refuses an edge no outcome names", async () => {
    const extra = TWO_OUTCOMES.replace("    BUILD --> FIXING: failed\n", "    BUILD --> FIXING: failed\n    BUILD --> DONE: cancelled\n");
    await expect(refusal([builder(extra)])).resolves.toContain("labelled `cancelled`, which its step declares no outcome for");
  });

  it("refuses an edge with no outcome label", async () => {
    const unlabelled = TWO_OUTCOMES.replace("    BUILD --> FIXING: failed\n", "    BUILD --> FIXING: failed\n    BUILD --> DONE\n");
    await expect(refusal([builder(unlabelled)])).resolves.toContain("with no outcome label; a step leaves on an outcome");
  });

  it("refuses a step whose action it does not declare", async () => {
    const plugins = [withDiagram(defineWorkflow({
      name: "builder",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { REVIEW: () => advance("DONE", "reviewed"), FIXING: () => advance("BUILD", "fixed") },
      steps: { BUILD: step({ action: "compile", outcomes: ["passed", "failed"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: { build: async () => undefined },
    }), TWO_OUTCOMES)];
    await expect(refusal(plugins)).resolves.toContain("is a step running `compile`, and its actions declare no such action");
  });

  it("refuses a step that also declares a custom decision", async () => {
    const plugins = [withDiagram(defineWorkflow({
      name: "builder",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { BUILD: () => settled("done"), REVIEW: () => settled("done"), FIXING: () => advance("BUILD", "fixed") },
      steps: { BUILD: step({ action: "build", outcomes: ["passed", "failed"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: { build: async () => undefined },
    }), TWO_OUTCOMES)];
    await expect(refusal(plugins)).resolves.toContain("is a step and has a custom decision");
  });

});

describe("a saved step result belongs to the visit that made it", () => {
  const resolved: ResolvedStep = { action: "build", outcomes: { passed: "REVIEW", failed: "FIXING" } };
  /** The mutation this property must reject: the visit check turned off. */
  const PLANTED = process.env.SF_FALSIFIER === "stale_outcome_moves_a_new_visit";

  /** The decision, with the planting standing in for a build whose check was dropped. */
  function decided(plan: Plan): Plan {
    return PLANTED && plan.kind === "act" ? { kind: "advance", to: "REVIEW", effects: [], why: "planted" } : plan;
  }

  /**
   * A record in BUILD that had made `moves` transitions when its step answered,
   * and has made `now` since; looks and waits are counted apart from both.
   */
  function recordWith(visit: number, moves: number, looks: number): WorkRecord {
    const history = Array.from({ length: moves }, (_one, index) => ({
      at: `2026-12-02T12:00:0${index}.000Z`,
      from: "REVIEW",
      to: "BUILD",
      why: "back to building",
    }));
    return {
      id: "W-9",
      state: "BUILD",
      updatedAt: "2026-12-02T12:00:00.000Z",
      attempts: {},
      looks: { BUILD: looks },
      history,
      step: { v: 1, state: "BUILD", visit, outcome: "passed" },
    };
  }

  it("moves a later visit only when its own action has run", () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 20 }),
      fc.integer({ min: 0, max: 20 }),
      fc.integer({ min: 1, max: 20 }),
      fc.constantFrom("passed", "failed"),
      (saved, moves, looks, outcome) => {
        const record = { ...recordWith(saved, moves, looks), step: { ...recordWith(saved, moves, looks).step!, outcome } };
        const plan = decided(stepPlan(resolved, record));
        if (saved === moves) {
          // The completed fold decides, whatever looks and waits came between: the action
          // is not asked again.
          expect(plan).toEqual({ kind: "advance", to: resolved.outcomes[outcome], effects: [], why: `build said ${outcome}` });
          return;
        }
        // A result from an earlier visit decides nothing: the state acts again.
        expect(plan).toEqual({ kind: "act", effects: [{ type: "build" }], why: "build runs in BUILD" });
      },
    ));
  });
});

describe("a step's saved outcome survives a look that only waits", () => {
  it("keeps the result while the record stays in the state, and acts exactly once", async () => {
    let waitOnce = true;
    const runs: string[] = [];
    const waiting = withDiagram(defineWorkflow({
      name: "waiting",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      steps: { BUILD: step({ action: "build", outcomes: ["passed"] }) },
      decide: { REVIEW: () => advance("DONE", "reviewed") },
      before: (record) => {
        // A look that interrupts the visit without leaving the state.
        if (record.state === "BUILD" && record.step && waitOnce) {
          waitOnce = false;
          return wait(60_000, "the harness is busy");
        }
        return undefined;
      },
      record: () => ({}),
      observe: async () => ({}),
      actions: { build: async (_scope, work) => { runs.push(work.record.id); work.outcomes.build = { outcome: "passed" }; } },
    }), `stateDiagram-v2
    [*] --> BUILD
    BUILD --> REVIEW: passed
    REVIEW --> DONE
    DONE --> [*]
    class BUILD step
`);
    const { workflow, runtime } = await mounted([waiting]);

    const first = await look(workflow, runtime, runtime.newRecord("W-10", HOST.now()));
    const held = await look(workflow, runtime, first.record);
    const resumed = await look(workflow, runtime, held.record);

    expect(held.plan).toMatchObject({ kind: "wait" });
    expect(runs).toEqual(["W-10"]);
    expect(resumed.plan).toMatchObject({ kind: "advance", to: "REVIEW", effects: [] });
  });
});

describe("a step is the action it binds, not every action in its state", () => {
  const STAGED = `stateDiagram-v2
    [*] --> BUILD
    BUILD --> REVIEW: passed
    REVIEW --> DONE
    DONE --> [*]
    class BUILD step
`;
  const runs: string[] = [];

  /** A workflow whose hook prepares before the step and audits after it. */
  function staged(stage: { at: string }) {
    return withDiagram(defineWorkflow({
      name: "staged",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      steps: { BUILD: step({ action: "build", outcomes: ["passed"] }) },
      decide: { REVIEW: () => advance("DONE", "reviewed") },
      before: (record) => {
        if (record.state !== "BUILD") return undefined;
        if (!record.step && stage.at === "prepare") return act("preparing", { type: "prepare" });
        if (record.step && stage.at === "audit") return act("auditing", { type: "audit" });
        return undefined;
      },
      record: () => ({}),
      observe: async () => ({}),
      actions: {
        // Both hooks report `passed`, the very outcome BUILD declares: a hook's
        // own answer must never stand in for the step's, nor replace one.
        prepare: async (_scope, work) => { runs.push("prepare"); work.outcomes.prepare = { outcome: "passed" }; stage.at = "build"; },
        build: async (_scope, work) => { runs.push("build"); work.outcomes.build = { outcome: "passed" }; stage.at = "audit"; },
        audit: async (_scope, work) => { runs.push("audit"); work.outcomes.audit = { outcome: "passed" }; stage.at = "after"; },
      },
    }), STAGED);
  }

  it("runs a hook's preparatory action without asking it for the step's outcome", async () => {
    runs.length = 0;
    const stage = { at: "prepare" };
    const { workflow, runtime } = await mounted([staged(stage)]);

    const prepared = await look(workflow, runtime, runtime.newRecord("W-11", HOST.now()));

    expect(prepared.plan).toMatchObject({ kind: "act", effects: [{ type: "prepare" }] });
    // The hook said `passed`; the step still has no result, and its action was not run.
    expect(prepared.record.step).toBeUndefined();
    expect(runs).toEqual(["prepare"]);

    const built = await look(workflow, runtime, prepared.record);

    expect(built.plan).toMatchObject({ kind: "act", effects: [{ type: "build" }] });
    expect(built.record.step).toMatchObject({ state: "BUILD", outcome: "passed" });
    // The bound action ran, exactly once, and it is the one that left the result.
    expect(runs.filter((run) => run === "build")).toEqual(["build"]);
    expect(runs).toEqual(["prepare", "build"]);
  });

  it("leaves a saved outcome intact when a hook acts after it, and still advances on it", async () => {
    runs.length = 0;
    const stage = { at: "prepare" };
    const { workflow, runtime } = await mounted([staged(stage)]);
    const prepared = await look(workflow, runtime, runtime.newRecord("W-12", HOST.now()));
    const built = await look(workflow, runtime, prepared.record);

    const audited = await look(workflow, runtime, built.record);

    expect(audited.plan).toMatchObject({ kind: "act", effects: [{ type: "audit" }] });
    // The auditing hook said `passed` too, and the saved result is still the one
    // the bound action reported: a hook cannot overwrite what the step recorded.
    expect(audited.record.step).toEqual(built.record.step);
    expect(runs).toEqual(["prepare", "build", "audit"]);

    const advanced = await look(workflow, runtime, audited.record);

    expect(advanced.plan).toMatchObject({ kind: "advance", to: "REVIEW", effects: [] });
    // The bound action ran once for the visit; the advance spends no second run.
    expect(runs.filter((run) => run === "build")).toEqual(["build"]);
    expect(runs).toEqual(["prepare", "build", "audit"]);
  });
});

describe("step ergonomics: NotATry, parametrized input, and anywhere interrupts", () => {
  it("defers without throwing when a step action reports NotATry, then advances on the next look", async () => {
    let calls = 0;
    const rateLimited = withDiagram(defineWorkflow({
      name: "rate-limited",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      steps: { BUILD: step({ action: "build", outcomes: ["passed"] }) },
      decide: {},
      record: () => ({}),
      observe: async () => ({}),
      actions: {
        build: async (_scope, work) => {
          calls += 1;
          if (calls === 1) {
            work.outcomes.agentRetry = { notATry: true, retryAfterMs: 300_000 };
            return;
          }
          work.outcomes.build = "passed";
        },
      },
    }), `stateDiagram-v2
    [*] --> BUILD
    BUILD --> DONE: passed
    DONE --> [*]
    class BUILD step
`);
    const { workflow, runtime } = await mounted([rateLimited]);

    const first = await look(workflow, runtime, runtime.newRecord("W-RL", HOST.now()));
    expect(first.record.state).toBe("BUILD");
    expect(first.record.step).toBeUndefined();

    const second = await look(workflow, runtime, first.record);
    expect(second.record.step?.outcome).toBe("passed");

    const third = await look(workflow, runtime, second.record);
    expect(third.plan).toMatchObject({ kind: "advance", to: "DONE", effects: [] });
    expect(calls).toBe(2);
  });

  it("passes static input fields on the action effect so one action serves multiple steps", async () => {
    const seen: unknown[] = [];
    const parametrized = withDiagram(defineWorkflow({
      name: "parametrized",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      steps: {
        GAP: step({ action: "run-step", input: { step: "gap" }, outcomes: ["ok"] }),
        TAILOR: step({ action: "run-step", input: { step: "tailor" }, outcomes: ["ok"] }),
      },
      decide: {},
      record: () => ({}),
      observe: async () => ({}),
      actions: {
        "run-step": async (_scope, work, effect) => {
          seen.push(effect.step);
          work.outcomes["run-step"] = "ok";
        },
      },
    }), `stateDiagram-v2
    [*] --> GAP
    GAP --> TAILOR: ok
    TAILOR --> DONE: ok
    DONE --> [*]
    class GAP step
    class TAILOR step
`);
    const { workflow, runtime } = await mounted([parametrized]);

    let record = runtime.newRecord("W-IN", HOST.now());
    for (let i = 0; i < 4; i++) {
      record = (await look(workflow, runtime, record)).record;
    }
    expect(record.state).toBe("DONE");
    expect(seen).toEqual(["gap", "tailor"]);
  });

  it("refuses a step whose input tries to override the action type", async () => {
    const bad = withDiagram(defineWorkflow({
      name: "bad-input",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      steps: { BUILD: step({ action: "build", input: { type: "other" }, outcomes: ["ok"] }) },
      decide: {},
      record: () => ({}),
      observe: async () => ({}),
      actions: { build: async () => {} },
    }), `stateDiagram-v2
    [*] --> BUILD
    BUILD --> DONE: ok
    DONE --> [*]
    class BUILD step
`);
    const result = await mount([bad], {}, HOST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join(" ")).toMatch(/reserved for the action name/);
  });

  it("allows an explicit edge from a step to an anywhere state without declaring it as a step outcome", async () => {
    const interrupted = withDiagram(defineWorkflow({
      name: "interrupted",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      steps: { BUILD: step({ action: "build", outcomes: ["ok"] }) },
      decide: {},
      before: (record, observation: { cancelled?: boolean }) =>
        observation.cancelled && record.state !== "CANCELLED" ? advance("CANCELLED", "cancelled") : undefined,
      record: () => ({}),
      observe: async () => ({ cancelled: true }),
      actions: { build: async (_scope, work) => { work.outcomes.build = "ok"; } },
    }), `stateDiagram-v2
    [*] --> BUILD
    BUILD --> DONE: ok
    BUILD --> CANCELLED: cancelled
    DONE --> [*]
    CANCELLED --> [*]
    class BUILD step
    class CANCELLED anywhere
`);
    const { workflow, runtime } = await mounted([interrupted]);
    const res = await look(workflow, runtime, runtime.newRecord("W-INT", HOST.now()));
    expect(res.plan).toMatchObject({ kind: "advance", to: "CANCELLED" });
  });
});

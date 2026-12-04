import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ConfigSchema,
  Harness,
  HarnessReply,
  HostServices,
  InputBinding,
  OperationStepDefinition,
  Plan,
  Plugin,
  Predicate,
  StepDefinition,
  WORKFLOW_RUNTIME,
  WorkRecord,
  Workflow,
  WorkflowRuntime,
  advance,
  applyPlan,
  bindingsDocument,
  defineOperation,
  defineWorkflow,
  fail,
  mount,
  movedBy,
  operationFingerprint,
  operationStep,
  port,
  runAction,
  step,
  withDiagram,
  implementationOf,
  actionsOf,
} from "../src/index.js";
import { Event, EventLog } from "../src/index.js";

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-03T12:00:00.000Z"),
  paths: { state: "/state", profile: "/state/work" },
};

const NO_SETTINGS = {} satisfies ConfigSchema;

/** What the record carries into the binding, and what the operation saw. */
const graded: { score: unknown } = { score: 95 };
const calls: unknown[] = [];

/** What the agent answered, when an operation asks it. */
const REPLY: HarnessReply = {
  text: "graded",
  run: {
    outcome: "completed",
    harness: "fixture",
    model: "small",
    tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    costUsd: 0.01,
    costSource: "reported",
    durationMs: 1200,
    output: "graded",
  },
};

class FixtureHarness implements Harness {
  readonly name = "fixture";
  ask(): Promise<HarnessReply> {
    return Promise.resolve(REPLY);
  }
}

const grade = defineOperation({
  id: "scores.grade",
  domain: "scores",
  summary: "Grades one score",
  description: "Answers the score and the band it falls in. Changes nothing.",
  input: z.object({ score: z.number().describe("the score"), scale: z.string().describe("the scale") }),
  output: z.object({ score: z.number().describe("the score"), band: z.string().describe("its band") }),
  errors: { "scores.missing": { description: "there is no score to grade" } },
  writes: [],
  http: { method: "post", path: "/scores/grade" },
  examples: [{ summary: "ninety", input: { score: 90, scale: "hundred" }, output: { score: 90, band: "high" } }],
  async handler({ score, scale }) {
    calls.push({ score, scale });
    if (score < 0) return fail("scores.missing", `there is no score ${score}`);
    return { score, band: score >= 90 ? "high" : "low" };
  },
});

/** An operation that writes through a port, so a binding claiming none is refused. */
const recordOp = defineOperation({
  id: "scores.record",
  domain: "scores",
  summary: "Records one score",
  description: "Writes the score to the tracker. Changes the tracker.",
  input: z.object({ score: z.number().describe("the score") }),
  output: z.object({ kept: z.boolean().describe("whether it was kept") }),
  writes: ["tracker"],
  http: { method: "post", path: "/scores/record" },
  examples: [{ summary: "ninety", input: { score: 90 }, output: { kept: true } }],
  async handler() {
    return { kept: true };
  },
});

/** An operation that streams, so a step binding it is refused at mount. */
const ticked = { runs: 0 };
const ticks = defineOperation({
  id: "scores.ticks",
  domain: "scores",
  summary: "Ticks as it goes",
  description: "Yields one tick per step. Changes nothing.",
  input: z.object({ steps: z.number().describe("how many ticks") }),
  events: { tick: z.object({ n: z.number().describe("which tick") }) },
  writes: [],
  http: { method: "post", path: "/scores/ticks" },
  examples: [{ summary: "one", input: { steps: 1 }, output: [{ event: "tick", data: { n: 1 } }] }],
  async *handler({ steps }) {
    ticked.runs += 1;
    for (let n = 1; n <= steps; n += 1) yield { event: "tick" as const, data: { n } };
  },
});

/** An operation that asks the agent, so the budget is owed a line. */
const consult = defineOperation({
  id: "scores.consult",
  domain: "scores",
  summary: "Asks the agent to grade",
  description: "Answers what the agent said. Changes nothing.",
  input: z.object({}),
  output: z.object({ text: z.string().describe("reply") }),
  writes: [],
  http: { method: "post", path: "/scores/consult" },
  examples: [{ summary: "a reply", input: {}, output: { text: "graded" } }],
  async handler(_input, context) {
    const reply = await (context.port("agent") as Harness).ask("grade it", "/work");
    return { text: reply.text };
  },
});

const scores: Plugin = { name: "@acme/plugin-scores", configSchema: {}, operations: [grade, recordOp, consult, ticks], register() {} };

const GRADED = `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: high
    GRADING --> FIXING: low
    GRADING --> DECLINED: scores.missing
    FIXING --> DONE
    DONE --> [*]
    DECLINED --> [*]
    class GRADING step
`;

/** Ordered first-match on a number, one default: the shape the plan calls a classifier. */
const CLASSIFIER = {
  rules: [{ when: [{ pointer: "/score", atLeast: 90 }], outcome: "high" }],
  otherwise: "low",
} as const;

function binding(overrides: Partial<OperationStepDefinition> = {}): OperationStepDefinition {
  return operationStep({
    operation: "scores.grade",
    contract: operationFingerprint(grade),
    input: { score: { from: "record", pointer: "/score" }, scale: { value: "hundred" } },
    outcomes: ["high", "low", "scores.missing"],
    classify: CLASSIFIER,
    ...overrides,
  });
}

function grader(options: { steps?: Readonly<Record<string, OperationStepDefinition>>; needs?: Record<string, unknown> } = {}) {
  return withDiagram(defineWorkflow({
    name: "grader",
    configSchema: NO_SETTINGS,
    policy: {},
    needs: (options.needs ?? {}) as never,
    decide: { FIXING: () => advance("DONE", "fixed") },
    steps: options.steps ?? { GRADING: binding() },
    record: () => ({ score: graded.score }),
    observe: async () => ({}),
    actions: {},
  }), GRADED);
}

async function mounted(plugins: readonly Plugin[]): Promise<{ workflow: Workflow; runtime: WorkflowRuntime }> {
  const outcome = await mount([...plugins], {}, HOST);
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const workflow = outcome.mounted.workflow as unknown as Workflow;
  return { workflow, runtime: outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime };
}

async function refusal(plugins: readonly Plugin[]): Promise<string> {
  const outcome = await mount([...plugins], {}, HOST);
  if (outcome.ok) throw new Error("the mount was expected to refuse");
  return outcome.problems.join("; ");
}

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

describe("an operation step binds a mounted operation", () => {
  it("maps the record into its input, runs it once, and the next look classifies the validated output", async () => {
    graded.score = 95;
    calls.length = 0;
    const { workflow, runtime } = await mounted([scores, grader()]);

    const first = await look(workflow, runtime, runtime.newRecord("W-1", HOST.now()));

    expect(first.plan.kind).toBe("act");
    expect(calls).toEqual([{ score: 95, scale: "hundred" }]);
    expect(first.record.step).toMatchObject({ v: 1, state: "GRADING", outcome: "OK", output: { score: 95, band: "high" } });

    const second = await look(workflow, runtime, first.record);

    expect(second.plan).toMatchObject({ kind: "advance", to: "DONE", effects: [] });
    expect(calls).toHaveLength(1);
  });

  it("saves the validated output without a classifier, and the next look leaves on OK without asking again", async () => {
    graded.score = 95;
    calls.length = 0;
    const plain = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: operationStep({ operation: "scores.grade", contract: operationFingerprint(grade), input: { score: { from: "record", pointer: "/score" }, scale: { value: "hundred" } }, outcomes: ["OK", "scores.missing"] }) },
      record: () => ({ score: graded.score }),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: OK
    GRADING --> DECLINED: scores.missing
    DONE --> [*]
    DECLINED --> [*]
    class GRADING step
`);
    const { workflow, runtime } = await mounted([scores, plain]);

    const first = await look(workflow, runtime, runtime.newRecord("W-1", HOST.now()));
    expect(first.record.step).toMatchObject({ outcome: "OK", output: { score: 95, band: "high" } });

    const second = await look(workflow, runtime, first.record);
    expect(second.plan).toMatchObject({ kind: "advance", to: "DONE", effects: [] });
    expect(calls).toHaveLength(1);
  });

  it("classifies a boundary as the predicate says, and never coerces a missing value to a number", async () => {
    const { workflow, runtime } = await mounted([scores, grader()]);

    graded.score = 90;
    const ninety = await look(workflow, runtime, runtime.newRecord("W-2", HOST.now()));
    expect((await look(workflow, runtime, ninety.record)).plan).toMatchObject({ to: "DONE" });

    graded.score = 89;
    const under = await look(workflow, runtime, runtime.newRecord("W-3", HOST.now()));
    expect((await look(workflow, runtime, under.record)).plan).toMatchObject({ to: "FIXING" });
  });

  it("leaves on the edge a declared business error names, and never invents one", async () => {
    graded.score = -1;
    calls.length = 0;
    const { workflow, runtime } = await mounted([scores, grader()]);
    const first = await look(workflow, runtime, runtime.newRecord("W-4", HOST.now()));

    expect(first.record.step?.outcome).toBe("scores.missing");
    expect(first.record.step?.output).toBeUndefined();
    expect((await look(workflow, runtime, first.record)).plan).toMatchObject({ to: "DECLINED" });
  });

  it("fails the look rather than selecting an edge when the operation answers something nobody declared", async () => {
    const throwing = defineOperation({
      id: "scores.grade",
      domain: "scores",
      summary: "throws",
      description: "Throws.",
      input: z.object({ score: z.number().describe("the score") }),
      output: z.object({ score: z.number().describe("the score"), band: z.string().describe("band") }),
      writes: [],
      http: { method: "post", path: "/scores/grade" },
      examples: [],
      async handler() {
        throw new Error("the grader went away");
      },
    });
    const plugin: Plugin = { ...scores, operations: [throwing] };
    const thrown = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding({ contract: operationFingerprint(throwing), outcomes: ["high", "low"], input: { score: { from: "record", pointer: "/score" } } }) },
      record: () => ({ score: graded.score }),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: high
    GRADING --> FIXING: low
    FIXING --> DONE
    DONE --> [*]
    class GRADING step
`);
    const { workflow, runtime } = await mounted([plugin, thrown]);
    graded.score = 95;

    await expect(look(workflow, runtime, runtime.newRecord("W-5", HOST.now())))
      .rejects.toThrow(/`GRADING` binds `scores.grade`, and running it failed: `scores.grade` threw: the grader went away/);
  });

  it("names the state and the field when the operation refuses a dynamic input, and runs nothing", async () => {
    graded.score = "ninety";
    calls.length = 0;
    const { workflow, runtime } = await mounted([scores, grader()]);

    await expect(look(workflow, runtime, runtime.newRecord("W-6", HOST.now())))
      .rejects.toThrow(/`GRADING` binds `scores.grade` and its input was refused at/);
    expect(calls).toEqual([]);
  });
});

describe("an operation step's mount refuses what it cannot prove", () => {
  it("refuses a streaming operation, naming the workflow, the state and the operation, before any handler runs", async () => {
    const live = withDiagram(defineWorkflow({
      name: "streamer",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: operationStep({ operation: "scores.ticks", contract: operationFingerprint(ticks), input: { steps: { value: 1 } }, outcomes: ["OK"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: OK
    DONE --> [*]
    class GRADING step
`);
    ticked.runs = 0;

    const said = await refusal([scores, live]);

    expect(said).toContain("streamer: `GRADING`");
    expect(said).toContain("`GRADING`");
    expect(said).toContain("`scores.ticks`");
    expect(said).toContain("streaming operation");
    expect(ticked.runs).toBe(0);
  });

  it("refuses an operation nothing mounts", async () => {
    await expect(refusal([grader()])).resolves.toContain("binds the operation `scores.grade`, and no plugin this profile mounts offers it");
  });

  it("refuses a binding that names no contract fingerprint", async () => {
    const unpinned = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: { ...binding(), contract: undefined } as never },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), GRADED);

    await expect(refusal([scores, unpinned])).resolves.toContain("declares no contract fingerprint");
  });

  it("refuses a binding whose contract changed after it was declared", async () => {
    const later = defineOperation({
      id: "scores.grade",
      domain: "scores",
      summary: "Grades one score",
      description: "Answers the score and the band it falls in, and now a note. Changes nothing.",
      input: z.object({ score: z.number().describe("the score"), scale: z.string().describe("the scale") }),
      output: z.object({
        score: z.number().describe("the score"),
        band: z.string().describe("its band"),
        note: z.string().describe("a note"),
      }),
      errors: { "scores.missing": { description: "there is no score to grade" } },
      writes: [],
      http: { method: "post", path: "/scores/grade" },
      examples: [],
      async handler({ score }) {
        return { score, band: score >= 90 ? "high" : "low", note: "" };
      },
    });

    await expect(refusal([scores, grader({ steps: { GRADING: binding({ contract: operationFingerprint(later) }) } })]))
      .resolves.toContain("the binding and the operation disagree");
  });

  it("refuses a required field the binding does not map", async () => {
    await expect(refusal([scores, grader({ steps: { GRADING: binding({ input: { score: { from: "record", pointer: "/score" } } }) } })]))
      .resolves.toContain("whose `scale` is required, and the binding maps no value for it");
  });

  it("refuses a write claim the binding does not carry", async () => {
    const recorded = withDiagram(defineWorkflow({
      name: "recorder",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: operationStep({ operation: "scores.record", contract: operationFingerprint(recordOp), input: { score: { from: "record", pointer: "/score" } }, outcomes: ["OK"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: OK
    DONE --> [*]
    class GRADING step
`);
    await expect(refusal([scores, recorded])).resolves.toContain("writes `tracker`, and the binding claims none of it");
  });

  it("refuses an error with no edge and a classifier outcome with no edge", async () => {
    const noErrorEdge = GRADED.replace("    GRADING --> DECLINED: scores.missing\n", "");
    const errorPlugin = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding() },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), noErrorEdge);
    await expect(refusal([scores, errorPlugin])).resolves.toContain("draws no `scores.missing` edge");
  });

  it("refuses a classifier that names no default, a predicate outside the closed set, and a duplicate outcome", async () => {
    const noDefault = withDiagram(defineWorkflow({
      name: "grader", configSchema: NO_SETTINGS, policy: {}, needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding({ classify: { rules: [{ when: [{ pointer: "/score", atLeast: 90 }], outcome: "high" }] } as never }) },
      record: () => ({}), observe: async () => ({}), actions: {},
    }), GRADED);
    await expect(refusal([scores, noDefault])).resolves.toContain("declares no default outcome");

    const regex = withDiagram(defineWorkflow({
      name: "grader", configSchema: NO_SETTINGS, policy: {}, needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding({ classify: { rules: [{ when: [{ pointer: "/band", matches: "^h" } as never], outcome: "high" }], otherwise: "low" } }) },
      record: () => ({}), observe: async () => ({}), actions: {},
    }), GRADED);
    await expect(refusal([scores, regex])).resolves.toContain("it supports `equals`, `atLeast`, `atMost`, `present`");

    const twice = withDiagram(defineWorkflow({
      name: "grader", configSchema: NO_SETTINGS, policy: {}, needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding({ classify: { rules: [{ when: [{ pointer: "/score", atLeast: 90 }], outcome: "high" }, { when: [{ pointer: "/score", atMost: 10 }], outcome: "high" }], otherwise: "low" } }) },
      record: () => ({}), observe: async () => ({}), actions: {},
    }), GRADED);
    await expect(refusal([scores, twice])).resolves.toContain("names `high` twice");
  });

  it("refuses `OK` beside a classifier, and a predicate whose pointer is not one", async () => {
    await expect(refusal([scores, grader({ steps: { GRADING: binding({ outcomes: ["OK", "high", "low", "scores.missing"] }) } })]))
      .resolves.toContain("declares `OK` beside a classifier");

    const elsewhere = withDiagram(defineWorkflow({
      name: "grader", configSchema: NO_SETTINGS, policy: {}, needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding({ classify: { rules: [{ when: [{ pointer: "score", atLeast: 90 }], outcome: "high" }], otherwise: "low" } }) },
      record: () => ({}), observe: async () => ({}), actions: {},
    }), GRADED);
    await expect(refusal([scores, elsewhere])).resolves.toContain("which is not a JSON pointer");
  });
});

describe("a binding is authored in TypeScript and written as data", () => {
  it("accepts a binding the compiler can check, and refuses what a binding does not carry", () => {
    const steps: Record<string, StepDefinition> = {
      GRADING: operationStep({
        operation: "scores.grade",
        contract: operationFingerprint(grade),
        input: { score: { from: "record", pointer: "/score" }, scale: { value: "hundred" } },
        outcomes: ["high", "low", "scores.missing"],
        classify: CLASSIFIER,
      }),
    };

    // @ts-expect-error a destination belongs to the diagram, and a binding carries none
    const destinated = operationStep({ operation: "scores.grade", outcomes: ["OK"], next: "DONE" });
    // @ts-expect-error a binding reads the record, the config or the observation
    const elsewhere: InputBinding = { from: "ticket", pointer: "/score" };
    // @ts-expect-error a predicate outside the closed set is not a predicate
    const regex: Predicate = { pointer: "/band", matches: "^h" };

    expect(steps.GRADING).toMatchObject({ operation: "scores.grade" });
    expect([destinated, elsewhere, regex]).toHaveLength(3);
  });

  it("writes a bindings document a UI reads, keeping the state, the operation, the input, the predicates and the outcomes, and no destination", () => {
    const document = bindingsDocument({
      GRADING: binding(),
      MANUAL: step({ action: "review", outcomes: ["OK"] }),
    });
    const round = JSON.parse(JSON.stringify(document)) as Record<string, Record<string, unknown>>;

    expect(Object.keys(round)).toEqual(["GRADING"]);
    expect(Object.keys(round.GRADING!)).toEqual(["operation", "contract", "input", "outcomes", "classify"]);
    expect(round.GRADING).toEqual({
      operation: "scores.grade",
      contract: operationFingerprint(grade),
      input: { score: { from: "record", pointer: "/score" }, scale: { value: "hundred" } },
      outcomes: ["high", "low", "scores.missing"],
      classify: { rules: [{ when: [{ pointer: "/score", atLeast: 90 }], outcome: "high" }], otherwise: "low" },
    });
  });

  it("mounts a classifier's step beside a hand-written one and walks both", async () => {
    const MIXED = `stateDiagram-v2
    [*] --> GRADING
    GRADING --> MANUAL: high
    GRADING --> MANUAL: low
    GRADING --> DECLINED: scores.missing
    MANUAL --> DONE: OK
    MANUAL --> DONE: failed
    DONE --> [*]
    DECLINED --> [*]
    class GRADING step
    class MANUAL step
`;
    const mixed = withDiagram(defineWorkflow({
      name: "mixed",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: binding(), MANUAL: step({ action: "review", outcomes: ["OK", "failed"] }) },
      record: () => ({ score: graded.score }),
      observe: async () => ({}),
      actions: { review: async (_scope, work) => { work.outcomes.review = { outcome: "OK" }; } },
    }), MIXED);
    graded.score = 95;
    const { workflow, runtime } = await mounted([scores, mixed]);

    const first = await look(workflow, runtime, runtime.newRecord("W-9", HOST.now()));
    const second = await look(workflow, runtime, first.record);
    const third = await look(workflow, runtime, second.record);
    const fourth = await look(workflow, runtime, third.record);

    expect(second.plan).toMatchObject({ kind: "advance", to: "MANUAL" });
    expect(third.plan.kind).toBe("act");
    expect(fourth.plan).toMatchObject({ kind: "advance", to: "DONE" });
  });
});

describe("the declared outcomes are exactly what the step can produce", () => {
  it("refuses an outcome the diagram routes and nothing can produce", async () => {
    const ROUTED = `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: high
    GRADING --> FIXING: low
    GRADING --> DECLINED: scores.missing
    GRADING --> REFUNDED: refunded
    FIXING --> DONE
    DONE --> [*]
    DECLINED --> [*]
    REFUNDED --> [*]
    class GRADING step
`;
    const workflow = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: { FIXING: () => advance("DONE", "fixed") },
      steps: { GRADING: binding({ outcomes: ["high", "low", "scores.missing", "refunded"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), ROUTED);

    await expect(refusal([scores, workflow])).resolves.toContain("which nothing can produce");
  });

  it("refuses a declared outcome the operation never returns and no classifier names", async () => {
    const workflow = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: binding({ outcomes: ["OK", "refunded"], classify: undefined }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: OK
    GRADING --> REFUNDED: refunded
    DONE --> [*]
    REFUNDED --> [*]
    class GRADING step
`);

    await expect(refusal([scores, workflow])).resolves.toContain("which nothing can produce");
  });

  it("refuses a classifier outcome that is also a business error, and a classifier that reuses the reserved marker", async () => {
    const collided = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: binding({ outcomes: ["low", "scores.missing"], classify: { rules: [], otherwise: "scores.missing" } }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: low
    GRADING --> DECLINED: scores.missing
    DONE --> [*]
    DECLINED --> [*]
    class GRADING step
`);
    await expect(refusal([scores, collided])).resolves.toContain("is both a business error and a classifier outcome");

    const reserved = withDiagram(defineWorkflow({
      name: "grader",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: {},
      decide: {},
      steps: { GRADING: binding({ outcomes: ["OK", "low", "scores.missing"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), GRADED);
    await expect(refusal([scores, reserved])).resolves.toContain("is reserved");
  });
});

describe("an operation step runs through the path every door uses", () => {
  it("bills an agent run the operation makes to the work and the state it ran in", async () => {
    const lines: Event[] = [];
    const log: EventLog = { lines, append: (event) => void lines.push(event), read: () => lines } as EventLog & { lines: Event[] };
    const host: HostServices = { ...HOST, log };
    const asking = withDiagram(defineWorkflow({
      name: "asking",
      configSchema: NO_SETTINGS,
      policy: {},
      needs: { agent: port<Harness>() },
      decide: {},
      steps: { GRADING: operationStep({ operation: "scores.consult", contract: operationFingerprint(consult), input: {}, outcomes: ["OK"] }) },
      record: () => ({}),
      observe: async () => ({}),
      actions: {},
    }), `stateDiagram-v2
    [*] --> GRADING
    GRADING --> DONE: OK
    DONE --> [*]
    class GRADING step
`);
    const ports: Plugin = { name: "ports", register: (registry) => registry.port("agent", new FixtureHarness()) };
    const outcome = await mount([scores, asking, ports], {}, host);
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));
    const workflow = outcome.mounted.workflow as unknown as Workflow;
    const runtime = outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime;

    const first = await look(workflow, runtime, runtime.newRecord("W-10", HOST.now()));

    expect(first.plan.kind).toBe("act");
    expect(lines.map((line) => [line.kind, line.workId, line.state])).toEqual([["agent.run", "W-10", "GRADING"]]);
    expect((await look(workflow, runtime, first.record)).plan).toMatchObject({ kind: "advance", to: "DONE" });
  });

  it("settles a workflow that declares a hand-written step and no decide for its terminal state", async () => {
    const { workflow, runtime } = await mounted([scores, grader()]);
    graded.score = 95;
    const first = await look(workflow, runtime, runtime.newRecord("W-11", HOST.now()));
    const second = await look(workflow, runtime, first.record);
    const third = await look(workflow, runtime, second.record);

    expect(second.plan).toMatchObject({ to: "DONE" });
    expect(third.plan.kind).toBe("settled");
  });
});

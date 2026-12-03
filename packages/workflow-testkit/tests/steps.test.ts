import { describe, expect, it } from "vitest";
import {
  ConfigSchema,
  HostServices,
  Plugin,
  WORKFLOW_RUNTIME,
  WorkRecord,
  Workflow,
  WorkflowRuntime,
  advance,
  call,
  defineWorkflow,
  mount,
  step,
  withDiagram,
} from "@amykit/core";
import { conformance } from "../src/index.js";
import { walk } from "../src/walk.js";
import type { World } from "../src/world.js";

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-02T12:00:00.000Z"),
  paths: { state: "/state" },
};

const NO_SETTINGS = {} satisfies ConfigSchema;

const BUILDER = `stateDiagram-v2
    [*] --> BUILD
    BUILD --> REVIEW: passed
    BUILD --> FIXING: failed
    FIXING --> REVIEW
    REVIEW --> DONE
    DONE --> [*]
    class BUILD step
`;

/** The record the fixture starts the walk from: what the build will say. */
interface BuildRecord extends WorkRecord {
  wants?: string;
}

/** What the hooks saw, so the walk can prove they ran around the step. */
const hooks: string[] = [];

function builder(): Plugin {
  return withDiagram(defineWorkflow({
    name: "builder",
    configSchema: NO_SETTINGS,
    policy: {},
    needs: {},
    steps: { BUILD: step({ action: "build", outcomes: ["passed", "failed"] }) },
    decide: { FIXING: () => advance("REVIEW", "fixed"), REVIEW: () => advance("DONE", "reviewed") },
    before: (record) => {
      hooks.push(`before:${record.state}`);
      return undefined;
    },
    after: (plan) => {
      hooks.push(`after:${plan.kind}`);
      return plan;
    },
    record: (workId) => ({ wants: workId.includes("failed") ? "failed" : "passed" }),
    observe: async () => ({}),
    actions: {
      build: async (_scope, work) => {
        work.outcomes.build = { outcome: (work.record as BuildRecord).wants ?? "passed" };
      },
    },
  }), BUILDER);
}

function caller(): Plugin {
  return withDiagram(defineWorkflow({
    name: "caller",
    configSchema: NO_SETTINGS,
    policy: {},
    needs: {},
    calls: { BUILDING: call(builder()) },
    decide: {},
    record: () => ({}),
    observe: async () => ({}),
    actions: {},
  }), `stateDiagram-v2
    [*] --> BUILDING
    BUILDING --> DONE: DONE
    DONE --> [*]
    class BUILDING call
`);
}

function splitter(): Plugin {
  const lane = builder();
  return withDiagram(defineWorkflow({
    name: "splitter",
    configSchema: NO_SETTINGS,
    policy: {},
    needs: {},
    calls: { LANE_A: call(lane), LANE_B: call(lane) },
    decide: { START: () => advance("split", "split it"), merge: () => advance("DONE", "merged") },
    record: () => ({}),
    observe: async () => ({}),
    actions: {},
  }), `stateDiagram-v2
    state split <<fork>>
    state merge <<join>>
    [*] --> START
    START --> split
    split --> LANE_A
    split --> LANE_B
    LANE_A --> merge: DONE
    LANE_B --> merge: DONE
    merge --> DONE
    DONE --> [*]
    class LANE_A, LANE_B call
`);
}

async function mounted(plugins: readonly Plugin[]): Promise<{ workflow: Workflow; runtime: WorkflowRuntime }> {
  const outcome = await mount(plugins, {}, HOST);
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const workflow = outcome.mounted.workflow as unknown as Workflow;
  return { workflow, runtime: outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime };
}

/** One situation per outcome: the record's own factory reads the id and says what the build will report. */
const worlds: readonly World[] = [
  { name: "a build that says passed", workId: "W-passed" },
  { name: "a build that says failed", workId: "W-failed" },
];

describe("the kit walks every outcome a step declares", () => {
  it("walks both outcomes of one step with a fixture each, and finds nothing wrong", async () => {
    const { workflow, runtime } = await mounted([builder()]);
    const findings = await conformance(workflow, {
      runtime: () => runtime,
      worlds,
      everyEdge: true,
    });

    expect(findings).toEqual([]);
  });

  it("charges one attempt per visit and none for the look that only reads the outcome", async () => {
    const { workflow, runtime } = await mounted([builder()]);
    const passed = await walk(workflow, worlds[0]!, {
      runtime: () => runtime,
      ports: () => ({}),
      maxLooks: 50,
      start: new Date("2026-12-02T12:00:00.000Z"),
    });

    expect(passed.rest).toMatchObject({ state: "DONE", attempts: { BUILD: 1 } });
    // Two looks in BUILD: the one that ran the action, and the one that read what it said.
    const inBuild = passed.looks.filter((look) => look.record.state === "BUILD");
    expect(inBuild.map((look) => look.plan.kind)).toEqual(["act", "advance"]);
    expect(inBuild[1]!.plan).toMatchObject({ to: "REVIEW", effects: [] });
  });

  it("runs the workflow's hooks around the step's plan", async () => {
    const { workflow, runtime } = await mounted([builder()]);
    await walk(workflow, worlds[1]!, {
      runtime: () => runtime,
      ports: () => ({}),
      maxLooks: 50,
      start: new Date("2026-12-02T12:00:00.000Z"),
    });

    expect(hooks).toContain("before:BUILD");
    expect(hooks).toContain("after:act");
    expect(hooks).toContain("after:advance");
  });

  it("walks a step the caller calls, and a step in each lane of a fork", async () => {
    const called = await mounted([caller()]);
    const calledFindings = await conformance(called.workflow, {
      runtime: () => called.runtime,
      worlds,
      everyEdge: true,
    });

    const forked = await mounted([splitter()]);
    const forkedFindings = await conformance(forked.workflow, {
      runtime: () => forked.runtime,
      worlds,
      everyEdge: true,
    });

    expect(calledFindings).toEqual([]);
    expect(forkedFindings).toEqual([]);
  });
});

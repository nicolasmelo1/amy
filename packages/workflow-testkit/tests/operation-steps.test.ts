import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ConfigSchema,
  HostServices,
  Plugin,
  WORKFLOW_RUNTIME,
  WorkRecord,
  Workflow,
  WorkflowRuntime,
  advance,
  defineOperation,
  defineWorkflow,
  fail,
  mount,
  operationFingerprint,
  operationStep,
  withDiagram,
} from "@amykit/core";
import { conformance } from "../src/index.js";
import { walk } from "../src/walk.js";
import type { World } from "../src/world.js";

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-03T12:00:00.000Z"),
  paths: { state: "/state", profile: "/state/work" },
};

const NO_SETTINGS = {} satisfies ConfigSchema;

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

/** A value operation the worlds drive through the record, with no port and no model behind it. */
const grade = defineOperation({
  id: "scores.grade",
  domain: "scores",
  summary: "Grades one score",
  description: "Answers the band the score falls in. Changes nothing, and calls nobody.",
  input: z.object({ score: z.number().describe("the score") }),
  output: z.object({ score: z.number().describe("the score"), band: z.string().describe("its band") }),
  errors: { "scores.missing": { description: "there is no score to grade" } },
  writes: [],
  http: { method: "post", path: "/scores/grade" },
  examples: [
    { summary: "ninety", input: { score: 90 }, output: { score: 90, band: "high" } },
    { summary: "no score", input: { score: -1 }, output: { score: -1, band: "none" } },
  ],
  async handler({ score }) {
    if (score < 0) return fail("scores.missing", `there is no score ${score}`);
    return { score, band: score >= 90 ? "high" : "low" };
  },
});

const scores: Plugin = { name: "@acme/plugin-scores", configSchema: {}, operations: [grade], register() {} };

/** The record's own factory reads the id, so one world per outcome needs no fake behind the operation. */
function grader(): Plugin {
  return withDiagram(defineWorkflow({
    name: "grader",
    configSchema: NO_SETTINGS,
    policy: {},
    needs: {},
    decide: { FIXING: () => advance("DONE", "fixed") },
    steps: {
      GRADING: operationStep({
        operation: "scores.grade",
        contract: operationFingerprint(grade),
        input: { score: { from: "record", pointer: "/score" } },
        outcomes: ["high", "low", "scores.missing"],
        classify: { rules: [{ when: [{ pointer: "/score", atLeast: 90 }], outcome: "high" }], otherwise: "low" },
      }),
    },
    record: (workId) => ({ score: Number(/^W(-?\d+)/.exec(workId)?.[1] ?? "0") }),
    observe: async () => ({}),
    actions: {},
  }), GRADED);
}

async function mounted(): Promise<{ workflow: Workflow; runtime: WorkflowRuntime }> {
  const outcome = await mount([scores, grader()], {}, HOST);
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const workflow = outcome.mounted.workflow as unknown as Workflow;
  return { workflow, runtime: outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime };
}

/** One world per outcome the step declares, each saying what the operation will see. */
const worlds: readonly World[] = [
  { name: "a score that passes", workId: "W95" },
  { name: "a score that does not", workId: "W40" },
  { name: "no score at all", workId: "W-1" },
];

describe("the kit walks every outcome an operation step declares", () => {
  it("walks the classifier's two outcomes and a declared error, with no model call and no external write", async () => {
    const { workflow, runtime } = await mounted();
    const findings = await conformance(workflow, {
      runtime: () => runtime,
      worlds,
      everyEdge: true,
    });

    expect(findings).toEqual([]);
  });

  it("reaches the state each outcome names, and asks the operation once per visit", async () => {
    const { workflow, runtime } = await mounted();
    const walked = [];
    for (const [index, world] of worlds.entries()) {
      walked.push(await walk(workflow, world, {
        runtime: () => runtime,
        ports: () => ({}),
        maxLooks: 50,
        start: new Date(`2026-12-03T12:0${index}:00.000Z`),
      }));
    }

    expect(walked.map((one) => one.rest?.state)).toEqual(["DONE", "DONE", "DECLINED"]);
    expect(walked.every((one) => one.findings.length === 0)).toBe(true);
    expect(walked[0]!.looks.filter((look) => look.record.state === "GRADING").map((look) => look.plan.kind))
      .toEqual(["act", "advance"]);
  });

  it("stops the walk where the operation refuses its input, without moving the work", async () => {
    const { workflow, runtime } = await mounted();
    const refused: World = {
      name: "a score that is not a number",
      start: (now) => ({
        id: "W-refused",
        state: "GRADING",
        updatedAt: now.toISOString(),
        attempts: {},
        looks: {},
        history: [],
        score: "ninety",
      } as WorkRecord),
    };
    const found = await walk(workflow, refused, {
      runtime: () => runtime,
      ports: () => ({}),
      maxLooks: 10,
      start: new Date("2026-12-03T12:00:00.000Z"),
    });

    expect(found.rest?.state).toBe("GRADING");
    expect(found.findings.map((finding) => finding.property)).toEqual(["handlers"]);
    expect(found.findings[0]!.message).toContain("its input was refused at `score`");
  });
});

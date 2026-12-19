import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Workflow,
  defineOperation,
  defineWorkflow,
  operationFingerprint,
  operationStep,
  withDiagram,
  type Operation,
  type OperationStepDefinition,
  type StepDefinition,
} from "@amykit/core";
import * as testkit from "../src/index.js";

/** One diagnostic as `amy workflow check --json` reports it. */
interface Diagnostic {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly state?: string;
  readonly operation?: string;
  readonly pointer?: string;
  readonly message: string;
  readonly repair: string;
}

interface Check {
  readonly status: "passed" | "failed";
  readonly diagnostics: readonly Diagnostic[];
  readonly covered: Readonly<Record<string, readonly string[]>>;
}

/** The check the kit adds; named through the package entry so this file compiles before it exists. */
interface CompositionKit {
  compositionCheck?: (input: {
    readonly workflow: Workflow;
    readonly steps: Readonly<Record<string, StepDefinition>>;
    readonly operations: ReadonlyMap<string, Operation>;
    readonly fixtures?: Readonly<Record<string, readonly { readonly summary: string; readonly outcome: string }[]>>;
  }) => Check;
}

const kit = testkit as unknown as CompositionKit;

const DRAWN = `stateDiagram-v2
    [*] --> TRIAGE
    TRIAGE --> DONE: high
    TRIAGE --> REVIEW: low
    TRIAGE --> STOPPED: scores.missing
    REVIEW --> DONE: approved
    DONE --> [*]
    STOPPED --> [*]
    class TRIAGE step
`;

/** A value operation whose two examples cover both bands its classifier can name. */
const grade = defineOperation({
  id: "kit.grade",
  domain: "kit",
  summary: "Grades a score",
  description: "Answers the band a score falls in. Changes nothing.",
  input: z.object({ score: z.number().describe("the score") }),
  output: z.object({ band: z.string().describe("high or low") }),
  errors: { "kit.scores.missing": { description: "there is no score to grade" } },
  writes: [],
  http: { method: "post", path: "/kit/grade" },
  examples: [
    { summary: "high", input: { score: 95 }, output: { band: "high" } },
    { summary: "low", input: { score: 5 }, output: { band: "low" } },
  ],
  async handler({ score }) {
    return { band: score >= 90 ? "high" : "low" };
  },
});

/** An operation declared with no example at all: its error outcome can never be proved by one. */
const flag = defineOperation({
  id: "kit.flag",
  domain: "kit",
  summary: "Flags a resume",
  description: "Answers whether a resume is flagged. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume") }),
  output: z.object({ flagged: z.boolean().describe("whether it is flagged") }),
  errors: { "kit.flag.missing": { description: "there is no resume to flag" } },
  writes: [],
  http: { method: "post", path: "/kit/flag" },
  examples: [],
  async handler() {
    return { flagged: true };
  },
});

const operations = new Map<string, Operation>([
  [grade.id, grade],
  [flag.id, flag],
]);

const CLASSIFIER = { rules: [{ when: [{ pointer: "/band", equals: "high" }], outcome: "high" }], otherwise: "low" } as const;

function gradeStep(contract: string = operationFingerprint(grade)): OperationStepDefinition {
  return operationStep({
    operation: "kit.grade",
    contract,
    input: { score: { from: "record", pointer: "/score" } },
    outcomes: ["high", "low", "kit.scores.missing"],
    classify: CLASSIFIER,
  });
}

/** The fixture that proves the grade's error outcome, so a case about another state is not also about that one. */
const GRADE_ERROR = { "kit.grade": [{ summary: "there is no score to grade", outcome: "kit.scores.missing" }] } as const;

function flagStep(): OperationStepDefinition {
  return operationStep({
    operation: "kit.flag",
    contract: operationFingerprint(flag),
    input: { resume: { from: "record", pointer: "/resume" } },
    outcomes: ["OK", "kit.flag.missing"],
  });
}

/** One composed workflow, drawn once so every case is judged against the same topology. */
function composed(steps: Readonly<Record<string, OperationStepDefinition>>): Workflow {
  return withDiagram(defineWorkflow({
    name: "composed",
    configSchema: {},
    policy: {},
    needs: {},
    decide: { REVIEW: () => ({ kind: "advance", to: "DONE", why: "approved", effects: [] }) },
    steps,
    record: () => ({ score: 95, resume: "a resume" }),
    observe: async () => ({}),
    actions: {},
  }), DRAWN) as unknown as Workflow;
}

describe("a workflow's outcomes, checked against its mounted contracts", () => {
  it("outcome_coverage_and_structured_diagnostics", () => {
    const check = kit.compositionCheck;
    expect(typeof check).toBe("function");

    // The examples exercise the bands, and nothing exercises the declared error: a passing check would be optimism.
    const bands = check!({ workflow: composed({ TRIAGE: gradeStep() }), steps: { TRIAGE: gradeStep() }, operations });
    expect(bands.status).toBe("failed");
    expect(bands.covered.TRIAGE).toEqual(expect.arrayContaining(["high", "low"]));
    expect(bands.diagnostics.map((one) => one.message).join("\n")).toMatch(/kit\.scores\.missing/);

    // An error is proved by a fixture naming it — never by an example, which only leaves on a value.
    const covered = check!({
      workflow: composed({ TRIAGE: gradeStep() }),
      steps: { TRIAGE: gradeStep() },
      operations,
      fixtures: { "kit.grade": [{ summary: "there is no score to grade", outcome: "kit.scores.missing" }] },
    });
    expect(covered.status).toBe("passed");
    expect(covered.covered.TRIAGE).toEqual(expect.arrayContaining(["high", "low", "kit.scores.missing"]));
    expect(covered.diagnostics).toEqual([]);

    // An operation with no example leaves its error outcome unproved, and the check fails rather than passing.
    const unproved = check!({ workflow: composed({ TRIAGE: gradeStep(), REVIEW: flagStep() }), steps: { TRIAGE: gradeStep(), REVIEW: flagStep() }, operations, fixtures: GRADE_ERROR });
    expect(unproved.status).toBe("failed");
    const missing = unproved.diagnostics.find((one) => one.code === "outcome_unproved");
    expect(missing).toMatchObject({ severity: "error", state: "REVIEW", operation: "kit.flag", pointer: "/outcomes" });
    expect(missing?.message).toMatch(/kit\.flag\.missing/);
    // The repair names what to write, so a reader can act on the finding without asking.
    expect(missing?.repair).toMatch(/example|fixture/);

    // A declared fixture is what turns that outcome proved: coverage is not optimism.
    const proved = check!({
      workflow: composed({ TRIAGE: gradeStep(), REVIEW: flagStep() }),
      steps: { TRIAGE: gradeStep(), REVIEW: flagStep() },
      operations,
      fixtures: { ...GRADE_ERROR, "kit.flag": [{ summary: "a resume nobody has", outcome: "kit.flag.missing" }, { summary: "a resume", outcome: "OK" }] },
    });
    expect(proved.status).toBe("passed");
    expect(proved.covered.REVIEW).toEqual(expect.arrayContaining(["OK", "kit.flag.missing"]));

    // A binding written against another contract is refused, naming where to rebind.
    const drifted = check!({ workflow: composed({ TRIAGE: gradeStep("op1:0000000000000000") }), steps: { TRIAGE: gradeStep("op1:0000000000000000") }, operations });
    expect(drifted.status).toBe("failed");
    expect(drifted.diagnostics.find((one) => one.code === "contract_mismatch")).toMatchObject({
      severity: "error", state: "TRIAGE", operation: "kit.grade", pointer: "/contract",
    });
    expect(drifted.diagnostics.find((one) => one.code === "contract_mismatch")?.repair).toContain("amy workflow patch");

    // An operation this workflow does not bring is unmounted, and the repair says which two things to do about it.
    const absent = check!({ workflow: composed({ TRIAGE: gradeStep() }), steps: { TRIAGE: gradeStep(), REVIEW: operationStep({ ...flagStep(), operation: "kit.nobody" }) }, operations, fixtures: GRADE_ERROR });
    expect(absent.diagnostics.find((one) => one.code === "operation_unmounted")).toMatchObject({
      severity: "error", state: "REVIEW", operation: "kit.nobody", pointer: "/operation",
    });
    expect(absent.diagnostics.find((one) => one.code === "operation_unmounted")?.repair).toMatch(/mount|bind/);
  });
});

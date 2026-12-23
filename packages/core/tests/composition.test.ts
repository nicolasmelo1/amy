import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  HostServices,
  WORKFLOW_RUNTIME,
  Workflow,
  WorkflowRuntime,
  defineOperation,
  defineWorkflow,
  mount,
  operationFingerprint,
  operationStep,
  withDiagram,
  type Operation,
  type OperationStepDefinition,
  type Plugin,
} from "../src/index.js";
import * as core from "../src/index.js";

/**
 * The composition surface the plan adds, read off the package's own entry:
 * a test that named these members directly would not compile against the base
 * this evidence is recorded on.
 */
interface Composition {
  generateBindings?: (bindings: Readonly<Record<string, OperationStepDefinition>>) => string;
  managedBindingsOf?: (steps: Readonly<Record<string, { operation?: string }>>) => Readonly<Record<string, OperationStepDefinition>>;
  revisionOf?: (files: { readonly diagram: string; readonly bindings: string | null }) => string;
  compositionCheck?: (input: {
    readonly workflow: unknown;
    readonly steps: Readonly<Record<string, OperationStepDefinition>>;
    readonly operations: ReadonlyMap<string, Operation>;
    readonly fixtures?: Readonly<Record<string, readonly { readonly summary: string; readonly outcome: string }[]>>;
  }) => { readonly status: string; readonly diagnostics: readonly { readonly code: string; readonly message: string }[]; readonly covered: Readonly<Record<string, readonly string[]>> };
  compositionPatch?: (input: {
    readonly current: { readonly diagram: string; readonly bindings: string | null };
    readonly request: unknown;
    readonly offered: ReadonlyMap<string, Operation>;
    readonly revision: string;
    readonly declared?: Readonly<Record<string, OperationStepDefinition>>;
  }) => { readonly ok: true } | { readonly ok: false; readonly problems: readonly { readonly code: string; readonly message: string; readonly state?: string }[] };
  unifiedDiff?: (before: string, after: string, file: string) => string;
}

const composition = core as unknown as Composition;

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-14T12:00:00.000Z"),
  paths: { state: "/state", profile: "/state/composed" },
};

const DRAWN = `stateDiagram-v2
    [*] --> TRIAGE
    TRIAGE --> DONE: high
    TRIAGE --> DONE: low
    TRIAGE --> STOPPED: composition.scores.missing
    DONE --> [*]
    STOPPED --> [*]
    class TRIAGE step
`;

/** A mounted value operation, with one example per outcome the classifier can reach. */
const grade = defineOperation({
  id: "composition.grade",
  domain: "composition",
  summary: "Grades a score",
  description: "Answers the band a score falls in. Changes nothing.",
  input: z.object({ score: z.number().describe("the score") }),
  output: z.object({ band: z.string().describe("high or low") }),
  errors: { "composition.scores.missing": { description: "there is no score to grade" } },
  writes: [],
  http: { method: "post", path: "/composition/grade" },
  examples: [
    { summary: "high", input: { score: 95 }, output: { band: "high" } },
    { summary: "low", input: { score: 5 }, output: { band: "low" } },
  ],
  async handler({ score }) {
    return { band: score >= 90 ? "high" : "low" };
  },
});

const scores: Plugin = { name: "@acme/plugin-composition", configSchema: {}, operations: [grade], register() {} };

const CLASSIFIER = { rules: [{ when: [{ pointer: "/band", equals: "high" }], outcome: "high" }], otherwise: "low" } as const;

/** The binding a person would have written, and the generator must write identically. */
function binding(contract: string = operationFingerprint(grade)): OperationStepDefinition {
  return operationStep({
    operation: "composition.grade",
    contract,
    input: { score: { from: "record", pointer: "/score" } },
    outcomes: ["high", "low", "composition.scores.missing"],
    classify: CLASSIFIER,
  });
}

function workflowWith(steps: Readonly<Record<string, OperationStepDefinition>>) {
  return withDiagram(defineWorkflow({
    name: "composed",
    configSchema: {},
    policy: {},
    needs: {},
    decide: {},
    steps,
    record: () => ({ score: 95 }),
    observe: async () => ({}),
    actions: {},
  }), DRAWN);
}

/** A directory inside the repository's dependency tree: a generated module there resolves what it imports. */
function scratch(): string {
  const cache = fileURLToPath(new URL("../../../node_modules/.cache/", import.meta.url));
  fs.mkdirSync(cache, { recursive: true });
  return fs.mkdtempSync(path.join(cache, "amy-generated-"));
}

describe("a workflow composed from its bindings", () => {
  it("generated_bindings_mount_and_refuse_drift", async () => {
    const generate = composition.generateBindings;
    expect(typeof generate).toBe("function");

    const bindings = { TRIAGE: binding() };
    const generated = generate!({ TRIAGE: binding() });

    // The module is typo-proof TypeScript, and the same bindings write the same bytes every time.
    expect(generate!({ TRIAGE: binding() })).toBe(generated);
    expect(generated).toContain('import { operationStep } from "@amykit/core";');
    expect(generated).toContain("Readonly<Record<string, OperationStepDefinition>>");
    expect(generated).toContain('"TRIAGE": operationStep({');
    expect(generated).toContain(operationFingerprint(grade));
    // No JSON binding is imported, and the module is not a second source of topology.
    expect(generated).not.toContain(".json");
    expect(generated).not.toContain("-->");

    // The one defineWorkflow consumes it: the module mounts and its steps resolve against the mounted operation.
    const dir = scratch();
    try {
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "generated-consumer", type: "module", private: true }));
      fs.writeFileSync(path.join(dir, "bindings.generated.ts"), generated);
      fs.writeFileSync(path.join(dir, "index.ts"), [
        'import { defineWorkflow, withDiagram } from "@amykit/core";',
        'import { managedBindings } from "./bindings.generated.ts";',
        "",
        "export const plugin = withDiagram(defineWorkflow({",
        '  name: "generated",',
        "  configSchema: {},",
        "  policy: {},",
        "  needs: {},",
        "  decide: {},",
        "  steps: managedBindings,",
        "  record: () => ({ score: 95 }),",
        "  observe: async () => ({}),",
        "  actions: {},",
        `}), ${JSON.stringify(DRAWN)});`,
        "",
      ].join("\n"));

      const loaded = (await import(pathToFileURL(path.join(dir, "index.ts")).href)) as { plugin?: Plugin };
      expect(loaded.plugin).toBeDefined();
      const mounted = await mount([scores, loaded.plugin!], {}, HOST);
      expect(mounted.ok).toBe(true);
      if (!mounted.ok) return;
      const workflow = mounted.mounted.workflow as Workflow;
      // The declaration is readable without a mount too: what `amy workflow export --json` projects.
      const projected = (workflow as unknown as { steps?: Readonly<Record<string, OperationStepDefinition>> }).steps;
      expect(projected?.TRIAGE?.operation).toBe("composition.grade");
      expect(projected?.TRIAGE?.contract).toBe(operationFingerprint(grade));
      const runtime = mounted.mounted.contributions.get(WORKFLOW_RUNTIME)?.get(workflow.name) as WorkflowRuntime;
      const first = await runtime.observe(runtime.newRecord("W-1", HOST.now()));
      expect(workflow.plan(runtime.newRecord("W-1", HOST.now()), first, runtime.policy).kind).toBe("act");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    // A contract that moved is refused at mount until the binding is rebound.
    const moved = { ...grade } as Operation;
    const rebindable = await mount([{ ...scores, operations: [moved] }, workflowWith({ TRIAGE: binding("op1:0000000000000000") })], {}, HOST);
    expect(rebindable.ok).toBe(false);
    if (!rebindable.ok) expect(rebindable.problems.join("; ")).toMatch(/disagree/);

    // And the same pair is refused when an edit tries to publish it over the revision it no longer matches.
    const patch = composition.compositionPatch;
    expect(typeof patch).toBe("function");
    const offered = new Map<string, Operation>([[grade.id, grade]]);
    const current = { diagram: DRAWN, bindings: generated };
    const request = { revision: composition.revisionOf!(current), diagram: DRAWN, bindings: { TRIAGE: { ...binding(), contract: "op1:0000000000000000" } } };
    const outcome = patch!({ current, request, offered, revision: composition.revisionOf!(current) });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.problems.map((problem) => problem.code)).toContain("contract_mismatch");

    // The same request over the contract the operation offers is accepted, and rewrites the module in place of the old one.
    const accepted = patch!({ current, request: { ...request, bindings: { TRIAGE: binding() } }, offered, revision: composition.revisionOf!(current) });
    expect(accepted.ok).toBe(true);
    expect(bindings.TRIAGE.contract).toBe(operationFingerprint(grade));
  });
});

describe("a composition the check and the patch hold to what is mounted", () => {
  const offered = new Map<string, Operation>([[grade.id, grade]]);

  /** The pair as it lies on disk: the drawing, and the module the bindings generate. */
  function pair(diagram: string = DRAWN) {
    return { diagram, bindings: composition.generateBindings!({ TRIAGE: binding() }) };
  }

  /** A patch request against one pair: the drawing it keeps, and the bindings it declares. */
  function requestOf(files: { readonly diagram: string; readonly bindings: string | null }, diagram: string) {
    return { revision: composition.revisionOf!(files), diagram, bindings: { TRIAGE: binding() } };
  }

  it("check_proves_only_the_outcomes_something_exercises", () => {
    const steps = { TRIAGE: binding() };
    const workflow = workflowWith(steps);
    // The same operation with one example: `low` and the declared error stay reachable, and nothing reaches them.
    const half = { ...grade, examples: [grade.examples[0]!] } as Operation;
    const partial = composition.compositionCheck!({ workflow, steps, operations: new Map([[half.id, half]]) });
    expect(partial.status).toBe("failed");
    const said = partial.diagnostics.map((one) => one.message).join("\n");
    expect(said).toContain("`low`");
    expect(said).toContain("`composition.scores.missing`");
    expect(partial.covered.TRIAGE ?? []).not.toContain("low");

    // A fixture proves the one outcome it names, and no other: an error is never proved by an example.
    const named = { "composition.grade": [{ summary: "the scores are gone", outcome: "composition.scores.missing" }] };
    const afterFixture = composition.compositionCheck!({ workflow, steps, operations: new Map([[half.id, half]]), fixtures: named });
    const still = afterFixture.diagnostics.map((one) => one.message).join("\n");
    expect(still).toContain("`low`");
    expect(still).not.toContain("`composition.scores.missing`");

    // Every outcome exercised, by an example or a fixture, is the only state in which the check passes.
    const whole = composition.compositionCheck!({ workflow, steps, operations: offered, fixtures: named });
    expect(whole.status).toBe("passed");
    expect(whole.covered.TRIAGE).toEqual(expect.arrayContaining(["high", "low", "composition.scores.missing"]));
  });

  it("check_proves_a_business_error_from_its_declared_example", () => {
    const steps = { TRIAGE: binding() };
    const workflow = workflowWith(steps);
    // The error carries its own example: no fixture is needed to prove the outcome.
    const explained = {
      ...grade,
      errors: {
        "composition.scores.missing": {
          description: "there is no score to grade",
          example: { summary: "the score is missing", input: { score: -1 } },
        },
      },
    } as Operation;
    const proved = composition.compositionCheck!({ workflow, steps, operations: new Map([[explained.id, explained]]) });
    expect(proved.status).toBe("passed");
    expect(proved.diagnostics).toEqual([]);
    expect(proved.covered.TRIAGE).toEqual(expect.arrayContaining(["high", "low", "composition.scores.missing"]));

    // Without that example the same binding fails, naming the error nobody proved.
    const missing = composition.compositionCheck!({ workflow, steps, operations: offered });
    expect(missing.status).toBe("failed");
    expect(missing.diagnostics.map((one) => one.message).join("\n")).toContain("composition.scores.missing");
  });

  it("patch_refuses_a_diagram_that_drops_an_outcome_its_binding_declares", () => {
    const files = pair();
    // The binding still leaves on the declared error, and the drawing routes it nowhere.
    const dropped = DRAWN.replace("    TRIAGE --> STOPPED: composition.scores.missing\n", "");
    const outcome = composition.compositionPatch!({ current: files, request: requestOf(files, dropped), offered, revision: composition.revisionOf!(files) });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.problems.map((one) => one.code)).toContain("outcome_edge_missing");
  });

  it("diff_previews_creation_insertion_and_removal", () => {
    const diff = composition.unifiedDiff;
    expect(typeof diff).toBe("function");
    expect(diff!("", "first\nsecond\nthird\n", "bindings.generated.ts")).toBe([
      "--- a/bindings.generated.ts",
      "+++ b/bindings.generated.ts",
      "@@ -0,0 +1,3 @@",
      "+first",
      "+second",
      "+third",
      "",
    ].join("\n"));
    expect(diff!("a\nb\nc\nd\n", "a\nb\nX\nc\nd\n", "workflow.mmd")).toBe([
      "--- a/workflow.mmd",
      "+++ b/workflow.mmd",
      "@@ -1,4 +1,5 @@",
      " a",
      " b",
      "+X",
      " c",
      " d",
      "",
    ].join("\n"));
    expect(diff!("a\nb\nX\nc\nd\n", "a\nb\nc\nd\n", "workflow.mmd")).toBe([
      "--- a/workflow.mmd",
      "+++ b/workflow.mmd",
      "@@ -1,5 +1,4 @@",
      " a",
      " b",
      "-X",
      " c",
      " d",
      "",
    ].join("\n"));
    expect(diff!("only\ntext\n", "", "workflow.mmd")).toBe([
      "--- a/workflow.mmd",
      "+++ b/workflow.mmd",
      "@@ -1,2 +0,0 @@",
      "-only",
      "-text",
      "",
    ].join("\n"));
  });

  it("patch_refuses_adopting_a_handwritten_state_as_a_step", () => {
    // `PASSED` is a person's decision; the request cannot make it managed by marking it a step.
    const withHand = `stateDiagram-v2
    [*] --> TRIAGE
    TRIAGE --> PASSED: high
    TRIAGE --> DONE: low
    TRIAGE --> STOPPED: composition.scores.missing
    PASSED --> DONE: approved
    DONE --> [*]
    STOPPED --> [*]
    class TRIAGE step
`;
    const adopted = `stateDiagram-v2
    [*] --> TRIAGE
    TRIAGE --> PASSED: high
    TRIAGE --> DONE: low
    TRIAGE --> STOPPED: composition.scores.missing
    PASSED --> DONE: high
    PASSED --> DONE: low
    PASSED --> STOPPED: composition.scores.missing
    DONE --> [*]
    STOPPED --> [*]
    class TRIAGE step
    class PASSED step
`;
    const files = { diagram: withHand, bindings: composition.generateBindings!({ TRIAGE: binding() }) };
    const request = { revision: composition.revisionOf!(files), diagram: adopted, bindings: { TRIAGE: binding(), PASSED: binding() } };
    const outcome = composition.compositionPatch!({ current: files, request, offered, revision: composition.revisionOf!(files), declared: { TRIAGE: binding() } });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.problems.map((one) => one.code)).toContain("custom_state_edit");
      expect(outcome.problems.some((one) => one.state === "PASSED")).toBe(true);
    }
  });

  it("patch_refuses_dropping_a_state_whose_route_is_written_by_hand", () => {
    // A person decides `PASSED` in TypeScript, between the managed step and the end.
    const withHand = DRAWN
      .replace("    TRIAGE --> DONE: high\n", "    TRIAGE --> PASSED: high\n")
      .replace("    DONE --> [*]\n", "    PASSED --> DONE: approved\n    DONE --> [*]\n");
    const files = pair(withHand);
    const without = withHand.replace("    TRIAGE --> PASSED: high\n", "    TRIAGE --> DONE: high\n").replace("    PASSED --> DONE: approved\n", "");
    const outcome = composition.compositionPatch!({ current: files, request: requestOf(files, without), offered, revision: composition.revisionOf!(files) });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.problems.map((one) => one.code)).toContain("custom_state_edit");
      expect(outcome.problems.map((one) => one.message).join("\n")).toContain("`PASSED`");
    }
  });
});

describe("a composition the check and the patch refuse what a mount would", () => {
  const offered = new Map<string, Operation>([[grade.id, grade]]);

  function pair(diagram: string = DRAWN) {
    return { diagram, bindings: composition.generateBindings!({ TRIAGE: binding() }) };
  }

  function patchWith(files: { readonly diagram: string; readonly bindings: string | null }, request: unknown) {
    return composition.compositionPatch!({ current: files, request, offered, revision: composition.revisionOf!(files) });
  }

  it("patch_refuses_every_shape_a_managed_edit_may_not_take", () => {
    const files = pair();
    const codes = (request: unknown): readonly string[] => {
      const outcome = patchWith(files, request);
      expect(outcome.ok).toBe(false);
      return outcome.ok ? [] : outcome.problems.map((one) => one.code);
    };
    const base = { revision: composition.revisionOf!(files), diagram: DRAWN, bindings: { TRIAGE: binding() } };

    // A request that is not an object, and one that names no revision, are refused before anything is read.
    expect(codes(null)).toEqual(["request_invalid"]);
    expect(codes({ ...base, revision: "" })).toEqual(["request_invalid"]);
    // Nor is a drawing this reader cannot read, or a map of bindings that is not one.
    expect(codes({ ...base, diagram: "not a diagram" })).toEqual(["diagram_invalid"]);
    expect(codes({ ...base, bindings: [] })).toEqual(["request_invalid"]);
    expect(codes({ ...base, bindings: { TRIAGE: 3 } })).toEqual(["request_invalid"]);
    expect(codes({ ...base, bindings: { TRIAGE: { contract: "op1:0000000000000000" } } })).toEqual(["request_invalid"]);
    // A binding the diagram does not mark as a step, and a step the request leaves unbound.
    expect(codes({ ...base, bindings: { TRIAGE: binding(), REVIEWED: binding() } })).toContain("binding_not_a_step");
    expect(codes({ ...base, bindings: {} })).toContain("binding_missing");
    // An edge out of a step with no outcome label routes nothing a step can leave on.
    expect(codes({ ...base, diagram: DRAWN.replace("TRIAGE --> DONE: high", "TRIAGE --> DONE") })).toContain("outcome_edge_unknown");
    // A managed state dropped while its binding is still declared is refused by both rules that see it.
    const dropped = DRAWN
      .replace("    [*] --> TRIAGE\n", "    [*] --> DONE\n")
      .replace("    TRIAGE --> DONE: high\n", "")
      .replace("    TRIAGE --> DONE: low\n", "")
      .replace("    TRIAGE --> STOPPED: composition.scores.missing\n", "")
      .replace("    class TRIAGE step\n", "");
    expect(codes({ ...base, diagram: dropped })).toEqual(expect.arrayContaining(["binding_missing", "binding_not_a_step"]));
  });

  it("check_proves_a_successful_value_without_a_classifier", () => {
    // A binding that names no classifier leaves on the successful outcome, and its example proves that one.
    const plain = defineOperation({
      id: "composition.plain",
      domain: "composition",
      summary: "Answers the score it was given",
      description: "Returns the score unchanged. Changes nothing.",
      input: z.object({ score: z.number().describe("the score") }),
      output: z.object({ score: z.number().describe("the score") }),
      writes: [],
      http: { method: "post", path: "/composition/plain" },
      examples: [{ summary: "one score", input: { score: 1 }, output: { score: 1 } }],
      async handler({ score }) {
        return { score };
      },
    });
    const steps = { TRIAGE: operationStep({ operation: "composition.plain", contract: operationFingerprint(plain), input: { score: { from: "record", pointer: "/score" } }, outcomes: ["OK"] }) };
    const check = composition.compositionCheck!({ workflow: workflowWith(steps), steps, operations: new Map([[plain.id, plain]]) });
    expect(check.status).toBe("passed");
    expect(check.covered.TRIAGE).toEqual(["OK"]);
  });
});

import { StepDefinition, bindingsDocument, operationStep } from "@amykit/core";

/**
 * The contract this binding was written against: the fingerprint of
 * `browser.diff-screenshot` as the plugin ships it today.
 *
 * It is a literal on purpose. The binding is authored here, in TypeScript,
 * and names the schema it was written for; a plugin whose schema moved must
 * be refused at mount rather than followed by a binding that never saw the
 * change. `tests/bindings.test.ts` refuses a stale literal and names the
 * fingerprint it found: read the new schema, then paste that value here.
 */
const CONTRACT = "op1:32d6cb0dadd0bd2e";

/**
 * One Act in the whole workflow, and it is data: the plugin's operation
 * compares the pixels, its schema validates what came back, and the rules
 * turn its percentage into the three outcomes `workflow.mmd` routes.
 */
export const steps = {
  MEASURED: operationStep({
    operation: "browser.diff-screenshot",
    contract: CONTRACT,
    input: {
      baseline: { from: "record", pointer: "/baseline" },
      threshold: { from: "record", pointer: "/threshold" },
    },
    outcomes: ["identical", "tolerated", "regression", "browser.failed"],
    classify: {
      rules: [
        { when: [{ pointer: "/mismatchPercent", equals: 0 }], outcome: "identical" },
        { when: [{ pointer: "/mismatchPercent", atMost: 2 }], outcome: "tolerated" },
      ],
      otherwise: "regression",
    },
  }),
} satisfies Record<string, StepDefinition>;

/** What a UI reads: the same bindings as data, and no destination anywhere. */
export const bindings = bindingsDocument(steps);

import { StepDefinition, bindingsDocument, operationFingerprint, operationStep } from "@amykit/core";
import { plugin as browser } from "@amykit/plugin-agent-browser";

/** The shipped operation this workflow binds; its handler is the plugin's, never a copy of it. */
function shipped(id: string) {
  const found = browser.operations?.find((one) => one.id === id);
  if (!found) throw new Error(`the browser plugin no longer offers \`${id}\``);
  return found;
}

const measured = shipped("browser.diff-screenshot");

/**
 * One Act in the whole workflow, and it is data: the plugin's operation
 * compares the pixels, its schema validates what came back, and the rules
 * turn its percentage into the three outcomes `workflow.mmd` routes. The
 * fingerprint is written down, so an operation that changed under this
 * binding is refused at mount instead of guessing.
 */
export const steps = {
  MEASURED: operationStep({
    operation: "browser.diff-screenshot",
    contract: operationFingerprint(measured),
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

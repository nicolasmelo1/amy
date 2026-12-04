import { ConfigSchema, defineWorkflow } from "@amykit/core";
import { decide } from "./decide.js";
import { steps } from "./steps.js";

export const configSchema = {
  policy: { type: "record", description: "workflow policy", default: {} },
} satisfies ConfigSchema;

/**
 * A look is measured against its design before it ships.
 *
 * There is no handwritten action. The one Act is the bound operation, and the
 * classifier decides from the percentage it returned on the next look; the
 * two states left in `decide` are the review a person does and the loop that
 * gives up after two fixes.
 */
export const plugin = defineWorkflow({
  name: "look-check",
  pluginName: "@amykit/workflow-look-check",
  configSchema,
  policy: {},
  needs: {},
  steps,
  decide,
  record: (workId) => ({ baseline: `designs/${workId}.png` }),
  observe: async () => ({}),
  actions: {},
});

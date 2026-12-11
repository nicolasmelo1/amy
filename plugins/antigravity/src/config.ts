import type { ConfigSchema } from "@amykit/core";

/** What this plugin needs told to it, and nothing more. */
export const configSchema = {
  model: {
    type: "string",
    description: "passed to agy as --model. Empty leaves the choice to agy",
    default: "",
  },
  models: {
    type: "string[]",
    description:
      "the model tiers to offer the relay, cheapest first. One agent is contributed per tier, named `antigravity:<model>`. Empty means a single agent named `antigravity`",
    default: [],
  },
  effort: {
    type: "string",
    description: "reasoning effort passed as --effort (low, medium, high, xhigh, max)",
    default: "",
  },
  timeoutMs: {
    type: "number",
    description: "how long one agent call may run before it is given up on",
    default: 30 * 60 * 1000,
  },
  sandbox: {
    type: "boolean",
    description: "run agy with --sandbox terminal restrictions enabled",
    default: false,
  },
  quotaGroup: {
    type: "string",
    description: "quota group name to read from `agy usage --json`",
    default: "Gemini Models",
  },
} satisfies ConfigSchema;

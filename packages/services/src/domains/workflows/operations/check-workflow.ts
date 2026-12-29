import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
    name: z.string().describe("the configured workflow to check"),
    compose: z.boolean().default(false).describe("check the composition instead of walking the lifecycle: mounted bindings, contracts and outcome coverage")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const checkWorkflow = defineOperation({
  id: "workflows.check",
  domain: "workflows",
  summary: "Drive a workflow's walkthrough, or check its composition with --json",
  description: "Walks the configured workflow's lifecycle, or checks its composition when asked for it. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/check" },
  cli: { words: ["workflow", "check"], positional: ["name"] },
  examples: [{ summary: "a call", input: {"name": "errand", "compose": false}, output: {"lines": ["errand settles: its walkthrough is green"]} }],
  async handler(input, context) {
    return await new WorkflowsService(context).run<z.output<typeof output>>("workflows.check", input as Record<string, unknown>);
  },
});

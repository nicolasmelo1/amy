import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const listWorkflows = defineOperation({
  id: "workflows.list",
  domain: "workflows",
  summary: "Every workflow this install can drive",
  description: "Lists each configured profile's workflow, whether it is installed, where it lives and how many records it holds. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/workflows" },
  cli: { words: ["workflow", "list"], default: true },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["errand   @amykit/workflow-errand   0 record(s)  default"]} }],
  async handler(input, context) {
    return await new WorkflowsService(context).run<z.output<typeof output>>("workflows.list", input as Record<string, unknown>);
  },
});

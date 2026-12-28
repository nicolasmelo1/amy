import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
    spec: z.string().describe("a package amy installed, or a path to a workflow's directory or entry"),
    into: z.string().describe("the workflow of your own it is copied into, under ~/.amy/workflows")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const addWorkflow = defineOperation({
  id: "workflows.add",
  domain: "workflows",
  summary: "Copy a workflow into one of your own, to call it there as code you own",
  description: "Copies an installed or local workflow into one of the person's own workflows. Writes the workflow directory.",
  input,
  output,
  errors: {},
  writes: ["workflow"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/add" },
  cli: { words: ["workflow", "add"], positional: ["spec"] },
  examples: [{ summary: "a call", input: {"spec": "@amykit/workflow-errand", "into": "mine"}, output: {"lines": ["copied into ~/.amy/workflows/mine"]} }],
  async handler(input, context) {
    return await new WorkflowsService(context).run<z.output<typeof output>>("workflows.add", input as Record<string, unknown>);
  },
});

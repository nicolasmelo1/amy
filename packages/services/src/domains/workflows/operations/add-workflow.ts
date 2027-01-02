import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
  spec: z.string().describe("a package amy installed, or a path to a workflow's directory or entry"),
  into: z.string().describe("the workflow of your own it is copied into, under ~/.amy/workflows"),
});

const output = z.object({
  added: z.boolean().describe("whether the workflow was copied into the target"),
  spec: z.string().describe("the source workflow specifier"),
  name: z.string().optional().describe("the resolved workflow name"),
  directory: z.string().optional().describe("the directory the workflow was copied into"),
  entry: z.string().optional().describe("the copied entry, relative to the workflow directory"),
});

export const addWorkflow = defineOperation({
  id: "workflows.add",
  domain: "workflows",
  summary: "Copy a workflow into one of your own, to call it there as code you own",
  description: "Copies an installed or local workflow into one of the person's own workflows. Writes the workflow directory.",
  input,
  output,
  errors: {
    "workflows.add_refused": {
      description: "The workflow could not be copied into the named workflow of the person's own.",
      exit: 1,
    },
  },
  writes: ["workflow"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/add" },
  cli: { words: ["workflow", "add"], positional: ["spec"], presentation: "workflow-add" },
  examples: [{ summary: "a call", input: { spec: "@amykit/workflow-errand", into: "mine" }, output: { added: true, spec: "@amykit/workflow-errand" } }],
  async handler(parsed, context) {
    return await new WorkflowsService(context).add(parsed);
  },
});

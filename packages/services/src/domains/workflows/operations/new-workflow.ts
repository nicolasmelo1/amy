import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
  name: z.string().describe("one directory name, such as oncall"),
  from: z.string().optional().describe("a Mermaid stateDiagram-v2 to copy in as the workflow's shape, every decision a stub"),
});

const output = z.object({
  created: z.boolean().describe("whether the workflow directory was created"),
  name: z.string().describe("the workflow's name"),
  directory: z.string().describe("the directory where the workflow was written"),
});

export const newWorkflow = defineOperation({
  id: "workflows.new",
  domain: "workflows",
  summary: "Write an editable workflow under ~/.amy/workflows",
  description: "Writes a new workflow of the person's own, copying in the shape a Mermaid file names. Writes the workflow directory.",
  input,
  output,
  errors: {
    "workflows.new_refused": {
      description: "The workflow could not be written where it was asked for.",
      exit: 1,
    },
  },
  writes: ["workflow"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/new" },
  cli: { words: ["workflow", "new"], positional: ["name"], presentation: "workflow-new" },
  examples: [{ summary: "a call", input: { name: "oncall" }, output: { created: true, name: "oncall", directory: "~/.amy/workflows/oncall" } }],
  async handler(parsed, context) {
    return await new WorkflowsService(context).create(parsed);
  },
});

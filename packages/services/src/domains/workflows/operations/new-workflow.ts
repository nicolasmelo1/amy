import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
    name: z.string().describe("one directory name, such as oncall"),
    from: z.string().optional().describe("a Mermaid stateDiagram-v2 to copy in as the workflow's shape, every decision a stub")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const newWorkflow = defineOperation({
  id: "workflows.new",
  domain: "workflows",
  summary: "Write an editable workflow under ~/.amy/workflows",
  description: "Writes a new workflow of the person's own, copying in the shape a Mermaid file names. Writes the workflow directory.",
  input,
  output,
  errors: {},
  writes: ["workflow"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/new" },
  cli: { words: ["workflow", "new"], positional: ["name"] },
  examples: [{ summary: "a call", input: {"name": "oncall"}, output: {"lines": ["wrote ~/.amy/workflows/oncall"]} }],
  async handler(input, context) {
    return await new WorkflowsService(context).run<z.output<typeof output>>("workflows.new", input as Record<string, unknown>);
  },
});

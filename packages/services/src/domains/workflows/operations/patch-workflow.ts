import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
    name: z.string().describe("the configured workflow to patch"),
    file: z.string().describe("the request: the revision it was read at, the diagram, and the managed bindings"),
    apply: z.boolean().default(false).describe("write the two managed files, when the revision still matches"),
    revision: z.string().optional().describe("the revision the composition was read at, as `amy workflow export --json` names it")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const patchWorkflow = defineOperation({
  id: "workflows.patch",
  domain: "workflows",
  summary: "Preview a revision-bound edit to workflow.mmd and bindings.generated.ts, and publish it with --apply",
  description: "Reads a revision-bound patch request and either prints the diff or applies it when the revision still matches. Writes the workflow's managed files when applied.",
  input,
  output,
  errors: {},
  writes: ["workflow"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/patch" },
  cli: { words: ["workflow", "patch"], positional: ["name"] },
  examples: [{ summary: "a call", input: {"name": "errand", "file": "patch.json"}, output: {"lines": ["applied 1"]} }],
  async handler(input, context) {
    return await new WorkflowsService(context).run<z.output<typeof output>>("workflows.patch", input as Record<string, unknown>);
  },
});

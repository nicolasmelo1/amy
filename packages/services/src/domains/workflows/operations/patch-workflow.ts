import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
  name: z.string().describe("the configured workflow to patch"),
  file: z.string().describe("the request: the revision it was read at, the diagram, and the managed bindings"),
  apply: z.boolean().default(false).describe("write the two managed files, when the revision still matches"),
  revision: z.string().optional().describe("the revision the composition was read at, as `amy workflow export --json` names it"),
});

const output = z.object({
  patched: z.boolean().describe("whether the patch was applied"),
  name: z.string().describe("the workflow that was patched"),
  summary: z.string().describe("a human-readable summary of the patch or preview"),
});

export const patchWorkflow = defineOperation({
  id: "workflows.patch",
  domain: "workflows",
  summary: "Preview a revision-bound edit to workflow.mmd and bindings.generated.ts, and publish it with --apply",
  description: "Reads a revision-bound patch request and either prints the diff or applies it when the revision still matches. Writes the workflow's managed files when applied.",
  input,
  output,
  errors: {
    "workflows.patch_refused": {
      description: "The patch was refused: the revision moved, a binding is unmounted, or a generated file was edited by hand.",
      exit: 1,
    },
  },
  writes: ["workflow"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/patch" },
  cli: { words: ["workflow", "patch"], positional: ["name"], presentation: "workflow-patch" },
  examples: [{ summary: "a call", input: { name: "errand", file: "patch.json" }, output: { patched: true, name: "errand", summary: "applied 1" } }],
  async handler(parsed, context) {
    return await new WorkflowsService(context).patch(parsed);
  },
});

import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({
  name: z.string().describe("the configured workflow to check"),
  mode: z
    .enum(["walk", "compose"])
    .default("walk")
    .describe("walk the lifecycle, or compose to check the composition: mounted bindings, contracts and outcome coverage"),
});

const output = z.object({
  name: z.string().describe("the workflow that was checked"),
  mode: z.enum(["walk", "compose"]).describe("whether the check walked the lifecycle or checked composition"),
  ok: z.boolean().describe("whether the check passed"),
  problems: z.array(z.string()).describe("any problems reported by the check"),
  summary: z.string().describe("a human-readable summary of the check result"),
  status: z.string().optional().describe("composition check status when checked in compose mode"),
  diagnostics: z.array(z.record(z.string(), z.unknown())).optional().describe("structured diagnostics from composition checking"),
  composition: z.record(z.string(), z.unknown()).optional().describe("full composition check details"),
  covered: z.record(z.string(), z.array(z.string())).optional().describe("which outcomes each bound state proved, in compose mode"),
  stubs: z.array(z.string()).optional().describe("the decisions left unwritten, in walk mode"),
  drawnNotWalked: z
    .array(
      z.object({
        from: z.string().describe("the state the edge leaves"),
        to: z.string().describe("the state the edge reaches"),
      }),
    )
    .optional()
    .describe("edges the diagram draws that no walk took, in walk mode"),
});

export const checkWorkflow = defineOperation({
  id: "workflows.check",
  domain: "workflows",
  summary: "Drive a workflow's walkthrough, or check its composition with --compose",
  description: "Walks the configured workflow's lifecycle, or checks its composition when --compose is given. Never writes.",
  input,
  output,
  errors: {
    "workflows.check_failed": {
      description: "The workflow walkthrough or composition check did not pass.",
    },
  },
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/workflows/check" },
  cli: {
    words: ["workflow", "check"],
    positional: ["name"],
    presentation: "workflow-check",
    selects: { mode: { flag: "--compose", value: "compose" } },
  },
  examples: [
    {
      summary: "a call",
      input: { name: "errand", mode: "walk" },
      output: { name: "errand", mode: "walk", ok: true, problems: [], summary: "errand settles: its walkthrough is green" },
    },
  ],
  async handler(parsed, context) {
    const result = await new WorkflowsService(context).check(parsed);
    if (!result.ok) {
      return fail(
        "workflows.check_failed",
        result.problems.length > 0 ? result.problems.join("\n") : result.summary,
        result,
      );
    }
    // SF_FALSIFIER=drop_composition_diagnostics: a green composition with its diagnostics gone.
    if (process.env.SF_FALSIFIER === "drop_composition_diagnostics") {
      const { diagnostics: _dropped, ...rest } = result;
      return rest as typeof result;
    }
    return result;
  },
});

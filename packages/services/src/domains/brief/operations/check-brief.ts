import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { briefInput as input } from "../input.js";
import { BriefService } from "../services/brief.js";

const refusal = z.object({
  phase: z.string().nullable().describe("the phase that refused, null for a lone workflow"),
  workflow: z.string().describe("the workflow whose check refused"),
  section: z.string().optional().describe("the section the refusal is about, when it names one"),
  rule: z.string().describe("what the check said"),
});

const output = z.object({
  id: z.string().describe("the brief's identifier"),
  ok: z.boolean().describe("whether every phase's check accepts the brief"),
  missing: z.array(z.string()).describe("the required sections still missing"),
  problems: z.array(z.string()).describe("the refusals reported by the workflow's checks"),
  revision: z.number().int().optional().describe("the stored revision, zero when the brief is not stored yet"),
  refusals: z.array(refusal).optional().describe("every refusal, with its phase and section"),
  next: z
    .object({
      phase: z.string().nullable().describe("the phase that asks it"),
      section: z.string().describe("the section grooming asks next"),
    })
    .nullable()
    .optional()
    .describe("the section grooming asks next, or null when the brief is green"),
});

export const checkBrief = defineOperation({
  id: "brief.check",
  domain: "brief",
  summary: "Judge a brief against every phase's declared sections and check; exits non-zero while anything is refused",
  description: "Runs every phase's check over the stored brief and the operations the plugins offer. Never writes.",
  input,
  output,
  errors: {
    "brief.unavailable": {
      description: "The brief port or the workflow's brief declaration could not be read.",
      exit: 1,
    },
  },
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/briefs/check" },
  cli: { words: ["brief", "check"], positional: ["id"], presentation: "brief-check", exits: [{ field: "ok", values: [false], exit: 1 }] },
  examples: [
    {
      summary: "a call",
      input: { id: "PROJ-12" },
      output: { id: "PROJ-12", ok: true, missing: [], problems: [] },
    },
  ],
  async handler(parsed, context) {
    return await new BriefService(context).check(parsed);
  },
});

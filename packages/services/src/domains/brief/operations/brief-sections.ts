import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const input = z.object({});

const output = z.object({
  phases: z
    .array(
      z.object({
        phase: z.string().nullable().describe("the phase folder that declares a brief, null for a lone workflow"),
        workflow: z.string().describe("the workflow that declares it"),
        sections: z.array(z.string()).describe("the sections that phase asks for"),
        check: z.boolean().describe("whether that phase declares a check"),
      }),
    )
    .optional()
    .describe("what each phase declares"),
  sections: z
    .array(
      z.object({
        phase: z.string().nullable().describe("the phase that asks the section"),
        section: z.string().describe("the section name"),
      }),
    )
    .describe("the brief's sections in walk order, each with the phase that asks it"),
});

export const briefSections = defineOperation({
  id: "brief.sections",
  domain: "brief",
  summary: "The sections the workflow's brief asks for, in the order grooming asks them, and which phase asks each",
  description: "Reads the mounted workflow's brief declaration and lists its sections in walk order. Never writes.",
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
  http: { method: "post", path: "/v1/briefs/sections" },
  cli: { words: ["brief", "sections"], presentation: "brief-sections" },
  examples: [{ summary: "a call", input: {}, output: { sections: [{ phase: "brief", section: "goal" }] } }],
  async handler(_parsed, context) {
    return await new BriefService(context).sections();
  },
});

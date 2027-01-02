import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const input = z.object({
  id: z.string().describe("the brief id, as the workflow named it"),
  section: z.string().describe("a section the workflow's brief declares"),
  body: z.string().optional().describe("the answer; read from standard input when omitted or `-`"),
  from: z.string().optional().describe("read the answer from a file, which is how a body with newlines is written without a shell"),
  explains: z.string().optional().describe("the work ids the brief explains, comma-separated; kept from the stored brief when omitted"),
});

const output = z.object({
  id: z.string().describe("the brief's identifier"),
  section: z.string().describe("the section that was written"),
  written: z.boolean().describe("whether the section was written"),
  revision: z.number().int().optional().describe("the brief's revision after the write"),
});

export const writeBrief = defineOperation({
  id: "brief.write",
  domain: "brief",
  summary: "Answer one section of a brief through the brief port, replacing what it said before",
  description: "Writes one section the workflow's brief declares through the brief port. Never writes where the team reads.",
  input,
  output,
  errors: {
    "brief.unavailable": {
      description: "The brief port or the workflow's brief declaration could not be read.",
      exit: 1,
    },
    "brief.write_refused": {
      description: "The section is not declared, the answer is empty, or the body could not be read.",
      exit: 1,
    },
  },
  writes: ["brief"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/briefs/write" },
  cli: { words: ["brief", "write"], positional: ["id", "section", "body"], presentation: "brief-write" },
  examples: [
    {
      summary: "a call",
      input: { id: "PROJ-12", section: "goal", body: "ship the invoice badge", explains: "PROJ-12" },
      output: { id: "PROJ-12", section: "goal", written: true, revision: 1 },
    },
  ],
  async handler(parsed, context) {
    return await new BriefService(context).write(parsed);
  },
});

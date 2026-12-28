import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const input = z.object({
    id: z.string().describe("the brief id, as the workflow named it"),
    section: z.string().describe("a section the workflow's brief declares"),
    body: z.string().optional().describe("the answer; read from standard input when omitted or `-`"),
    from: z.string().optional().describe("read the answer from a file, which is how a body with newlines is written without a shell"),
    explains: z.string().optional().describe("the work ids the brief explains, comma-separated; kept from the stored brief when omitted")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const writeBrief = defineOperation({
  id: "brief.write",
  domain: "brief",
  summary: "Answer one section of a brief through the brief port, replacing what it said before",
  description: "Writes one section the workflow's brief declares through the brief port. Never writes where the team reads.",
  input,
  output,
  errors: {},
  writes: ["brief"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/briefs/write" },
  cli: { words: ["brief", "write"], positional: ["id", "section", "body"] },
  examples: [{ summary: "a call", input: {"id": "PROJ-12", "section": "goal", "body": "ship the invoice badge", "explains": "PROJ-12"}, output: {"lines": ["wrote `goal` to PROJ-12, revision 2"]} }],
  async handler(input, context) {
    return await new BriefService(context).run<z.output<typeof output>>("brief.write", input as Record<string, unknown>);
  },
});

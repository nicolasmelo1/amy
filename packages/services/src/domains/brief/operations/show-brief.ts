import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const input = z.object({
    id: z.string().describe("the brief id, as the workflow named it")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const showBrief = defineOperation({
  id: "brief.show",
  domain: "brief",
  summary: "The current statement of a feature, as the workflow keeps it",
  description: "Reads one brief through the mounted brief port, at the revision it now holds. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/briefs/{id}" },
  cli: { words: ["brief", "show"], positional: ["id"], default: true },
  examples: [{ summary: "a call", input: {"id": "PROJ-12"}, output: {"lines": ["PROJ-12, revision 1"]} }],
  async handler(input, context) {
    return await new BriefService(context).run<z.output<typeof output>>("brief.show", input as Record<string, unknown>);
  },
});

import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const showBriefInput = z.object({
  id: z.string().describe("the brief id, as the workflow named it"),
});

const showBriefOutput = z.object({
  id: z.string().describe("the brief's identifier"),
  found: z.boolean().describe("whether a brief with this id exists"),
  sections: z.array(z.string()).describe("the names of the brief's stored sections"),
  content: z.string().optional().describe("the rendered brief body, when available"),
  text: z.string().optional().describe("the same body as a reader renders it"),
  revision: z.number().int().optional().describe("the stored revision"),
  explains: z.array(z.string()).optional().describe("the work ids the brief explains"),
  updatedAt: z.string().optional().describe("when the brief was last written"),
});

export const showBrief = defineOperation({
  id: "brief.show",
  domain: "brief",
  summary: "The current statement of a feature, as the workflow keeps it",
  description: "Reads one brief through the mounted brief port, at the revision it now holds. Never writes.",
  input: showBriefInput,
  output: showBriefOutput,
  errors: {
    "brief.missing": {
      description: "No brief with that id is stored, or nothing mounted the brief port.",
      exit: 1,
    },
  },
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/briefs/{id}" },
  cli: { words: ["brief", "show"], positional: ["id"], default: true, presentation: "brief-show" },
  examples: [{ summary: "a call", input: { id: "PROJ-12" }, output: { id: "PROJ-12", found: true, sections: ["goal"] } }],
  async handler(parsed, context) {
    const result = await new BriefService(context).show(parsed);
    if (!result.found) return fail("brief.missing", `there is no brief \`${parsed.id}\``, result);
    return result;
  },
});

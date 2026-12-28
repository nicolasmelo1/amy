import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const briefSections = defineOperation({
  id: "brief.sections",
  domain: "brief",
  summary: "The sections the workflow's brief asks for, in the order grooming asks them, and which phase asks each",
  description: "Reads the mounted workflow's brief declaration and lists its sections in walk order. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/briefs/sections" },
  cli: { words: ["brief", "sections"] },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["goal"]} }],
  async handler(input, context) {
    return await new BriefService(context).run<z.output<typeof output>>("brief.sections", input as Record<string, unknown>);
  },
});

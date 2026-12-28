import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { BriefService } from "../services/brief.js";

const input = z.object({
    id: z.string().describe("the brief id, as the workflow named it")
  });
const output = z.object({
    ok: z.boolean().describe("whether every phase accepts the brief"),
    lines: z.array(z.string()).describe("the refusals and the next section to ask")
  });

export const checkBrief = defineOperation({
  id: "brief.check",
  domain: "brief",
  summary: "Judge a brief against every phase's declared sections and check; exits non-zero while anything is refused",
  description: "Runs every phase's check over the stored brief and the operations the plugins offer. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/briefs/check" },
  cli: { words: ["brief", "check"], positional: ["id"] },
  examples: [{ summary: "a call", input: {"id": "PROJ-12"}, output: {"ok": true, "lines": ["PROJ-12, revision 1: ready \u2014 every phase's check accepts it"]} }],
  async handler(input, context) {
    return await new BriefService(context).run<z.output<typeof output>>("brief.check", input as Record<string, unknown>);
  },
});

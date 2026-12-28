import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkService } from "../services/work.js";

const input = z.object({
    workId: z.string().describe("the work to bring forward, such as a ticket key")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const lookAtWork = defineOperation({
  id: "work.look",
  domain: "work",
  summary: "Look at one piece of work now, rather than when it was next due",
  description: "Brings the named work forward on the queue and releases it from an attempt ceiling. Writes the queue and the store.",
  input,
  output,
  errors: {},
  writes: ["queue", "store"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/work/look" },
  cli: { words: ["look"], positional: ["workId"] },
  examples: [{ summary: "a call", input: {"workId": "PROJ-12"}, output: {"lines": ["PROJ-12 is due now"]} }],
  async handler(input, context) {
    return await new WorkService(context).run<z.output<typeof output>>("work.look", input as Record<string, unknown>);
  },
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkService } from "../services/work.js";

const input = z.object({
    max: z.string().default("100").describe("stop after this many moves")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const runWork = defineOperation({
  id: "work.run",
  domain: "work",
  summary: "Keep advancing until nothing is due",
  description: "Advances piece by piece until the ceiling of moves is spent or nothing is due. Writes the queue, the store and the event log.",
  input,
  output,
  errors: {},
  writes: ["queue", "store", "event-log"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/work/run" },
  cli: { words: ["run"], placeholders: { max: "n" } },
  examples: [{ summary: "a call", input: {"max": "100"}, output: {"lines": ["nothing due"]} }],
  async handler(input, context) {
    return await new WorkService(context).run<z.output<typeof output>>("work.run", input as Record<string, unknown>);
  },
});

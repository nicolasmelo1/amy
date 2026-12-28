import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkService } from "../services/work.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const tickWork = defineOperation({
  id: "work.tick",
  domain: "work",
  summary: "Advance one piece of work by one move, discovering first",
  description: "Discovers work the workflow can find and takes one move. Writes the queue, the store and the event log.",
  input,
  output,
  errors: {},
  writes: ["queue", "store", "event-log"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/work/tick" },
  cli: { words: ["tick"] },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["nothing due"]} }],
  async handler(input, context) {
    return await new WorkService(context).run<z.output<typeof output>>("work.tick", input as Record<string, unknown>);
  },
});

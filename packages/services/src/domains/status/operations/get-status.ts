import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { StatusService } from "../services/status.js";

const input = z.object({
    all: z.boolean().default(false).describe("include work that has finished")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const getStatus = defineOperation({
  id: "status.read",
  domain: "status",
  summary: "Show where every piece of work stands and what the queue holds",
  description: "Reports every record the profile keeps, the queue and what waits on the person. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/status" },
  cli: { words: ["status"] },
  examples: [{ summary: "a machine with nothing queued", input: {"all": false}, output: {"lines": ["nothing queued"]} }],
  async handler(input, context) {
    return await new StatusService(context).run<z.output<typeof output>>("status.read", input as Record<string, unknown>);
  },
});

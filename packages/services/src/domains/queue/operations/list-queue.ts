import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { QueueService } from "../services/queue.js";

const input = z.object({});
const output = z.object({
  lines: z.array(z.string()).describe("the queue as the machine holds it"),
});

export const listQueue = defineOperation({
  id: "queue.list",
  domain: "queue",
  summary: "The queue this profile holds, and what is waiting on it",
  description: "Reads the queue the selected profile keeps and answers what is in it. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/queue" },
  cli: { words: ["queue"] },
  examples: [{ summary: "an empty queue", input: {}, output: { lines: [] } }],
  async handler(input, context) {
    return await new QueueService(context).run<z.output<typeof output>>("queue.list", input as Record<string, unknown>);
  },
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { QueueService } from "../services/queue.js";

const input = z.object({});

const output = z.object({
  items: z.array(z.string()).describe("the pending items waiting on the queue"),
  count: z.number().int().describe("the total number of pending items"),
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
  cli: { words: ["queue", "list"], default: true },
  examples: [{ summary: "an empty queue", input: {}, output: { items: [], count: 0 } }],
  async handler(_parsed, context) {
    return await new QueueService(context).list();
  },
});

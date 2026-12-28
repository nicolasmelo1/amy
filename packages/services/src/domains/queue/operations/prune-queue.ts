import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { QueueService } from "../services/queue.js";

const input = z.object({
    days: z.string().optional().describe("override the configured retention")
  });
const output = z.object({
    removed: z.number().describe("finished queue items removed"),
    retired: z.number().describe("briefs retired with their work")
  });

export const pruneQueue = defineOperation({
  id: "queue.prune",
  domain: "queue",
  summary: "Delete finished queue items past their retention",
  description: "Removes finished queue items and retired briefs older than the configured or given retention. Writes the queue and the brief store.",
  input,
  output,
  errors: {},
  writes: ["queue", "brief"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/queue/prune" },
  cli: { words: ["queue", "prune"] },
  examples: [{ summary: "a call", input: {"days": "30"}, output: {"removed": 0, "retired": 0} }],
  async handler(input, context) {
    return await new QueueService(context).run<z.output<typeof output>>("queue.prune", input as Record<string, unknown>);
  },
});

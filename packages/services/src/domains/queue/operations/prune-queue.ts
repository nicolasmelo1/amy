import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { QueueService } from "../services/queue.js";

const input = z.object({
  days: z
    .string()
    .refine(
      (value) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0,
      "retention days must be a non-negative number",
    )
    .optional()
    .describe("override the configured retention"),
});

const output = z.object({
  pruned: z.number().int().describe("the number of finished queue items removed"),
  retiredBriefs: z.number().int().describe("the number of retired briefs removed"),
  days: z.number().describe("the retention window in days used for pruning"),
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
  cli: { words: ["queue", "prune"], presentation: "queue-prune" },
  examples: [{ summary: "a call", input: { days: "30" }, output: { pruned: 0, retiredBriefs: 0, days: 30 } }],
  async handler(parsed, context) {
    return await new QueueService(context).prune(parsed);
  },
});

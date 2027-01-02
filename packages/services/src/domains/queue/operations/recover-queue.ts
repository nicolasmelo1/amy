import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { QueueService } from "../services/queue.js";

const input = z.object({});

const output = z.object({
  recovered: z.number().int().describe("the number of abandoned items returned to the queue"),
  ids: z.array(z.string()).describe("the identifiers of the recovered queue items"),
});

export const recoverQueue = defineOperation({
  id: "queue.recover",
  domain: "queue",
  summary: "Return items abandoned by a dead worker",
  description: "Returns the queue items a dead worker claimed and never finished. Writes the queue.",
  input,
  output,
  errors: {},
  writes: ["queue"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/queue/recover" },
  cli: { words: ["queue", "recover"], presentation: "queue-recover" },
  examples: [{ summary: "a call", input: {}, output: { recovered: 0, ids: [] } }],
  async handler(_parsed, context) {
    return await new QueueService(context).recover();
  },
});

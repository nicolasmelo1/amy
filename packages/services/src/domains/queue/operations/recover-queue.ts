import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { queueLines } from "../lines.js";
import { QueueService } from "../services/queue.js";

const input = z.object({});
const output = queueLines("the lines the command printed");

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
  cli: { words: ["queue", "recover"] },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["returned 0 abandoned item(s)"]} }],
  async handler(input, context) {
    return await new QueueService(context).run<z.output<typeof output>>("queue.recover", input as Record<string, unknown>);
  },
});

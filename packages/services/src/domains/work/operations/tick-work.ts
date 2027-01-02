import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkService } from "../services/work.js";
import { missed, moved } from "../move-schema.js";

const input = z.object({});

const output = z.object({
  ticked: z.boolean().describe("whether a move was taken"),
  processed: z.number().int().describe("the number of work items advanced"),
  summary: z.string().describe("a human-readable summary of the tick"),
  found: z.array(z.string()).optional().describe("the work ids discovery put on the queue"),
  moved: moved.optional().describe("the move the pass took, when one was attempted"),
  missed: missed.optional().describe("the host discovery could not reach before its deadline"),
  failed: z.boolean().optional().describe("whether the move failed"),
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
  cli: { words: ["tick"], presentation: "work-tick", exits: [{ field: "failed", values: [true], exit: 1 }] },
  examples: [{ summary: "a call", input: {}, output: { ticked: true, processed: 0, summary: "nothing due", moved: { kind: "idle" } } }],
  async handler(_parsed, context) {
    return await new WorkService(context).tick();
  },
});

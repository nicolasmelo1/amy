import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { WorkService } from "../services/work.js";
import { missed, moved } from "../move-schema.js";

const input = z.object({
  max: z.string().default("100").describe("stop after this many moves: a whole number, 0 or more"),
});

const step = z.object({
  found: z.array(z.string()).describe("the work ids discovery put on the queue before this move"),
  moved: moved.describe("the move this pass took"),
  missed: missed.optional().describe("the host discovery could not reach before its deadline"),
});

const output = z.object({
  ran: z.boolean().describe("whether the loop ran"),
  paused: z.boolean().describe("whether the handbrake prevented running"),
  processed: z.number().int().describe("the number of moves completed"),
  summary: z.string().describe("a human-readable summary of the run"),
  steps: z.array(step).optional().describe("every pass the run took, in order"),
  max: z.number().int().optional().describe("the ceiling of moves the run was given"),
  stopped: z.boolean().optional().describe("whether the run ended because the handbrake was pulled"),
  stopReason: z.string().optional().describe("why the handbrake was pulled, when it stopped the run"),
  failed: z.boolean().optional().describe("whether any move failed"),
});

export const runWork = defineOperation({
  id: "work.run",
  domain: "work",
  summary: "Keep advancing until nothing is due",
  description: "Advances piece by piece until the ceiling of moves is spent or nothing is due. Writes the queue, the store and the event log.",
  input,
  output,
  errors: {
    "work.paused": {
      description: "The handbrake is on, so the run refuses to start and names the reason.",
      exit: 1,
    },
    "work.invalid_max": {
      description: "max is not a whole number of moves, so the run is refused before opening a session.",
      exit: 2,
    },
  },
  writes: ["queue", "store", "event-log"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/work/run" },
  cli: { words: ["run"], placeholders: { max: "n" }, presentation: "work-run", exits: [{ field: "failed", values: [true], exit: 1 }] },
  examples: [{ summary: "a call", input: { max: "100" }, output: { ran: true, paused: false, processed: 0, summary: "nothing due", steps: [{ found: [], moved: { kind: "idle" } }] } }],
  async handler(parsed, context) {
    const result = await new WorkService(context).run(parsed);
    // Only a handbrake that refused the start is a failure; a run that was
    // already moving when stopped answers its own output with what it did.
    // SF_FALSIFIER=refuse_interrupted_run: a stopped run is refused as if the handbrake had held it at the start.
    if (!result.ran && result.paused && process.env.SF_FALSIFIER !== "refuse_interrupted_run") {
      const reason = context.stopSwitch?.reason() ?? "paused";
      return fail("work.paused", `the handbrake is on: ${reason}. Run \`amy start\` to release it.`, result);
    }
    return result;
  },
});

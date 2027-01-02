import { z } from "zod";

/** What discovery could not look at before its deadline, as the work operations declare it. */
export const missed = z.object({
  host: z.string().describe("the host that did not answer before the deadline"),
  deadlineMs: z.number().describe("how long discovery waited for it"),
});

/** The move one pass took, whole: the domain's discriminated result, never a bare kind. */
export const moved = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("idle").describe("nothing was due") }),
  z.object({ kind: z.literal("stopped").describe("the loop was stopped"), reason: z.string().describe("why it stopped") }),
  z.object({
    kind: z.literal("worked").describe("one piece of work moved"),
    workId: z.string().describe("the work that moved"),
    from: z.string().describe("the state it moved from"),
    to: z.string().describe("the state it moved to"),
    plan: z.string().optional().describe("what kind of move the plan took"),
    why: z.string().describe("why the move was taken"),
    retryAfterMs: z.number().optional().describe("when it asked to be looked at again, in milliseconds"),
  }),
  z.object({
    kind: z.literal("failed").describe("the move failed"),
    workId: z.string().describe("the work that failed"),
    state: z.string().describe("the state it was in"),
    error: z.string().describe("what went wrong"),
  }),
  z.object({
    kind: z.literal("parked").describe("the move was held back"),
    workId: z.string().describe("the work that was parked"),
    state: z.string().describe("the state it waits in"),
    reason: z.string().describe("why it was parked"),
    retryAfterMs: z.number().describe("when it looks again, in milliseconds"),
  }),
]);

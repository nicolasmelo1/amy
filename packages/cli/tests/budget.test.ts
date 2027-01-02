import type { Event, OperationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { StatusService } from "../../services/src/domains/status/services/status.js";

/**
 * `amy budget` reports prevented starts from the log, not from a counter of
 * its own: the lines come from the same events the ceiling reads.
 */
const context = (events: readonly Event[]): OperationContext =>
  ({
    host: {
      status: {
        readBudgetSource: async () => ({
          rawBudget: { perFiveHours: { costUsd: 20 } },
          clock: () => NOW,
          events: () => events,
          usage: async () => [],
        }),
      },
    },
    stopSwitch: { isRequested: async () => false },
  }) as unknown as OperationContext;

const NOW = new Date("2026-09-07T12:00:00.000Z");

function parked(at: Date): Event {
  return { at: at.toISOString(), kind: "progress.parked", detail: { reason: "no new evidence" } } as Event;
}

describe("the budget's prevented starts", () => {
  it("counts the progress.parked events inside the window and ignores the ones outside it", async () => {
    const result = await new StatusService(
      context([
        parked(new Date(NOW.getTime() - 10 * 60_000)),
        parked(new Date(NOW.getTime() - 20 * 60_000)),
        parked(new Date(NOW.getTime() - 30 * 24 * 60 * 60_000)),
      ]),
    ).readBudget();
    expect(result.report).toContain("2 prevented start(s) from no new evidence");
    expect(result.report).toContain("perFiveHours");
  });

  it("reports no prevented starts when the log carries none", async () => {
    const result = await new StatusService(context([])).readBudget();
    expect(result.report).toContain("0 prevented start(s) from no new evidence");
    expect(result.report).toContain("new work: allowed");
  });
});

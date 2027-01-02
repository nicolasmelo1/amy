import type { OperationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { StatusService } from "../src/domains/status/services/status.js";
import type { BudgetSourceData } from "../src/runtime.js";

async function budgetOf(source: BudgetSourceData) {
  return await new StatusService(context({ status: { readBudgetSource: async () => source } })).readBudget();
}

function context(host: unknown, paused = false): OperationContext {
  return {
    host,
    stopSwitch: { isRequested: async () => paused },
  } as unknown as OperationContext;
}

const budgetOk = { perFiveHours: { costUsd: 10 } };

describe("the status service reads whichever runtime answered", () => {
  it("falls back to a runtime that read its own status, keeping the handbrake", async () => {
    const service = new StatusService(
      context(
        {
          status: {
            readStatus: async () => ({
              running: false,
              paused: false,
              active: 0,
              queued: 0,
              summary: "stopped",
            }),
          },
        },
        true,
      ),
    );
    await expect(service.readStatus({ all: false })).resolves.toMatchObject({ paused: true, summary: "stopped" });
  });

  it("refuses a status read with neither runtime", async () => {
    const service = new StatusService(context({ status: {} }));
    await expect(service.readStatus({ all: false })).rejects.toThrow(/status\.read/);
  });

  it("falls back to a runtime that read its own budget, and refuses none", async () => {
    const viaRuntime = new StatusService(
      context({
        status: {
          readBudget: async () => ({
            spent: 0,
            records: 0,
            allowed: true,
            windows: [],
            usage: [],
            report: "new work: allowed",
          }),
        },
      }),
    );
    await expect(viaRuntime.readBudget()).resolves.toMatchObject({ allowed: true });
    const none = new StatusService(context({ status: {} }));
    await expect(none.readBudget()).rejects.toThrow(/budget\.read/);
  });
});

describe("the budget computed from its source", () => {
  it("refuses a budget that does not parse", async () => {
    await expect(
      budgetOf({
        rawBudget: { perFiveHours: { costUsd: "lots" } },
        events: () => [],
        usage: async () => [],
      }),
    ).rejects.toThrow();
  });

  it("draws usage with missing dates, an unofficial marker and an unavailable plan", async () => {
    const result = await budgetOf({
      rawBudget: budgetOk,
      events: () => [],
      usage: async () => [
        { subscription: "pro", result: { unavailable: "token expired" } },
        {
          subscription: "max",
          result: {
            unofficial: true,
            windows: [
              { label: "five", usedPercent: 10, startsAt: "2026-01-01T00:00:00.000Z" },
              { usedPercent: 20, resetsAt: "2026-01-02T00:00:00.000Z" },
              {},
            ],
          },
        },
        {},
      ],
    });
    expect(result.report).toContain("pro: unavailable — token expired");
    expect(result.report).toContain("max unofficial five: 10% (starts 2026-01-01T00:00:00.000Z)");
    expect(result.report).toContain("resets 2026-01-02T00:00:00.000Z");
    expect(result.report).toContain("period unknown");
  });

  it("notes unpriced runs only when a USD ceiling exists, and parks new work over a ceiling", async () => {
    const now = new Date("2026-01-15T12:00:00.000Z");
    const unpriced = {
      at: "2026-01-15T11:00:00.000Z",
      kind: "agent.run" as const,
      detail: { tokens: { input: 10, output: 5 } },
    };
    const noUsdCeiling = await budgetOf({
      rawBudget: { perFiveHours: { tokens: 1000 } },
      clock: () => now,
      events: () => [unpriced],
      usage: async () => [],
    });
    expect(noUsdCeiling.report).not.toContain("carry no price");
    expect(noUsdCeiling.ceiling).toBeUndefined();

    const withUsdCeiling = await budgetOf({
      rawBudget: budgetOk,
      clock: () => now,
      events: () => [unpriced],
      usage: async () => [],
    });
    expect(withUsdCeiling.report).toContain("carry no price");
    expect(withUsdCeiling.ceiling).toBe(10);

    const parked = await budgetOf({
      rawBudget: budgetOk,
      clock: () => now,
      events: () => [
        {
          at: "2026-01-15T11:00:00.000Z",
          kind: "agent.run" as const,
          detail: { tokens: { input: 10, output: 5 }, costUsd: 20, costSource: "reported" },
        },
      ],
      usage: async () => [],
    });
    expect(parked.report).toContain("new work: parked");
    expect(parked.allowed).toBe(false);
  });

  it("measures tokens against a token ceiling and reports no ceiling when there is none", async () => {
    const result = await budgetOf({
      rawBudget: { perFiveHours: { tokens: 100, costUsd: 0 } },
      clock: () => new Date("2026-01-15T12:00:00.000Z"),
      events: () => [
        {
          at: "2026-01-15T11:00:00.000Z",
          kind: "agent.run" as const,
          detail: { tokens: { input: 60, output: 40 }, costUsd: 1, costSource: "reported" },
        },
      ],
      usage: async () => [],
    });
    expect(result.report).toContain("100 tokens");
    expect(result.report).toContain("100%");
  });
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { StatusService } from "../services/status.js";

const input = z.object({});

const output = z.object({
  ceiling: z.number().optional().describe("the configured spend ceiling, when set"),
  spent: z.number().describe("the total spend recorded"),
  remaining: z.number().optional().describe("the remaining budget before the ceiling, when set"),
  records: z.number().int().describe("the number of usage records read"),
  allowed: z.boolean().optional().describe("whether new work is currently allowed under the budget"),
  reason: z.string().optional().describe("why new work is parked when not allowed"),
  windows: z
    .array(
      z.object({
        window: z.string().describe("budget window name"),
        runs: z.number().int().describe("number of agent runs in this window"),
        tokens: z.number().int().describe("billable tokens spent in this window"),
        costUsd: z.number().describe("measured USD cost in this window"),
        prevented: z.number().int().describe("number of runs prevented in this window"),
        unpriced: z.number().int().describe("number of unpriced runs in this window"),
      }),
    )
    .optional()
    .describe("per-window spend and run summaries"),
  usage: z.array(z.record(z.string(), z.unknown())).optional().describe("subscription usage entries reported by mounted plugins"),
  report: z.string().optional().describe("formatted budget report"),
});

export const getBudget = defineOperation({
  id: "budget.read",
  domain: "status",
  summary: "What the agents have spent, and how close that is to the ceiling",
  description: "Reads the configured ceiling and the usage the mounted plugins report. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/budget" },
  cli: { words: ["budget"], presentation: "budget" },
  examples: [{ summary: "a machine with no spend yet", input: {}, output: { spent: 0, records: 0 } }],
  async handler(_parsed, context) {
    return await new StatusService(context).readBudget();
  },
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { StatusService } from "../services/status.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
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
  cli: { words: ["budget"] },
  examples: [{ summary: "a machine with no spend yet", input: {}, output: {"lines": ["no spend recorded"]} }],
  async handler(input, context) {
    return await new StatusService(context).run<z.output<typeof output>>("budget.read", input as Record<string, unknown>);
  },
});

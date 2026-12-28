import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { ConfigService } from "../services/config.js";

const input = z.object({
    plugin: z.string().optional().describe("explain only this one plugin's settings")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const explainConfig = defineOperation({
  id: "config.explain",
  domain: "config",
  summary: "Every setting the machine and its mounted plugins carry, with its type, default and why",
  description: "Reads config.yaml and the mounted plugins' schemas and explains every setting. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/config/explain" },
  cli: { words: ["config", "explain"], positional: ["plugin"] },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["retentionDays  number  default: 30"]} }],
  async handler(input, context) {
    return await new ConfigService(context).run<z.output<typeof output>>("config.explain", input as Record<string, unknown>);
  },
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { ConfigService } from "../services/config.js";

const input = z.object({
  plugin: z.string().optional().describe("explain only this one plugin's settings"),
});

const output = z.object({
  path: z.string().describe("the path to the configuration file"),
  profiles: z.array(z.string()).describe("the configured profile names"),
  entries: z.array(z.string()).describe("the explained configuration entries"),
  lines: z.array(z.string()).optional().describe("the lines the report printed"),
  problems: z.array(z.string()).optional().describe("what the report refused, by name"),
  failed: z.boolean().optional().describe("whether anything was refused"),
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
  cli: { words: ["config", "explain"], positional: ["plugin"], presentation: "config-explain", exits: [{ field: "failed", values: [true], exit: 1 }] },
  examples: [
    {
      summary: "a call",
      input: {},
      output: { path: "~/.amy/config.yaml", profiles: ["default"], entries: ["retentionDays=30"] },
    },
  ],
  async handler(parsed, context) {
    return await new ConfigService(context).explain(parsed);
  },
});

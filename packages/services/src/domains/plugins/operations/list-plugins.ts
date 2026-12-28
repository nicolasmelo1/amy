import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { PluginsService } from "../services/plugins.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const listPlugins = defineOperation({
  id: "plugins.list",
  domain: "plugins",
  summary: "The plugins this install mounts, and what they assembled into",
  description: "Lists what each profile mounts, what is installed and not mounted, and what it assembled into. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/plugins" },
  cli: { words: ["plugin", "list"] },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["0 plugin(s) to mount, from .amy/config.yaml:"]} }],
  async handler(input, context) {
    return await new PluginsService(context).run<z.output<typeof output>>("plugins.list", input as Record<string, unknown>);
  },
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { PluginsService } from "../services/plugins.js";

const input = z.object({});

const listing = z.object({
  spec: z.string().describe("the specifier the config names"),
  loaded: z.boolean().describe("whether the plugin imported and answered"),
  installed: z.boolean().describe("whether the package is in the machine's own root"),
  version: z.string().optional().describe("the installed package's manifest version, when it has one"),
});

const output = z.object({
  plugins: z.array(z.string()).describe("the plugins mounted by this install"),
  profile: z.string().optional().describe("the profile whose mounts were listed"),
  source: z.string().optional().describe("where the list of specs came from"),
  entries: z.array(listing).optional().describe("one entry per spec to mount, with its version"),
  problems: z.array(z.string()).optional().describe("what the loader refused, by name"),
  installed: z.array(z.string()).optional().describe("every package in the machine's own root"),
  mountedCount: z.number().int().optional().describe("how many specs the profile mounts"),
  assembled: z
    .object({
      ports: z.number().int().describe("the number of ports mounted"),
      actions: z.number().int().describe("the number of actions mounted"),
      contributions: z.number().int().describe("the number of contributions mounted"),
      workflow: z.string().optional().describe("the workflow that assembled"),
      problems: z.array(z.string()).describe("why the machine did not assemble, if it did not"),
    })
    .optional()
    .describe("what the machine assembled into"),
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
  cli: { words: ["plugin", "list"], presentation: "plugin-list" },
  examples: [{ summary: "a call", input: {}, output: { plugins: [] } }],
  async handler(_parsed, context) {
    return await new PluginsService(context).list();
  },
});

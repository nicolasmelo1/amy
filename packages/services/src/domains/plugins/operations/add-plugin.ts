import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { PluginsService } from "../services/plugins.js";

const input = z.object({
    spec: z.string().describe("a package name, a URL, a git URL, or a path"),
    fork: z.boolean().default(false).describe("take the package's source as a fork this profile owns, instead of the config's `add`"),
    package: z.boolean().default(false).describe("install the published package, instead of the config's `add`"),
    to: z.string().optional().describe("the directory the fork goes into, instead of the config's `forks`")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const addPlugin = defineOperation({
  id: "plugins.add",
  domain: "plugins",
  summary: "Add a workflow or a plugin: install it, mount it, and check the machine boots",
  description: "Installs the package a person named, or takes its source as a fork, and refuses one the machine would not boot with. Writes the install and the config.",
  input,
  output,
  errors: {},
  writes: ["config", "plugins"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/plugins/add" },
  cli: { words: ["add"], positional: ["spec"], placeholders: { to: "dir", spec: "spec" } },
  examples: [{ summary: "a call", input: {"spec": "@amykit/workflow-errand"}, output: {"lines": ["installed @amykit/workflow-errand"]} }],
  async handler(input, context) {
    return await new PluginsService(context).run<z.output<typeof output>>("plugins.add", input as Record<string, unknown>);
  },
});

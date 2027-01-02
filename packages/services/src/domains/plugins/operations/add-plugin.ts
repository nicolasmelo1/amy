import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { PluginsService } from "../services/plugins.js";

const input = z.object({
  spec: z.string().describe("a package name, a URL, a git URL, or a path"),
  fork: z.boolean().default(false).describe("take the package's source as a fork this profile owns, instead of the config's `add`"),
  package: z.boolean().default(false).describe("install the published package, instead of the config's `add`"),
  to: z.string().optional().describe("the directory the fork goes into, instead of the config's `forks`"),
});

const output = z.object({
  added: z.boolean().describe("whether the plugin was added"),
  spec: z.string().describe("the plugin specifier that was added"),
  name: z.string().optional().describe("the resolved package name"),
  message: z.string().describe("a human-readable summary of what was installed"),
});

export const addPlugin = defineOperation({
  id: "plugins.add",
  domain: "plugins",
  summary: "Add a workflow or a plugin: install it, mount it, and check the machine boots",
  description: "Installs the package a person named, or takes its source as a fork, and refuses one the machine would not boot with. Writes the install and the config.",
  input,
  output,
  errors: {
    "plugins.add_failed": {
      description: "The plugin could not be installed, refused validation, or was rolled back.",
    },
  },
  writes: ["config", "plugins"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/plugins/add" },
  cli: { words: ["add"], positional: ["spec"], placeholders: { to: "dir", spec: "spec" } },
  examples: [
    {
      summary: "a call",
      input: { spec: "@amykit/workflow-errand" },
      output: { added: true, spec: "@amykit/workflow-errand", message: "installed @amykit/workflow-errand" },
    },
  ],
  async handler(parsed, context) {
    const result = await new PluginsService(context).add(parsed);
    if (result.ok === false) {
      return fail("plugins.add_failed", result.message, result);
    }
    return {
      added: result.added,
      spec: result.spec,
      ...(result.name !== undefined ? { name: result.name } : {}),
      message: result.message,
    };
  },
});

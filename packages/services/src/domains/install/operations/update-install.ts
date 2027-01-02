import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { InstallService } from "../services/install.js";

const input = z.object({
  package: z.string().optional().describe("one package to update, by the name the root's manifest carries"),
  check: z.boolean().default(false).describe("name every package that would move, and to what, without moving anything"),
  repair: z.boolean().default(false).describe("test the profiles and release an installation that may have moved"),
});

const output = z.object({
  updated: z.boolean().describe("whether any package was updated"),
  package: z.string().optional().describe("the package that was updated, when scoped to one"),
  version: z.string().optional().describe("the resulting version, when known"),
  message: z.string().describe("a human-readable summary of the update"),
  code: z.number().int().optional().describe("the exit code the update ended with: 1 recoverable, 2 busy, 3 incomplete"),
});

export const updateInstall = defineOperation({
  id: "install.update",
  domain: "install",
  summary: "Move this install forward: both roots, refusing to leave the machine half-updated",
  description: "Resolves both package roots again, installs what moved and rolls back a version that does not import or mount. Local-only: it writes the install. Runs before anything mounts.",
  input,
  output,
  errors: {
    "install.update_failed": {
      description: "The installation update did not complete, and the machine is as it was.",
      exit: 1,
    },
    "install.update_busy": {
      description: "Another update or the loop holds the installation: nothing was moved.",
      exit: 2,
    },
    "install.update_incomplete": {
      description: "The installation may have moved and no verified state replaced it; `amy update --repair` tests it.",
      exit: 3,
    },
  },
  writes: ["install"],
  mount: false,
  localOnly: true,
  http: { method: "post", path: "/v1/install/update" },
  cli: { words: ["update"], positional: ["package"], presentation: "update" },
  examples: [
    {
      summary: "a call",
      input: { check: true },
      output: { updated: false, message: "0 package(s) in the plugins root" },
    },
  ],
  async handler(parsed, context) {
    const result = await new InstallService(context).update(parsed);
    if (result.ok === false) {
      // SF_FALSIFIER=collapse_update_exit: busy and incomplete collapse into 1.
      const code = process.env.SF_FALSIFIER === "collapse_update_exit" ? 1 : (result.code ?? 1);
      const declared = code === 2 ? "install.update_busy" : code === 3 ? "install.update_incomplete" : "install.update_failed";
      return fail(declared, result.message, result);
    }
    return {
      updated: result.updated,
      ...(result.package !== undefined ? { package: result.package } : {}),
      ...(result.version !== undefined ? { version: result.version } : {}),
      ...(result.code !== undefined ? { code: result.code } : {}),
      message: result.message,
    };
  },
});

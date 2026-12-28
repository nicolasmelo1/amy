import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { InstallService } from "../services/install.js";

const input = z.object({
    package: z.string().optional().describe("one package to update, by the name the root's manifest carries"),
    check: z.boolean().default(false).describe("name every package that would move, and to what, without moving anything"),
    repair: z.boolean().default(false).describe("test the profiles and release an installation that may have moved")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const updateInstall = defineOperation({
  id: "install.update",
  domain: "install",
  summary: "Move this install forward: both roots, refusing to leave the machine half-updated",
  description: "Resolves both package roots again, installs what moved and rolls back a version that does not import or mount. Local-only: it writes the install. Runs before anything mounts.",
  input,
  output,
  errors: {},
  writes: ["install"],
  mount: false,
  localOnly: true,
  http: { method: "post", path: "/v1/install/update" },
  cli: { words: ["update"], positional: ["package"] },
  examples: [{ summary: "a call", input: {"check": true}, output: {"lines": ["0 package(s) in the plugins root"]} }],
  async handler(input, context) {
    return await new InstallService(context).run<z.output<typeof output>>("install.update", input as Record<string, unknown>);
  },
});

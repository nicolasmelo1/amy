import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { MachineService } from "../services/machine.js";

const input = z.object({
    config: z.string().optional().describe("assemble this config instead of config.yaml, as a change asked from the chat would be"),
    all: z.boolean().default(false).describe("assemble every profile in the config, before replacing the shared config.yaml")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const checkMount = defineOperation({
  id: "machine.mountCheck",
  domain: "machine",
  summary: "Internal: whether the selected profile assembles, for a daemon about to remount",
  description: "Assembles the selected profile, or every profile, to say whether the machine boots. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/machine/mount-check" },
  cli: { words: ["mount-check"], hidden: true },
  examples: [{ summary: "a call", input: {"all": false}, output: {"lines": ["ok"]} }],
  async handler(input, context) {
    return await new MachineService(context).run<z.output<typeof output>>("machine.mountCheck", input as Record<string, unknown>);
  },
});

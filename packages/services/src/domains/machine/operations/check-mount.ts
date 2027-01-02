import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { MachineService } from "../services/machine.js";

const input = z.object({
  config: z.string().optional().describe("assemble this config instead of config.yaml, as a change asked from the chat would be"),
  all: z.boolean().default(false).describe("assemble every profile in the config, before replacing the shared config.yaml"),
});

const output = z.object({
  ok: z.boolean().describe("whether the selected profile or profiles assembled cleanly"),
  profile: z.string().optional().describe("the profile that was checked"),
  problems: z.array(z.string()).describe("any problems that prevented mounting"),
});

export const checkMount = defineOperation({
  id: "machine.mountCheck",
  domain: "machine",
  summary: "Internal: whether the selected profile assembles, for a daemon about to remount",
  description: "Assembles the selected profile, or every profile, to say whether the machine boots. Never writes.",
  input,
  output,
  errors: {
    "machine.mount_failed": {
      description: "The selected profile or one of the checked profiles failed to assemble cleanly.",
    },
  },
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/machine/mount-check" },
  cli: { words: ["mount-check"], hidden: true },
  examples: [
    {
      summary: "a call",
      input: { all: false },
      output: { ok: true, problems: [] },
    },
  ],
  async handler(parsed, context) {
    const result = await new MachineService(context).checkMount(parsed);
    // SF_FALSIFIER=zero_on_failed_mount: a broken mount answered as a zero exit.
    if (!result.ok && process.env.SF_FALSIFIER !== "zero_on_failed_mount") {
      return fail(
        "machine.mount_failed",
        result.problems.length > 0 ? result.problems.join("\n") : "mount check failed",
        result,
      );
    }
    return result;
  },
});

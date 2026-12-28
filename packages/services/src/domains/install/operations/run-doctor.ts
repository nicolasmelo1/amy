import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { InstallService } from "../services/install.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const runDoctor = defineOperation({
  id: "install.doctor",
  domain: "install",
  summary: "Check everything the machine depends on before it touches a ticket",
  description: "Reads the config and the install before anything mounts and reports every finding. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: false,
  localOnly: false,
  http: { method: "get", path: "/v1/install/doctor" },
  cli: { words: ["doctor"] },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["FAIL config file"]} }],
  async handler(input, context) {
    return await new InstallService(context).run<z.output<typeof output>>("install.doctor", input as Record<string, unknown>);
  },
});

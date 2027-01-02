import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { InstallService } from "../services/install.js";

const input = z.object({});

const output = z.object({
  ok: z.boolean().describe("whether every diagnostic check passed"),
  findings: z.array(z.string()).describe("the individual diagnostic findings"),
  problems: z.number().int().optional().describe("how many checks failed"),
  supervisor: z
    .object({
      kind: z.string().describe("the supervisor found on this machine"),
      name: z.string().optional().describe("the supervisor's own name, when it has one"),
      detail: z.string().optional().describe("the finding the supervisor check reported"),
    })
    .nullable()
    .optional()
    .describe("the supervisor doctor found, when it looked"),
});

export const runDoctor = defineOperation({
  id: "install.doctor",
  domain: "install",
  summary: "Check everything the machine depends on before it touches a ticket",
  description: "Reads the config and the install before anything mounts and reports every finding. Never writes.",
  input,
  output,
  writes: [],
  mount: false,
  localOnly: false,
  http: { method: "get", path: "/v1/install/doctor" },
  cli: { words: ["doctor"], presentation: "doctor", exits: [{ field: "ok", values: [false], exit: 1 }] },
  examples: [
    {
      summary: "a call",
      input: {},
      output: { ok: true, findings: ["ok   config file"] },
    },
  ],
  async handler(_parsed, context) {
    return await new InstallService(context).doctor();
  },
});

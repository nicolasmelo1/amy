import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { MachineService } from "../services/machine.js";

const input = z.object({
    every: z.string().default("60").describe("how long to wait after finding nothing to do"),
    detached: z.boolean().default(false).describe("start it detached instead: nothing brings it back if it stops")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const startMachine = defineOperation({
  id: "machine.start",
  domain: "machine",
  summary: "Start the loop under the machine's supervisor, which keeps it running",
  description: "Releases the handbrake through the stop switch the host hands invoke and starts the loop. Local-only: it starts a process.",
  input,
  output,
  errors: {},
  writes: ["stop-switch", "daemon"],
  mount: true,
  localOnly: true,
  http: { method: "post", path: "/v1/machine/start" },
  cli: { words: ["start"], placeholders: { every: "seconds" } },
  examples: [{ summary: "a call", input: {"every": "60", "detached": false}, output: {"lines": ["released the handbrake"]} }],
  async handler(input, context) {
    return await new MachineService(context).run<z.output<typeof output>>("machine.start", input as Record<string, unknown>);
  },
});

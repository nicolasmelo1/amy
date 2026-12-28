import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { MachineService } from "../services/machine.js";

const input = z.object({
    all: z.boolean().default(false).describe("end every loop and run in flight, and start nothing until `amy start`")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const stopMachine = defineOperation({
  id: "machine.stop",
  domain: "machine",
  summary: "Stop the background loop; --all pulls the machine's handbrake",
  description: "Stops the background loop, or with --all pulls the handbrake through the stop switch the host hands invoke so nothing starts until `amy start`. Local-only: it ends a process.",
  input,
  output,
  errors: {},
  writes: ["stop-switch"],
  mount: true,
  localOnly: true,
  http: { method: "post", path: "/v1/machine/stop" },
  cli: { words: ["stop"] },
  examples: [{ summary: "a call", input: {"all": true}, output: {"lines": ["nothing was running", "Nothing starts until `amy start`."]} }],
  async handler(input, context) {
    return await new MachineService(context).run<z.output<typeof output>>("machine.stop", input as Record<string, unknown>);
  },
});

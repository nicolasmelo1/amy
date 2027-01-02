import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { MachineService } from "../services/machine.js";

const input = z.object({
  all: z.boolean().default(false).describe("end every loop and run in flight, and start nothing until `amy start`"),
});

const output = z.object({
  stopped: z.boolean().describe("whether a running background loop was stopped"),
  paused: z.boolean().describe("whether the handbrake is now pulled"),
  pid: z.number().int().optional().describe("the process id that was stopped, when known"),
  profile: z.string().optional().describe("the profile that was stopped"),
  message: z.string().describe("a human-readable summary of what happened"),
});

export const stopMachine = defineOperation({
  id: "machine.stop",
  domain: "machine",
  summary: "Stop the background loop; --all pulls the machine's handbrake",
  description: "Stops the background loop, or with --all pulls the handbrake through the stop switch the host hands invoke so nothing starts until `amy start`. Local-only: it ends a process.",
  input,
  output,
  errors: {
    "machine.stop_refused": {
      description: "The loop could not be stopped, and the reason says why.",
      exit: 1,
    },
  },
  writes: ["stop-switch"],
  mount: true,
  localOnly: true,
  http: { method: "post", path: "/v1/machine/stop" },
  cli: { words: ["stop"], presentation: "machine-stop" },
  examples: [
    {
      summary: "a call",
      input: { all: true },
      output: { stopped: false, paused: true, message: "Nothing starts until `amy start`." },
    },
  ],
  async handler(parsed, context) {
    return await new MachineService(context).stop(parsed);
  },
});

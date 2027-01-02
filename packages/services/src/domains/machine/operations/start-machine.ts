import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { MachineService } from "../services/machine.js";

const input = z.object({
  every: z.string().default("60").describe("how long to wait after finding nothing to do"),
  detached: z.boolean().default(false).describe("start it detached instead: nothing brings it back if it stops"),
});

const output = z.object({
  started: z.boolean().describe("whether the background loop was started"),
  resumed: z.boolean().describe("whether the handbrake was released through the stop switch"),
  pid: z.number().int().optional().describe("the process id of the running loop, when known"),
  profile: z.string().optional().describe("the profile that was started"),
  message: z.string().describe("a human-readable summary of what happened"),
  log: z.string().optional().describe("the file a detached loop writes its output to"),
});

export const startMachine = defineOperation({
  id: "machine.start",
  domain: "machine",
  summary: "Start the loop under the machine's supervisor, which keeps it running",
  description: "Releases the handbrake through the stop switch the host hands invoke and starts the loop. Local-only: it starts a process.",
  input,
  output,
  errors: {
    "machine.start_refused": {
      description: "The loop did not start, and the reason says which repair or setting it needs.",
      exit: 1,
    },
  },
  writes: ["stop-switch", "daemon"],
  mount: true,
  localOnly: true,
  http: { method: "post", path: "/v1/machine/start" },
  cli: { words: ["start"], placeholders: { every: "seconds" }, presentation: "machine-start" },
  examples: [
    {
      summary: "a call",
      input: { every: "60", detached: false },
      output: { started: true, resumed: true, message: "released the handbrake" },
    },
  ],
  async handler(parsed, context) {
    return await new MachineService(context).start(parsed);
  },
});

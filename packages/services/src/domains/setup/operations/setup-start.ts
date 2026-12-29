import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { SetupService } from "../services/setup.js";

const input = z.object({
  plugin: z.string().optional().describe("the one plugin `amy setup <plugin>` goes straight to configuring, as the host resolved it"),
  harness: z.string().optional().describe("the harness the --harness flag chose"),
  workflow: z.string().optional().describe("the workflow the --workflow flag chose, or none"),
  channels: z.array(z.string()).optional().describe("the channels the --channels flag chose, by name"),
  settings: z.record(z.string(), z.string()).optional().describe("the settings the --settings.<key> flags gave, inside the shared accepted set"),
});
const output = z.object({
  lines: z.array(z.string()).describe("the lines the command printed"),
});

export const setupStart = defineOperation({
  id: "setup.start",
  domain: "setup",
  summary: "Set the machine up: the harness, the workflow, the channels, one question at a time",
  description: "Starts the setup workflow with every answer given as a field; a field left out is asked. Reads the install before anything mounts.",
  input,
  output,
  errors: {},
  writes: [],
  mount: false,
  localOnly: true,
  http: { method: "post", path: "/v1/setup/start" },
  cli: { words: ["setup"], positional: ["plugin"], placeholders: { harness: "name", workflow: "name", channels: "a,b" } },
  examples: [{ summary: "a machine set up with the harness and workflow given", input: {"harness": "codex", "workflow": "errand"}, output: {"lines": []} }],
  async handler(input, context) {
    return await new SetupService(context).run<z.output<typeof output>>("setup.start", input as Record<string, unknown>);
  },
});

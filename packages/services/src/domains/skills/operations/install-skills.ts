import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { SkillsService } from "../services/skills.js";

const input = z.object({
  all: z.boolean().default(false).describe("every harness found, without asking"),
  harness: z.string().optional().describe("one harness by name, without asking"),
  dir: z.string().optional().describe("a directory, for a harness this does not know"),
  recorded: z.boolean().default(false).describe("rewrite into amy's own root and the harnesses `amy skills` wrote to before, and nothing else"),
});

const output = z.object({
  written: z.number().int().describe("the number of skill files written"),
  targets: z.array(z.string()).describe("the harness roots or directories written to"),
  message: z.string().describe("a human-readable summary of the installation"),
});

export const installSkills = defineOperation({
  id: "skills.install",
  domain: "skills",
  summary: "Install amy's skills into ~/.amy/skills and the harnesses on this machine",
  description: "Writes amy's own skills root and the harnesses it is asked for. With no harness flag it answers the declared question naming the harnesses instead of writing.",
  input,
  output,
  errors: {
    "skills.harness_question": {
      description: "skills was given no harness: the answer carries the harnesses it can write to",
      example: { summary: "asked with no flag", input: {} },
      asks: {
        field: "harness",
        every: { choice: "all", field: "all", value: true },
        withoutTerminal: "nothing to ask on, so: every harness found.",
      },
    },
    "skills.install_failed": {
      description: "The skills could not be written where they were asked for.",
      exit: 1,
    },
  },
  writes: ["skills"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/skills/install" },
  cli: { words: ["skills"], placeholders: { harness: "name", dir: "path" } },
  examples: [
    {
      summary: "a call",
      input: { all: true, recorded: false },
      output: { written: 2, targets: ["~/.amy/skills"], message: "wrote 2 file(s)" },
    },
  ],
  async handler(parsed, context) {
    return await new SkillsService(context).install(parsed);
  },
});

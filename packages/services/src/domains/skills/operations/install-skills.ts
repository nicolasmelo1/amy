import { defineOperation, fail } from "@amykit/core";
import { z } from "zod";
import { SkillsService } from "../services/skills.js";

const input = z.object({
    all: z.boolean().default(false).describe("every harness found, without asking"),
    harness: z.string().optional().describe("one harness by name, without asking"),
    dir: z.string().optional().describe("a directory, for a harness this does not know"),
    recorded: z.boolean().default(false).describe("rewrite into amy's own root and the harnesses `amy skills` wrote to before, and nothing else")
  });
const output = z.object({
    lines: z.array(z.string()).describe("the lines the command printed")
  });

export const installSkills = defineOperation({
  id: "skills.install",
  domain: "skills",
  summary: "Install amy's skills into ~/.amy/skills and the harnesses on this machine",
  description: "Writes amy's own skills root and the harnesses it is asked for. With no harness flag it answers the declared question naming the harnesses instead of writing.",
  input,
  output,
  errors: {
    "skills.harness_question": { description: "skills was given no harness: the answer carries the harnesses it can write to", example: {"summary": "asked with no flag", "input": {}} }
  },
  writes: ["skills"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/skills/install" },
  cli: { words: ["skills"], placeholders: { harness: "name", dir: "path" } },
  examples: [{ summary: "a call", input: {"all": false, "recorded": false}, output: {"lines": ["2 file(s): amy's own root, and every harness recorded before"]} }],
  async handler(input, context) {
    if (!input.all && input.harness === undefined && input.dir === undefined && !input.recorded) {
      return fail("skills.harness_question", "amy skills needs a harness: pass --all, --harness <name>, --dir <path> or --recorded", {
        question: "Which harnesses should amy's skills be written to?",
        choices: ["all"],
      });
    }
    return await new SkillsService(context).run<z.output<typeof output>>("skills.install", input as Record<string, unknown>);
  },
});

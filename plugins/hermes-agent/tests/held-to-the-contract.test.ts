import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ScriptedRunner, assertValidHermesInvocation } from "@amykit/test-fixtures";
import { HermesHarness } from "../src/HermesHarness.js";
import { amySkillRoot, checkProfile, prepareProfile } from "../src/profile.js";

describe("hermes, held to the CLI it was vendored from", () => {
  describe("hermes_held_to_contract", () => {
    it("refuses an invocation the CLI does not take", () => {
      expect(assertValidHermesInvocation).toBeTypeOf("function");
      expect(() => assertValidHermesInvocation(["-z", "go", "--preload-skill", "amy-groom"])).toThrow();
    });

    it("is invoked only as the CLI takes it, by a skill turn, setup and the doctor", async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-hermes-contract-"));
      const previousHome = process.env.HERMES_HOME;
      process.env.HERMES_HOME = path.join(root, "hermes-home");
      try {
        const skill = path.join(root, "amy-groom");
        fs.mkdirSync(skill);
        fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: amy-groom\ndescription: groom a ticket\n---\n");
        const runner = new ScriptedRunner([
          {
            match: (command, args) => command === "hermes" && args.includes("get") && args.includes("skills.external_dirs"),
            result: { exitCode: 0, stdout: `  - ${root}\n` },
          },
          { match: () => true, result: { exitCode: 0, stdout: "" } },
        ]);
        const missingProfileRunner = new ScriptedRunner([
          { match: (command, args) => command === "hermes" && args[0] === "profile" && args[1] === "show", result: { exitCode: 1, stdout: "" } },
          { match: () => true, result: { exitCode: 0, stdout: "" } },
        ]);

        const reply = await new HermesHarness(runner, { profile: "amy", model: "gpt-5" }, root).ask("groom it", root, {
          skill: { name: "amy-groom", path: skill },
        });
        await prepareProfile(runner, "amy", amySkillRoot(root));
        await prepareProfile(missingProfileRunner, "amy", amySkillRoot(root));
        await checkProfile(runner, "amy", amySkillRoot(root));

        const invocations = [
          ...runner.callsTo("hermes").map((call) => call.args),
          ...missingProfileRunner.callsTo("hermes").map((call) => call.args),
        ];
        expect(reply.run.outcome).toBe("completed");
        expect(invocations.some((args) => args.includes("-z") && args.includes("amy-groom"))).toBe(true);
        for (const args of invocations) assertValidHermesInvocation(args);
      } finally {
        if (previousHome === undefined) delete process.env.HERMES_HOME;
        else process.env.HERMES_HOME = previousHome;
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  });
});

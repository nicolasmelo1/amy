import { describe, it } from "vitest";
import { AntigravityHarness } from "../src/AntigravityHarness.js";
import type { CommandRunner } from "@amykit/core";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const OK_STREAM = JSON.stringify({
  event: "result",
  result: {
    status: "SUCCESS",
    response: "done\n",
    duration_seconds: 0.5,
    num_turns: 1,
    usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 0, total_tokens: 110 },
  },
});

describe("AntigravityHarness skill turns and isolation", () => {
  it("disables slash commands when no skill is lent", async () => {
    const calls: (readonly string[])[] = [];
    const runner: CommandRunner = {
      async run(_cmd, args) {
        calls.push(args);
        return { ok: true, exitCode: 0, stdout: OK_STREAM, stderr: "" };
      },
    };
    const harness = new AntigravityHarness(runner);

    await harness.ask("do work", "/tmp/work");

    assert.equal(calls.length, 1);
    assert.ok(calls[0]?.includes("--disable-slash-commands"));
  });

  it("refuses a missing SKILL.md before invoking agy", async () => {
    let called = false;
    const runner: CommandRunner = {
      async run() {
        called = true;
        return { ok: true, exitCode: 0, stdout: OK_STREAM, stderr: "" };
      },
    };
    const harness = new AntigravityHarness(runner);

    const reply = await harness.ask("/amy-groom", "/tmp/work", {
      skill: { name: "amy-groom", path: "/nonexistent/skill/dir" },
    });

    assert.equal(called, false);
    assert.equal(reply.run.outcome, "failed");
    assert.match(reply.text, /SKILL\.md/);
  });

  it("exposes a valid skill directory via --add-dir without disabling slash commands", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-agy-skill-"));
    try {
      const skillDir = path.join(root, "amy-groom");
      fs.mkdirSync(skillDir);
      fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: amy-groom\n---\n");

      const calls: (readonly string[])[] = [];
      const runner: CommandRunner = {
        async run(_cmd, args) {
          calls.push(args);
          return { ok: true, exitCode: 0, stdout: OK_STREAM, stderr: "" };
        },
      };
      const harness = new AntigravityHarness(runner);

      const reply = await harness.ask("/amy-groom", root, {
        skill: { name: "amy-groom", path: skillDir },
      });

      assert.equal(reply.run.outcome, "completed");
      assert.equal(calls.length, 1);
      const args = calls[0] ?? [];
      assert.ok(!args.includes("--disable-slash-commands"));
      const idx = args.indexOf("--add-dir");
      assert.ok(idx !== -1);
      assert.equal(args[idx + 1], skillDir);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

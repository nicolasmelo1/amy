import { describe, it } from "vitest";
import { AntigravityHarness } from "../src/AntigravityHarness.js";
import type { CommandRunner } from "@amykit/core";
import assert from "node:assert/strict";

const ALLOWED_FLAGS = new Set([
  "-p",
  "--output-format",
  "--mode",
  "--dangerously-skip-permissions",
  "--model",
  "--effort",
  "--sandbox",
  "--print-timeout",
  "--add-dir",
  "--disable-slash-commands",
  "--settings",
]);

describe("AntigravityHarness held to the agy CLI contract", () => {
  it("emits only documented agy flags", async () => {
    const calls: (readonly string[])[] = [];
    const runner: CommandRunner = {
      async run(_cmd, args) {
        calls.push(args);
        return {
          ok: true,
          exitCode: 0,
          stdout: JSON.stringify({
            event: "result",
            result: { status: "SUCCESS", response: "ok", duration_seconds: 0.1 },
          }),
          stderr: "",
        };
      },
    };
    const harness = new AntigravityHarness(runner, {
      model: "gemini-4-neon",
      effort: "low",
      sandbox: true,
      timeoutMs: 60_000,
    });

    await harness.ask("hello", "/tmp/work", { readOnly: true });
    await harness.ask("hello", "/tmp/work", { readOnly: false });

    assert.equal(calls.length, 2);
    for (const args of calls) {
      for (const token of args) {
        if (token.startsWith("-")) {
          assert.ok(ALLOWED_FLAGS.has(token), `unexpected flag: ${token}`);
        }
      }
    }
  });
});

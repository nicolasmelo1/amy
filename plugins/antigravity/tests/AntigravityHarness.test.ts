import type { AskContext, CommandResult, CommandRunner } from "@amykit/core";
import { describe, it } from "vitest";
import { AntigravityHarness } from "../src/AntigravityHarness.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const SUCCESS_STREAM = fs.readFileSync(
  path.join(import.meta.dirname, "fixtures", "stream-success.jsonl"),
  "utf8",
);
const ERROR_STREAM = fs.readFileSync(
  path.join(import.meta.dirname, "fixtures", "stream-error.jsonl"),
  "utf8",
);

function recordingRunner(result: Partial<CommandResult>) {
  const calls: { command: string; args: readonly string[]; cwd?: string }[] = [];
  const runner: CommandRunner = {
    async run(command, args, opts) {
      calls.push({ command, args, cwd: opts?.cwd });
      return {
        ok: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        ...result,
      };
    },
  };
  return { runner, calls };
}

describe("AntigravityHarness", () => {
  it("parses stream-json response, usage tokens, and duration", async () => {
    const { runner, calls } = recordingRunner({ stdout: SUCCESS_STREAM });
    const harness = new AntigravityHarness(runner, {
      model: "gemini-4-neon",
      effort: "low",
    });

    const reply = await harness.ask("Reply with ok", "/tmp/work", { readOnly: true });

    assert.equal(reply.run.outcome, "completed");
    assert.equal(reply.text, "ok");
    assert.equal(reply.run.durationMs, 2170);
    assert.deepEqual(reply.run.tokens, {
      input: 9960,
      output: 34,
      cacheRead: 500,
      cacheWrite: 0,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, "agy");
    assert.ok(calls[0]?.args.includes("--mode"));
    assert.ok(calls[0]?.args.includes("plan"));
    assert.ok(calls[0]?.args.includes("--model"));
    assert.ok(calls[0]?.args.includes("gemini-4-neon"));
    assert.ok(calls[0]?.args.includes("--effort"));
    assert.ok(calls[0]?.args.includes("low"));
  });

  it("uses auto + dangerously-skip-permissions when not readOnly", async () => {
    const { runner, calls } = recordingRunner({ stdout: SUCCESS_STREAM });
    const harness = new AntigravityHarness(runner, { sandbox: true });

    const reply = await harness.ask("Edit file", "/tmp/work");

    assert.equal(reply.run.outcome, "completed");
    assert.ok(calls[0]?.args.includes("--dangerously-skip-permissions"));
    assert.ok(calls[0]?.args.includes("--mode"));
    assert.ok(calls[0]?.args.includes("auto"));
    assert.ok(calls[0]?.args.includes("--sandbox"));
  });

  it("returns failed outcome on ERROR result event", async () => {
    const { runner } = recordingRunner({
      ok: false,
      exitCode: 1,
      stdout: ERROR_STREAM,
    });
    const harness = new AntigravityHarness(runner, { model: "bad" });

    const reply = await harness.ask("Hi", "/tmp/work");

    assert.equal(reply.run.outcome, "failed");
    assert.match(reply.text, /invalid model selection/);
  });

  it("refuses a run handed tools before agy starts, spending nothing — antigravity_refuses_tools", async () => {
    /** A context that also names the tools a run may use, until the port carries them. */
    type ToolsContext = AskContext & { readonly tools?: readonly string[] };
    const { runner, calls } = recordingRunner({ stdout: SUCCESS_STREAM });
    const harness = new AntigravityHarness(runner, { model: "gemini-4-neon" });
    const context: ToolsContext = { tools: ["Bash(git log:*)"] };

    const reply = await harness.ask("run one command and nothing else", "/tmp/work", context);

    assert.equal(calls.length, 0);
    assert.equal(reply.run.outcome, "failed");
    assert.equal(reply.run.durationMs, 0);
    assert.match(reply.run.output, /cannot hold a run to a tool list/);
  });
});

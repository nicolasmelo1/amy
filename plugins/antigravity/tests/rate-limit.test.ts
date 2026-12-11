import { describe, it } from "vitest";
import { AntigravityHarness } from "../src/AntigravityHarness.js";
import type { CommandRunner } from "@amykit/core";
import assert from "node:assert/strict";

describe("AntigravityHarness rate limits", () => {
  it("classifies quota / rate-limit errors as rate-limited", async () => {
    const stream = JSON.stringify({
      event: "result",
      result: {
        conversation_id: "",
        status: "ERROR",
        response: "",
        error: "RESOURCE_EXHAUSTED: rate limit exceeded for 5-hour quota",
        duration_seconds: 0.2,
        num_turns: 0,
        usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
        finished_reason: "error",
      },
    });
    const runner: CommandRunner = {
      async run() {
        return { ok: false, exitCode: 1, stdout: stream, stderr: "" };
      },
    };
    const harness = new AntigravityHarness(runner);

    const reply = await harness.ask("hello", "/tmp/work");

    assert.equal(reply.run.outcome, "rate-limited");
    assert.match(reply.text, /rate limit/i);
  });
});

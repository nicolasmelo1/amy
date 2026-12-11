import type { CommandResult, CommandRunner } from "@amykit/core";
import { describe, it } from "vitest";
import { AntigravityUsageReader } from "../src/usage.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FIXTURE = fs.readFileSync(
  path.join(import.meta.dirname, "fixtures", "usage.json"),
  "utf8",
);

function fakeRunner(result: Partial<CommandResult>): CommandRunner {
  return {
    async run() {
      return {
        ok: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        ...result,
      };
    },
  };
}

describe("AntigravityUsageReader", () => {
  it("normalizes 5h and weekly windows from agy usage --json", async () => {
    const reader = new AntigravityUsageReader(fakeRunner({ stdout: FIXTURE }));
    const result = await reader.read();

    assert.ok("windows" in result);
    assert.equal(result.windows.length, 2);

    const fiveHour = result.windows.find((w) => w.label === "five-hour");
    const weekly = result.windows.find((w) => w.label === "weekly");
    assert.ok(fiveHour);
    assert.ok(weekly);

    assert.ok(Math.abs(fiveHour.usedPercent - 3.57) < 0.1);
    assert.equal(fiveHour.resetsAt, "2026-12-11T02:06:35.000Z");
    assert.equal(fiveHour.startsAt, "2026-12-10T21:06:35.000Z");

    assert.ok(Math.abs(weekly.usedPercent - 3.14) < 0.1);
    assert.equal(weekly.resetsAt, "2026-12-17T21:06:35.000Z");
    assert.equal(weekly.startsAt, "2026-12-10T21:06:35.000Z");
  });

  it("supports selecting a specific quotaGroup", async () => {
    const reader = new AntigravityUsageReader(fakeRunner({ stdout: FIXTURE }), {
      quotaGroup: "Claude and GPT models",
    });
    const result = await reader.read();

    assert.ok("windows" in result);
    const fiveHour = result.windows.find((w) => w.label === "five-hour");
    const weekly = result.windows.find((w) => w.label === "weekly");
    assert.equal(fiveHour?.usedPercent, 50);
    assert.equal(weekly?.usedPercent, 0);
  });

  it("returns unavailable when agy fails or returns invalid output", async () => {
    const failed = await new AntigravityUsageReader(
      fakeRunner({ ok: false, exitCode: 1, stderr: "not logged in" }),
    ).read();
    assert.deepEqual(failed, { unavailable: "not logged in" });

    const invalid = await new AntigravityUsageReader(
      fakeRunner({ stdout: "not json" }),
    ).read();
    assert.ok("unavailable" in invalid);

    const empty = await new AntigravityUsageReader(
      fakeRunner({ stdout: JSON.stringify({ command: { data: { groups: [] } } }) }),
    ).read();
    assert.deepEqual(empty, { unavailable: "Antigravity returned no account rate limits" });
  });
});

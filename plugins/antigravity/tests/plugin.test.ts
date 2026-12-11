import { type CommandResult, type HostServices, mount } from "@amykit/core";
import { describe, it } from "vitest";
import { USAGE_COLLECTION } from "@amykit/agent-kit";
import assert from "node:assert/strict";
import { plugin } from "../src/plugin.js";

function hostWith(versionResult: Partial<CommandResult>): HostServices {
  return {
    runner: {
      async run(command, args) {
        if (command === "agy" && args[0] === "--version") {
          return {
            ok: true,
            exitCode: 0,
            stdout: "1.5.28\n",
            stderr: "",
            ...versionResult,
          };
        }
        return { ok: true, exitCode: 0, stdout: "", stderr: "" };
      },
    },
    now: () => new Date(),
    paths: { state: "/tmp/amy-state" },
  };
}

describe("@amykit/plugin-antigravity", () => {
  it("contributes a single antigravity harness and usage reader by default", async () => {
    const mounted = await mount([plugin], {}, hostWith({}));
    assert.equal(mounted.ok, true);
    if (!mounted.ok) return;

    const harnesses = [...(mounted.mounted.contributions.get("harness")?.keys() ?? [])];
    const usage = [...(mounted.mounted.contributions.get(USAGE_COLLECTION)?.keys() ?? [])];
    assert.deepEqual(harnesses, ["antigravity"]);
    assert.deepEqual(usage, ["Antigravity"]);
  });

  it("contributes one tier per model when models[] is configured", async () => {
    const mounted = await mount(
      [plugin],
      { "@amykit/plugin-antigravity": { models: ["gemini-4-neon", "gemini-4-carbon"] } },
      hostWith({}),
    );
    assert.equal(mounted.ok, true);
    if (!mounted.ok) return;

    const harnesses = [...(mounted.mounted.contributions.get("harness")?.keys() ?? [])];
    assert.deepEqual(harnesses, ["antigravity:gemini-4-neon", "antigravity:gemini-4-carbon"]);
  });

  it("refuses to mount when agy --version fails", async () => {
    const mounted = await mount(
      [plugin],
      {},
      hostWith({ ok: false, exitCode: 127, stdout: "", stderr: "agy: command not found" }),
    );
    assert.equal(mounted.ok, false);
  });

  it("skips agy --version check when mounted readOnly", async () => {
    const mounted = await mount(
      [plugin],
      {},
      {
        ...hostWith({ ok: false, exitCode: 127, stdout: "", stderr: "missing" }),
        readOnly: true,
      },
    );
    assert.equal(mounted.ok, true);
  });
});

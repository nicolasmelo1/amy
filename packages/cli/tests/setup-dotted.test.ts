import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const repository = path.resolve(import.meta.dirname, "../../..");
const cli = path.join(repository, "packages/cli/dist/index.js");
const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function home(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amy-setup-dotted-"));
  made.push(dir);
  return dir;
}

function setup(amyHome: string, flags: readonly string[]) {
  const res = spawnSync(
    process.execPath,
    [cli, "setup", "--harness", "claude", "--workflow", "none", "--channels", "", ...flags],
    {
      encoding: "utf-8",
      timeout: 60_000,
      input: "",
      env: { ...process.env, AMY_HOME: amyHome, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" } as Record<string, string>,
    },
  );
  const record = path.join(amyHome, "setup", "records", "setup.json");
  const input = fs.existsSync(record)
    ? ((JSON.parse(fs.readFileSync(record, "utf-8")) as { input?: { settings?: Record<string, unknown> } }).input ?? {})
    : {};
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "", settings: input.settings };
}

describe("setup keeps the dotted setting flags a person already types", () => {
  it("persists --slack.token abc and --slack.token=abc, and the generic --settings.<key> spelling beside them", () => {
    const separate = setup(home(), ["--slack.token", "abc"]);
    expect(separate.status).toBe(0);
    expect(separate.settings).toEqual({ "@amykit/plugin-slack": { token: "abc" } });

    const equals = setup(home(), ["--slack.token=abc"]);
    expect(equals.status).toBe(0);
    expect(equals.settings).toEqual({ "@amykit/plugin-slack": { token: "abc" } });

    const generic = setup(home(), ["--settings.slack.token", "abc"]);
    expect(generic.status).toBe(0);
    expect(generic.settings).toEqual({ "@amykit/plugin-slack": { token: "abc" } });
  }, 30_000);

  it("normalizes several plugins' settings from their old spelling and the generic one in one walk", () => {
    const result = setup(home(), ["--slack.token", "abc", "--slack.team", "T-1", "--settings.relay.policy", "ask"]);
    expect(result.status).toBe(0);
    expect(result.settings).toEqual({
      "@amykit/plugin-slack": { token: "abc", team: "T-1" },
      relay: { policy: "ask" },
    });
  }, 30_000);
});

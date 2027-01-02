import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * `amy stop --all` holds the machine and `amy start` releases it, and both say
 * so in the contract rather than in the command line (S5, S11).
 */
vi.setConfig({ testTimeout: 30_000 });

const repository = path.resolve(import.meta.dirname, "../../..");
const cli = path.join(repository, "packages/cli/dist/index.js");
const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A home of its own, so nothing a test runs can see another test's machine. */
function home(config?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amy-holds-no-rule-"));
  made.push(dir);
  if (config !== undefined) fs.writeFileSync(path.join(dir, "config.yaml"), config, "utf8");
  return dir;
}

/** The command line as a person types it, inside the home it is given. */
function amy(args: readonly string[], at: string): { status: number; said: string } {
  const run = spawnSync(process.execPath, [cli, ...args], {
    env: { ...process.env, AMY_HOME: at, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
    encoding: "utf8",
    timeout: 25_000,
  });
  return { status: run.status ?? -1, said: `${run.stdout ?? ""}${run.stderr ?? ""}` };
}

const document = path.join(repository, "packages/services/openapi.json");

/** Every operation the services document lists, with the words its cli binding spells. */
function operations(): { words: string; json: Record<string, unknown> }[] {
  const text = fs.existsSync(document) ? fs.readFileSync(document, "utf8") : "";
  expect(text).not.toBe("");
  const parsed = JSON.parse(text) as { paths?: Record<string, Record<string, Record<string, unknown>>> };
  return Object.values(parsed.paths ?? {}).flatMap((methods) =>
    Object.values(methods).map((one) => ({
      words: ((one["x-amy-cli"] as { words?: string[] } | undefined)?.words ?? []).join(" "),
      json: one,
    })),
  );
}

function operation(words: string): Record<string, unknown> | undefined {
  return operations().find((one) => one.words === words)?.json;
}

describe("the handbrake", () => {
  it("stop all holds until start", () => {
    const at = home();
    const held = amy(["stop", "--all"], at);
    expect(held.status).toBe(0);
    expect(held.said.toLowerCase()).toContain("nothing was running");
    expect(held.said).toContain("Nothing starts until `amy start`.");
    // The hold is a file in the home it was given, and it survives a second look.
    expect(fs.existsSync(path.join(at, "PAUSED"))).toBe(true);
    expect(amy(["stop", "--all"], at).status).toBe(0);
    expect(fs.existsSync(path.join(at, "PAUSED"))).toBe(true);

    // Both halves are operations, and both are local-only: they write the
    // install or start a process, so neither is routed over TCP (S11).
    for (const words of ["start", "stop"]) {
      const drawn = operation(words);
      expect({ words, drawn: drawn !== undefined }).toEqual({ words, drawn: true });
      expect({ words, localOnly: drawn?.["x-amy-local-only"] }).toEqual({ words, localOnly: true });
    }
    // The flags a person types today.
    expect(amy(["start", "--help"], at).said).toContain("--detached");
    expect(amy(["stop", "--help"], at).said).toContain("--all");
  });
});

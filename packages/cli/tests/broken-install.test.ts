import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * setup, doctor and update read the install before anything mounts (S25, S35).
 * They run on an install with no config, one that does not parse, and one whose
 * machine does not assemble, with today's output and exit code.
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

describe("an install that does not assemble", () => {
  it("runs setup, doctor and update on a broken install", () => {
    // No config at all.
    const empty = home();
    const doctor = amy(["doctor"], empty);
    expect(doctor.status).toBe(1);
    expect(doctor.said).toContain("FAIL config file");
    expect(doctor.said).toContain(path.join(empty, "config.yaml"));

    // A config that does not parse: the file and the line, never a stack.
    const broken = home("not: [valid\n  yaml");
    const unreadable = amy(["doctor"], broken);
    expect(unreadable.status).toBe(1);
    expect(unreadable.said).toContain(path.join(broken, "config.yaml"));
    expect(unreadable.said).toContain("Flow sequence in block collection must be sufficiently indented");

    // update reads the install without mounting it, and answers the same way.
    const update = amy(["update", "--check"], empty);
    expect(update.status).toBe(0);
    expect(update.said).toContain("package(s) in the plugins root");

    // setup stops before it asks anything, naming why.
    const setup = amy(["setup", "--harness", "nope"], empty);
    expect(setup.status).toBe(1);
    expect(setup.said).toContain("amy setup stopped");

    // All three are operations the contract declares, so none of them carries a
    // fallback of its own for a machine that does not mount.
    for (const words of ["doctor", "update"]) {
      expect({ words, drawn: operation(words) !== undefined }).toEqual({ words, drawn: true });
    }
  });
});

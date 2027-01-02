import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The move changes nothing a person types (S9). Each proof carries both
 * halves: the command still reads as it does today, and the command is now
 * drawn from the contract rather than written in packages/cli.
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

function binding(words: string): Record<string, unknown> | undefined {
  return operation(words)?.["x-amy-cli"] as Record<string, unknown> | undefined;
}

/** What each built-in offers today, read off the executable before the move. */
const TYPED: readonly (readonly [string, readonly string[]])[] = [
  ["setup", ["--harness <name>", "--workflow <name>", "--channels <a,b>"]],
  ["update", ["--check", "--repair"]],
  ["start", ["--every <seconds>", "--detached"]],
  ["stop", ["--all"]],
  ["run", ["--max <n>"]],
  ["status", ["--json", "--all"]],
  ["add", ["--fork", "--package", "--to <dir>"]],
  ["skills", ["--all", "--harness <name>", "--dir <path>", "--recorded"]],
  ["contract", ["--check"]],
];

describe("the command line the move leaves behind", () => {
  it("keeps every built-in's flags, positionals and defaults", () => {
    const at = home();
    for (const [words, flags] of TYPED) {
      if (words !== "setup") expect({ words, drawn: operation(words) !== undefined }).toEqual({ words, drawn: true });
      const help = amy([...words.split(" "), "--help"], at).said;
      for (const flag of flags) expect({ words, flag, listed: help.includes(flag) }).toEqual({ words, flag, listed: true });
    }

    // Positionals a person types today.
    expect(amy(["setup", "--help"], at).said).toContain("[plugin]");
    expect(amy(["update", "--help"], at).said).toContain("[package]");
    expect(amy(["add", "--help"], at).said).toContain("<spec>");

    // The defaults: `amy brief` answers `show`, `amy workflow` answers `list`.
    expect(binding("brief show")?.default).toBe(true);
    expect(binding("workflow list")?.default).toBe(true);

    // Hidden ones: reachable by name, absent from the list.
    const listed = amy(["--help"], at).said.split("\n").map((line) => line.trimStart());
    for (const hidden of ["mount-check", "discover"]) {
      expect({ hidden, drawn: operation(hidden) !== undefined }).toEqual({ hidden, drawn: true });
      expect(binding(hidden)?.hidden).toBe(true);
      expect({ hidden, listed: listed.some((line) => line.startsWith(hidden)) }).toEqual({ hidden, listed: false });
    }
  });

  it("keeps every built-in's files, processes and exit codes", () => {
    // An install with no config: each built-in answers what it answers today.
    const CODES: readonly (readonly [string, number])[] = [
      ["status", 1],
      ["budget", 1],
      ["plugin list", 1],
      ["config explain", 1],
      ["look nope", 1],
      ["tick", 1],
      ["run --max 0", 1],
      ["mount-check", 1],
      ["discover", 1],
      ["doctor", 1],
      ["queue", 1],
      ["workflow list", 0],
      ["contract", 0],
    ];
    for (const [args, code] of CODES) {
      expect({ args, code: amy(args.split(" "), home()).status }).toEqual({ args, code });
    }

    // The files and the process it leaves: `stop --all` holds the machine.
    const held = home();
    const stopped = amy(["stop", "--all"], held);
    expect(stopped.status).toBe(0);
    expect(fs.existsSync(path.join(held, "PAUSED"))).toBe(true);
    expect(stopped.said).toContain("Nothing starts until `amy start`.");
    // The log a run writes, under the home it was given and nowhere else.
    expect(fs.existsSync(path.join(held, "log"))).toBe(true);
    // `contract` writes the document it builds.
    expect(() => JSON.parse(amy(["contract"], home()).said)).not.toThrow();

    // Every answer above comes from an operation the contract draws, which is
    // what the move changed: the files and codes are the same because the
    // command is the same, not because it was still written by hand.
    for (const words of ["status", "budget", "contract", "queue list", "workflow list", "doctor"]) {
      expect({ words, drawn: operation(words) !== undefined }).toEqual({ words, drawn: true });
    }
  });

  it("keeps every refusal's message and exit code", () => {
    const REFUSALS: readonly (readonly [string, number, string])[] = [
      ["--workflow nope status", 1, "there is no `nope` workflow"],
      ["add", 1, "missing required argument 'spec'"],
      ["run --max abc", 1, "no workflow is configured, so there is nothing to drive"],
      ["queue prune --profile nope", 1, "unknown option '--profile'"],
    ];
    for (const [args, code, said] of REFUSALS) {
      const refused = amy(args.split(" "), home());
      expect({ args, code: refused.status }).toEqual({ args, code });
      expect({ args, said: refused.said.includes(said) }).toEqual({ args, said: true });
    }
    // Every word a refusal came from is drawn from the contract.
    for (const words of ["status", "add", "run", "queue prune"]) {
      expect({ words, drawn: operation(words) !== undefined }).toEqual({ words, drawn: true });
    }
  });

  it("ticket-to-qa and errand keep their commands", () => {
    // The words both lifecycle gates script, and the plugin commands they lean on.
    const at = home();
    for (const words of ["discover", "tick"]) {
      expect({ words, drawn: operation(words) !== undefined }).toEqual({ words, drawn: true });
      expect({ words, status: amy([words, "--help"], at).status }).toEqual({ words, status: 0 });
    }
    const listed = amy(["--help"], at).said;
    for (const mounted of ["roster", "worktrees", "models"]) expect(listed).toContain(mounted);
  });

  it("draws a workflow start from its input and its word", async () => {
    const loaded = (await import("@amykit/workflow-setup").catch(() => undefined)) as
      | { plugin?: { operations?: readonly Record<string, unknown>[] } }
      | undefined;
    expect(loaded?.plugin !== undefined).toBe(true);
    const start = (loaded?.plugin?.operations ?? []).find(
      (one) => ((one["cli"] as { words?: string[] } | undefined)?.words ?? []).join(" ") === "setup",
    );
    expect(start !== undefined).toBe(true);

    // Its word is setup, and its schema's flags are the ones a person answers with.
    const help = amy(["setup", "--help"], home()).said;
    for (const flag of ["--harness", "--workflow", "--channels"]) expect({ flag, listed: help.includes(flag) }).toEqual({ flag, listed: true });
  });

  it("makes --json the envelope and --compose the check", () => {
    const at = home();
    const help = amy(["workflow", "check", "--help"], at).said;
    expect({ flag: "--compose", listed: help.includes("--compose") }).toEqual({ flag: "--compose", listed: true });
    expect({ flag: "--json", listed: help.includes("--json") }).toEqual({ flag: "--json", listed: true });
    const answered = amy(["workflow", "check", "--json"], at);
    const envelope = ((): unknown => {
      try {
        return JSON.parse(answered.said);
      } catch {
        return null;
      }
    })();
    expect(typeof envelope).toBe("object");
    expect(envelope).not.toBeNull();
  });

  it("nests a workflow's words under a group that exists", () => {
    const at = home();
    // `workflow` is the host's group; the generated subcommands sit beside `export`.
    const help = amy(["workflow", "--help"], at).said;
    for (const words of ["workflow new", "workflow add", "workflow check", "workflow patch", "workflow list"]) {
      expect({ words, drawn: operation(words) !== undefined }).toEqual({ words, drawn: true });
      expect({ words, listed: help.includes(words.split(" ")[1]!) }).toEqual({ words, listed: true });
    }
  });
});

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { operationContext } from "@amykit/core";
import { afterEach, describe, expect, it } from "vitest";
import { services } from "../../services/src/index.js";
import { answer, type QuestionTerminal, type Speaker } from "../src/operations/answer.js";

const repository = path.resolve(import.meta.dirname, "../../..");
const cli = path.join(repository, "packages/cli/dist/index.js");
const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function machine(): { home: string; env: Record<string, string> } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skills-cli-"));
  made.push(base);
  const home = path.join(base, "home");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const amyHome = path.join(base, "amy");
  fs.mkdirSync(amyHome, { recursive: true });
  return { home, env: { ...process.env, HOME: home, AMY_HOME: amyHome, AMY_SUPERVISOR: "none" } as Record<string, string> };
}

function runCli(env: Record<string, string>, args: readonly string[]) {
  const res = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf-8", timeout: 60_000, input: "" });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function speakers(): Speaker & { said: string[]; errors: string[] } {
  const said: string[] = [];
  const errors: string[] = [];
  return { said, errors, line: (text = "") => said.push(text), error: (text) => errors.push(text) };
}

describe("the skills command keeps its terminal question and its refusals", () => {
  it("answers a harness the machine does not have as a declared refusal, not an internal error", () => {
    const { env } = machine();
    const human = runCli(env, ["skills", "--harness", "nonexistent"]);
    expect(human.status).toBe(1);
    expect(human.stderr).toContain("no such harness here. Found: claude");
    expect(human.stderr).not.toContain("amy.internal");
    const json = runCli(env, ["skills", "--harness", "nonexistent", "--json"]);
    expect(json.status).toBe(1);
    expect(json.stdout).toBe("");
    expect(parsedJson(json.stderr)).toMatchObject({
      code: "skills.install_failed",
      message: expect.stringContaining("no such harness here. Found: claude"),
    });
  }, 30_000);

  it("keeps the non-interactive behaviour: every harness found is written, with no prompt", () => {
    const { home, env } = machine();
    const res = runCli(env, ["skills"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("nothing to ask on, so: every harness found.");
    expect(fs.existsSync(path.join(home, ".claude", "skills", "amy", "SKILL.md"))).toBe(true);
  }, 30_000);

  it("asks a terminal, writes the chosen harness and keeps --all, --dir and --recorded effects", () => {
    const { home, env } = machine();
    fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
    const chosen = runCli(env, ["skills", "--harness", "codex", "--json"]);
    expect({ status: chosen.status, stderr: chosen.stderr }).toEqual({ status: 0, stderr: "" });
    expect(JSON.parse(chosen.stdout)).toMatchObject({ targets: expect.arrayContaining(["codex"]) });
    expect(fs.existsSync(path.join(home, ".codex", "skills", "amy", "SKILL.md"))).toBe(true);
    expect(fs.existsSync(path.join(home, ".claude", "skills", "amy", "SKILL.md"))).toBe(false);

    const all = runCli(env, ["skills", "--all", "--json"]);
    expect(all.status).toBe(0);
    expect(fs.existsSync(path.join(home, ".claude", "skills", "amy", "SKILL.md"))).toBe(true);

    const recorded = runCli(env, ["skills", "--recorded"]);
    expect(recorded.status).toBe(0);
    expect(fs.existsSync(path.join(env.AMY_HOME!, "skills", "amy", "SKILL.md"))).toBe(true);
  }, 30_000);

  it("a terminal asks and the door re-invokes with the answer from the contract", async () => {
    const op = services.operations.get("skills.install")!;
    const asked: { question: string; choices: readonly string[] }[] = [];
    const installed: unknown[] = [];
    const context = operationContext(op, {}, undefined, {
      host: {
        skills: {
          detectHarnesses: async () => ["claude", "codex"],
          install: async (input: unknown) => {
            installed.push(input);
            return { written: 3, targets: ["/own", "codex"], message: "installed 3 skill file(s) into /own, codex" };
          },
        },
      },
    });
    const terminal: QuestionTerminal = {
      interactive: true,
      choose(spec) {
        asked.push({ question: spec.question, choices: spec.choices });
        return ["codex"];
      },
      say() {},
    };
    const out = speakers();
    const code = await answer(op, {}, context, { json: false, color: false }, out, terminal);
    expect({ code, asked: asked.length }).toEqual({ code: 0, asked: 1 });
    expect(asked[0]).toEqual({
      question: "Which harnesses should amy's skills be written to?",
      choices: ["all", "claude", "codex"],
    });
    expect(installed).toEqual([{ all: false, recorded: false, harness: "codex" }]);
    expect(out.errors).toEqual([]);
  }, 30_000);

  it("a door without a terminal or with --json answers the declared question unchanged", async () => {
    const op = services.operations.get("skills.install")!;
    let installs = 0;
    const context = operationContext(op, {}, undefined, {
      host: {
        skills: {
          detectHarnesses: async () => ["claude", "codex"],
          install: async () => {
            installs += 1;
            return { written: 0, targets: [], message: "none" };
          },
        },
      },
    });
    const out = speakers();
    const code = await answer(op, {}, context, { json: true, color: false }, out, {
      interactive: true,
      choose: () => ["all"],
      say: () => {},
    });
    expect({ code, installs }).toEqual({ code: 1, installs: 0 });
    expect(parsedJson(out.errors[0] ?? "")).toMatchObject({ code: "skills.harness_question" });
  }, 30_000);
});

import fs from "node:fs";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi } from "vitest";
import { AskContext, CommandResult, CommandRunner, HarnessReply, HostServices, NodeCommandRunner, mount } from "@amykit/core";
import { Granted, HarnessUnderTest, harnessConformance, nextRung } from "@amykit/agent-kit";
import { ScriptedRunner } from "@amykit/test-fixtures";
import { ClaudeHarness, ISOLATED, WRITING_MODES, lend } from "../src/ClaudeHarness.js";
import { parseRun, parseStream, retryAfterOf } from "../src/envelope.js";
import { WatchedSteps } from "../src/steps.js";
import { plugin } from "../src/plugin.js";

const HOST: HostServices = {
  runner: {
    run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }),
    // A real host's runner starts children, which is what a watched run is
    // ended through; nothing here ever starts one.
    spawn: () => {
      throw new Error("this host starts no child");
    },
  },
  now: () => new Date("2026-11-11T12:00:00.000Z"),
  paths: { state: "/state" },
};

/**
 * The same host without a managed spawn, which is a runner that can only read
 * a run after it exits: what a watched run is refused on at mount.
 */
const HOST_NO_CHILD: HostServices = {
  ...HOST,
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) } satisfies CommandRunner,
};

/**
 * The envelope `claude -p --output-format json` prints, shaped from a real
 * one. Everything the accounting reads comes from here rather than from
 * stderr, which is the whole point of asking for JSON.
 */
function envelope(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    api_error_status: null,
    stop_reason: null,
    result: "done",
    duration_ms: 3411,
    total_cost_usd: 0.0809285,
    usage: {
      input_tokens: 2,
      output_tokens: 4,
      cache_read_input_tokens: 10617,
      cache_creation_input_tokens: 7551,
    },
    modelUsage: { "claude-sonnet-4-5[1m]": { costUSD: 0.0809285 } },
    ...overrides,
  });
}

/**
 * The recorded stream of a run, one JSON event a line, as the CLI printed it.
 *
 * The completed one is the shape 2.1.322 emits for a turn that finished; the
 * refused one is the same stream with its rate_limit_event edited to the
 * refusal the CLI reports, until a real refusal is captured.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const stream = (name: "completed" | "rate-limited") =>
  fs.readFileSync(path.join(HERE, "fixtures", `stream-${name}.jsonl`), "utf8");

/** The reset the refused recording reports, in epoch seconds. */
const RESET = 1_893_456_000;

function claudeReturns(stdout: string, ok = true) {
  return {
    match: (command: string) => command === "claude",
    result: { stdout, exitCode: ok ? 0 : 1 } as Partial<CommandResult>,
  };
}

/**
 * The claude harness on its own: a prompt and a directory in, an answer and
 * its account out. What a step puts in the prompt and does with the answer
 * is the workflow's, and is tested there.
 *
 * Every claim here is about what reached the command line, which is the
 * contract that survives either side being rewritten.
 */
function harnessFor(
  scripts: { match: (c: string, a: readonly string[]) => boolean; result: Partial<CommandResult> }[],
  config: { model?: string; timeoutMs?: number } = {},
) {
  const runner = new ScriptedRunner(scripts);
  const harness = new ClaudeHarness(runner, { model: config.model, timeoutMs: config.timeoutMs });
  const ask = (prompt = "Ticket PROJ-1239: total is wrong") => harness.ask(prompt, "/w/northwind/northwind-backend");
  return { runner, ask };
}

describe("how it calls the CLI", () => {
  it("asks for the stream, which is where a limit and its reset are said", async () => {
    const { runner, ask } = harnessFor([claudeReturns(envelope())]);

    await ask();

    expect(runner.argvFor("claude")).toEqual(["--permission-mode", "acceptEdits", ...ISOLATED, "--output-format", "stream-json", "--verbose", "-p"]);
  });

  it("selects the model with the long flag the CLI actually accepts", async () => {
    const { runner, ask } = harnessFor([claudeReturns(envelope())], { model: "sonnet" });

    await ask();

    expect(runner.argvFor("claude")).toEqual(["--model", "sonnet", "--permission-mode", "acceptEdits", ...ISOLATED, "--output-format", "stream-json", "--verbose", "-p"]);
  });

  it("streams the prompt over stdin, in the directory it was handed", async () => {
    const { runner, ask } = harnessFor([claudeReturns(envelope())]);

    await ask("Ticket PROJ-1239: total is wrong");

    const call = runner.callsTo("claude")[0]!;
    expect(call.options?.cwd).toBe("/w/northwind/northwind-backend");
    expect(call.options?.stdin).toContain("PROJ-1239");
  });

  it("hands back the answer the envelope carried, and nothing of the envelope", async () => {
    const { ask } = harnessFor([claudeReturns(envelope({ result: '{"clear": true}' }))]);

    expect((await ask()).text).toBe('{"clear": true}');
  });
});

describe("what it says the run took", () => {
  it("reads the token counts off the envelope", async () => {
    const { ask } = harnessFor([claudeReturns(envelope())]);

    const { run } = await ask();

    expect(run.tokens).toEqual({ input: 2, output: 4, cacheRead: 10617, cacheWrite: 7551 });
  });

  it("trusts the cost the harness reported, because it knows the plan", async () => {
    const { ask } = harnessFor([claudeReturns(envelope())]);

    const { run } = await ask();

    expect(run.costUsd).toBeCloseTo(0.0809285, 10);
    expect(run.costSource).toBe("reported");
  });

  it("works the cost out from the table when the harness did not say", async () => {
    const stripped = JSON.stringify({
      ...(JSON.parse(envelope()) as Record<string, unknown>),
      total_cost_usd: undefined,
    });

    const { ask } = harnessFor([claudeReturns(stripped)]);
    const { run } = await ask();

    // sonnet-4-5, under the threshold: 2*3e-6 + 4*1.5e-5 + 10617*3e-7 + 7551*3.75e-6
    expect(run.costSource).toBe("computed");
    expect(run.costUsd).toBeCloseTo(2 * 3e-6 + 4 * 1.5e-5 + 10617 * 3e-7 + 7551 * 3.75e-6, 10);
  });

  it("leaves the cost absent for a model nothing can price", async () => {
    // Absent beats inventing a rate that a budget then spends against.
    const unknown = envelope({ total_cost_usd: undefined, modelUsage: { "some-model-nobody-priced": {} } });

    const { ask } = harnessFor([claudeReturns(unknown)]);
    const { run } = await ask();

    expect(run.costSource).toBe("unknown");
    expect(run.costUsd).toBeUndefined();
  });

  it("reports the model the run actually used, decorations and all", async () => {
    const { ask } = harnessFor([claudeReturns(envelope())], { model: "sonnet" });

    const { run } = await ask();

    // What was asked for was `sonnet`; what ran is what modelUsage is keyed by.
    expect(run.model).toBe("claude-sonnet-4-5[1m]");
    expect(run.harness).toBe("claude");
  });

  it("prefers the duration the envelope measured over the wall clock", async () => {
    const { ask } = harnessFor([claudeReturns(envelope())]);

    expect((await ask()).run.durationMs).toBe(3411);
  });
});

describe("how it classifies a run", () => {
  it("calls a clean envelope completed", async () => {
    const { ask } = harnessFor([claudeReturns(envelope())]);

    expect((await ask()).run.outcome).toBe("completed");
  });

  it("calls a 429 rate-limited, not failed", async () => {
    // The two want opposite responses: another harness, not a bigger model.
    const { ask } = harnessFor([claudeReturns(envelope({ api_error_status: 429 }))]);

    expect((await ask()).run.outcome).toBe("rate-limited");
  });

  it("calls an envelope that says it errored failed", async () => {
    const { ask } = harnessFor([claudeReturns(envelope({ is_error: true }))]);

    expect((await ask()).run.outcome).toBe("failed");
  });

  it("calls output that is not an envelope at all abandoned", async () => {
    // The harness was missing, or it was killed. Either way nothing ran, and
    // a rate limit that prints no envelope will land here until its shape is
    // known, which is honest rather than clever.
    const { ask } = harnessFor([claudeReturns("command not found: claude", false)]);

    expect((await ask()).run.outcome).toBe("abandoned");
  });

  it("never touches git: answering is all a harness does", async () => {
    const { runner, ask } = harnessFor([claudeReturns(envelope())]);

    await ask();

    expect(runner.calls.every((call) => call.command === "claude")).toBe(true);
  });
});

describe("the stream the CLI prints", () => {
  it("gives a completed run the same account the json envelope gave", () => {
    // The result line is the envelope: same answer, tokens, cost, model and
    // duration, read from the stream the run actually printed.
    expect(parseRun(stream("completed"), true, "sonnet")).toEqual(parseRun(envelope(), true, "sonnet"));
  });

  it("calls a run its plan refused rate-limited, whatever its result line says, and waits until the reset", () => {
    const now = Date.parse("2026-11-14T12:00:00.000Z");
    const parsed = parseRun(stream("rate-limited"), true, "sonnet", now);

    expect(parsed.outcome).toBe("rate-limited");
    // 2.1.325 answers a refused turn with the limit text, not a success.
    expect(parsed.text).toBe("You've hit your session limit · resets 3pm");
    expect(parsed.retryAfterMs).toBe(RESET * 1000 - now);
  });

  it("hands the reset it was told to the relay", async () => {
    const { ask } = harnessFor([claudeReturns(stream("rate-limited"))]);

    const { run } = await ask();

    expect(run.outcome).toBe("rate-limited");
    expect(Math.abs((run.retryAfterMs ?? 0) - (RESET * 1000 - Date.now()))).toBeLessThan(60_000);
  });

  it("calls a rejected event with no reset rate-limited, with the policy backoff to wait", () => {
    const rejected = JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });

    const parsed = parseRun(`${rejected}\n${envelope()}`, true, "sonnet");

    expect(parsed.outcome).toBe("rate-limited");
    expect(parsed.retryAfterMs).toBeUndefined();
  });

  it("calls a rejected event whose reset already passed rate-limited, with the policy backoff to wait", () => {
    // One millisecond after the reset the fixture reports.
    const now = RESET * 1000 + 1;

    expect(retryAfterOf(parseStream(stream("rate-limited")), now)).toBeUndefined();
  });

  it("reads a stream with no result line and no rejected event as a missing envelope did", () => {
    const init = JSON.stringify({ type: "system", subtype: "init" });

    expect(parseRun(init, true, "sonnet").outcome).toBe("completed");
    expect(parseRun(init, false, "sonnet").outcome).toBe("abandoned");
  });

  it("keeps a run amy stop killed abandoned, and starts no next rung", () => {
    // Every line before the result: the child was killed mid-run.
    const killed = stream("completed").split("\n").slice(0, 3).join("\n");
    const ladder = [
      { name: "sonnet", harness: "claude", model: "sonnet" },
      { name: "opus", harness: "claude", model: "opus" },
      { name: "gpt-5", harness: "codex", model: "gpt-5" },
    ];
    const parsed = parseRun(killed, false, "sonnet");

    expect(parsed.outcome).toBe("abandoned");
    expect(nextRung(ladder, 0, parsed.outcome)).toBeNull();
  });

  it("keeps a run that was refused before the kill rate-limited", () => {
    const killed = stream("rate-limited").split("\n").slice(0, 3).join("\n");

    expect(parseRun(killed, false, "sonnet").outcome).toBe("rate-limited");
  });
});

/** The mode a run passed, as the CLI reads `--permission-mode`. */
function modeOf(args: readonly string[] | undefined): string | undefined {
  const at = args?.indexOf("--permission-mode") ?? -1;
  return at < 0 ? undefined : args![at + 1];
}

/** The tool names a run passed after `--allowedTools`, which the CLI reads variadically. */
function allowedBy(args: readonly string[] | undefined): readonly string[] | undefined {
  const at = args?.indexOf("--allowedTools") ?? -1;
  if (at < 0) return undefined;
  const names: string[] = [];
  for (let i = at + 1; i < args!.length && !args![i]!.startsWith("--"); i++) names.push(args![i]!);
  return names;
}

describe("a step that must change nothing", () => {
  it("runs in plan mode, which the CLI enforces, only when the step asks to", async () => {
    const runner = new ScriptedRunner([claudeReturns(envelope()), claudeReturns(envelope())]);
    const harness = new ClaudeHarness(runner);

    await harness.ask("why did it fail?", "/w", { readOnly: true });
    await harness.ask("implement it", "/w");

    const [readOnly, writing] = runner.callsTo("claude");
    expect(readOnly!.args.join(" ")).toContain("--permission-mode plan");
    expect(writing!.args.join(" ")).toContain("--permission-mode acceptEdits");
  });
});

describe("a run handed tools", () => {
  it("runs under dontAsk naming the readers and every tool it was handed, whatever the mode — tools_dont_ask", async () => {
    for (const permissionMode of WRITING_MODES) {
      const runner = new ScriptedRunner([claudeReturns(envelope()), claudeReturns(envelope())]);
      const harness = new ClaudeHarness(runner, { permissionMode });
      const context: ToolsContext = { tools: ["Bash(git log:*)", "Read"] };

      await harness.ask("run one command and nothing else", "/w", context);
      await harness.ask("implement it", "/w");

      const [handed, plain] = runner.callsTo("claude");
      // dontAsk denies anything not pre-approved, so the list is the whole of
      // what the run may do — not a suggestion beside a mode that edits.
      expect(modeOf(handed!.args)).toBe("dontAsk");
      expect(allowedBy(handed!.args)).toEqual(["Read", "Grep", "Glob", "Bash(git log:*)"]);
      // A run handed none is unchanged: the configured mode, and no list.
      expect(modeOf(plain!.args)).toBe(permissionMode);
      expect(allowedBy(plain!.args)).toBeUndefined();
    }
  });

  it("stays in plan and names only the readers when the run is read-only too — tools_with_read_only", async () => {
    const runner = new ScriptedRunner([claudeReturns(envelope())]);
    const harness = new ClaudeHarness(runner, { permissionMode: "bypassPermissions" });
    const context: ToolsContext = { readOnly: true, tools: ["Bash(git log:*)", "Edit", "Write"] };

    await harness.ask("read it", "/w", context);

    const args = runner.argvFor("claude");
    // The stricter of the two wins, and a read-only run names nothing that writes.
    expect(modeOf(args)).toBe("plan");
    expect(allowedBy(args)).toEqual(["Read", "Grep", "Glob"]);
  });
});

/** What a run's arguments let it do, as the CLI reads `--permission-mode`. */
function grantedBy(args: readonly string[] | undefined): Granted {
  const at = args?.indexOf("--permission-mode") ?? -1;
  const mode = at >= 0 ? args![at + 1] : undefined;
  if (mode === undefined) return "nothing";
  return (WRITING_MODES as readonly string[]).includes(mode) ? "write" : "read-only";
}

/** A context that also names the tools a run may use, until the port carries them. */
type ToolsContext = AskContext & { readonly tools?: readonly string[] };

/** A harness and how its own CLI reads what reached it, the tools included. */
type ToolsProbe = HarnessUnderTest & {
  readonly heldTo?: () => readonly string[] | undefined;
  readonly started?: () => boolean;
};

describe("a step that may write", () => {
  it("passes the configured writing mode, and conforms as a harness whatever writing mode is set", async () => {
    for (const permissionMode of WRITING_MODES) {
      const findings = await harnessConformance(() => {
        const runner = new ScriptedRunner([claudeReturns(envelope())]);
        const probe: ToolsProbe = {
          harness: new ClaudeHarness(runner, { permissionMode }),
          granted: () => grantedBy(runner.callsTo("claude")[0]?.args),
          heldTo: () => allowedBy(runner.callsTo("claude")[0]?.args),
          started: () => runner.callsTo("claude").length > 0,
        };
        return probe;
      });
      expect(findings).toEqual([]);
    }
  });

  it("is refused at mount under a mode that is empty, unknown or cannot write, naming the setting and the writing modes", async () => {
    for (const permissionMode of ["", "manual", "plan", "dontAsk", "yolo"]) {
      const outcome = await mount([plugin], { "@amykit/plugin-claude": { permissionMode } }, HOST);
      expect(outcome.ok).toBe(false);
      expect(outcome.ok ? "" : outcome.problems.join("\n")).toContain(
        `permissionMode is ${JSON.stringify(permissionMode)}, under which a run cannot write: set it to \`acceptEdits\`, \`auto\`, \`bypassPermissions\``,
      );
    }
  });

  it("mounts with acceptEdits when nothing is set", async () => {
    expect((await mount([plugin], {}, HOST)).ok).toBe(true);
  });
});

describe("a run apart from the operator's own Claude", () => {
  it("loads only the repository's settings, no MCP server it was not given, and keeps no session", async () => {
    const { runner, ask } = harnessFor([claudeReturns(envelope())]);

    await ask();

    const args = runner.argvFor("claude");
    expect(args.join(" ")).toContain("--setting-sources project,local");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    expect(args).not.toContain("--mcp-config");
  });

  it("lends the step's skill, and only it, for the length of the run", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-claude-test-"));
    const installed = path.join(tmp, "installed", "factory-author");
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(installed, "SKILL.md"), "---\nname: factory-author\n---\n");
    let seen: string[] = [];
    const runner = new ScriptedRunner([
      {
        match: (command, args) => {
          if (command !== "claude") return false;
          const lent = args[args.indexOf("--add-dir") + 1]!;
          seen = fs.readdirSync(path.join(lent, ".claude", "skills"));
          return true;
        },
        result: { stdout: envelope(), exitCode: 0 },
      },
    ]);
    const harness = new ClaudeHarness(runner, {}, tmp);

    await harness.ask("/factory-author\n\nwrite the gate", "/w", { skill: { name: "factory-author", path: installed } });

    const args = runner.argvFor("claude");
    const lent = args[args.indexOf("--add-dir") + 1]!;
    expect(seen).toEqual(["factory-author"]);
    expect(fs.existsSync(lent)).toBe(false);
    expect(fs.existsSync(path.join(installed, "SKILL.md"))).toBe(true);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("links the skill by its absolute place, so a relative skill root still lends it", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-claude-test-"));
    const previous = process.cwd();
    fs.mkdirSync(path.join(tmp, "skills", "logion"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "skills", "logion", "SKILL.md"), "x");
    process.chdir(tmp);
    try {
      const lent = lend(tmp, { name: "logion", path: "./skills/logion" })!;
      expect(fs.existsSync(path.join(lent, ".claude", "skills", "logion", "SKILL.md"))).toBe(true);
    } finally {
      process.chdir(previous);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("lends nothing when the step names no skill", async () => {
    const { runner, ask } = harnessFor([claudeReturns(envelope())]);

    await ask();

    expect(runner.argvFor("claude")).not.toContain("--add-dir");
  });

  it("goes ahead without a skill whose directory is gone", async () => {
    const { runner } = harnessFor([claudeReturns(envelope())]);
    const harness = new ClaudeHarness(runner);

    const reply = await harness.ask("/gone\n\nwork", "/w", { skill: { name: "gone", path: "/nowhere/gone" } });

    expect(reply.run.outcome).toBe("completed");
    expect(runner.argvFor("claude")).not.toContain("--add-dir");
  });

  it("returns the lent directory even when the run throws", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-claude-test-"));
    const installed = path.join(tmp, "installed", "logion");
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(installed, "SKILL.md"), "x");
    const runner = { run: async () => { throw new Error("spawn failed"); } };
    const harness = new ClaudeHarness(runner as never, {}, tmp);

    await expect(harness.ask("p", "/w", { skill: { name: "logion", path: installed } })).rejects.toThrow("spawn failed");

    expect(fs.readdirSync(tmp)).toEqual(["installed"]);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe("where the harness's own skills are (A10)", () => {
  it("says ~/.claude/skills, where Claude Code installs them", () => {
    const runner = { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) };
    expect(new ClaudeHarness(runner).skillsDirectory).toBe(path.join(os.homedir(), ".claude", "skills"));
  });
});

describe("a skill is lent by place", () => {
  it("says it can be handed one, so the chat may address a skill to it", () => {
    const harness = new ClaudeHarness({ run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) });

    expect(harness.lendsSkill).toBe(true);
  });
});

/**
 * The `claude` CLI as a child, replaying a recording.
 *
 * A watched run is ended through the child it is reading, so the stand-in has
 * to be a real child: it prints the recording one line at a time, and one that
 * was killed prints nothing more, as the CLI would.
 */
class Recording extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  readonly signals: string[] = [];
  /** How many lines of the recording it printed before it stopped. */
  played = 0;

  constructor(
    private readonly lines: readonly string[],
    private readonly code: number,
  ) {
    super();
    this.stdin.resume();
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.signals.push(signal);
    return true;
  }

  /** Prints the next line, once the harness has had its turn to listen. */
  play(): void {
    let index = 0;
    const next = () => {
      if (this.signals.length === 0 && index < this.lines.length) {
        index += 1;
        this.played = index;
        this.stdout.write(`${this.lines[index - 1]}\n`);
        setImmediate(next);
        return;
      }
      this.stdout.end();
      this.emit("close", this.signals.length === 0 ? this.code : null);
    };
    setImmediate(next);
  }
}

/** A runner that starts the CLI as a child, which is what watching needs. */
class SpawningRunner {
  readonly started: { args: readonly string[]; child: Recording }[] = [];

  constructor(
    private readonly lines: readonly string[],
    private readonly code = 0,
  ) {}

  spawn(_command: string, args: readonly string[]): ChildProcessWithoutNullStreams {
    const child = new Recording(this.lines, this.code);
    this.started.push({ args, child });
    child.play();
    return child as unknown as ChildProcessWithoutNullStreams;
  }

  async run(): Promise<CommandResult> {
    throw new Error("a watched run is read from its child, not waited on");
  }
}

/** The lines of a recorded stream, as the CLI printed them. */
function recorded(name: string): string[] {
  return fs
    .readFileSync(path.join(HERE, "fixtures", `stream-${name}.jsonl`), "utf8")
    .trim()
    .split("\n");
}

/** One watch of a recording, through a harness that has a child to end. */
async function watched(name: string): Promise<{ answer: HarnessReply; runner: SpawningRunner }> {
  const runner = new SpawningRunner(recorded(name));
  const answer = await new ClaudeHarness(runner, { model: "sonnet" }).ask(
    "Ticket PROJ-1239: total is wrong",
    "/w/northwind/northwind-backend",
  );
  return { answer, runner };
}

describe("a run that goes in circles (A5, A11)", () => {
  it("is ended at the step that gave the sign, and reads as failed naming it", async () => {
    const { answer, runner } = await watched("in-circles");
    const child = runner.started[0]?.child;

    expect(answer.run.outcome).toBe("failed");
    expect(answer.run.output).toContain("same_call");
    expect(answer.run.output).toContain("npm test");
    expect(answer.text).toContain("stopped in circles");

    // The third step gave the sign, so the fourth call and the result line
    // were never printed: the child being read is the one that was killed.
    expect(child?.signals).toEqual(["SIGTERM"]);
    expect(child?.played).toBe(8);

    // Every message read so far is charged once, and a run that never reached
    // its result reports no cost rather than one worked out from a table.
    expect(answer.run.tokens).toEqual({ input: 36, output: 163, cacheRead: 24540, cacheWrite: 0 });
    expect(answer.run.costSource).toBe("unknown");
    expect(answer.run.costUsd).toBeUndefined();
  });
});

describe("a run that gives no sign (A6, A8)", () => {
  it("accounts a clean stream exactly as an unread one", async () => {
    const { answer } = await watched("completed");
    const unread = await new ClaudeHarness(new ScriptedRunner([claudeReturns(stream("completed"))]), {
      model: "sonnet",
    }).ask("Ticket PROJ-1239: total is wrong", "/w/northwind/northwind-backend");

    expect(answer).toEqual(unread);
  });

  it("still reads a refused turn as rate-limited while it is watched", async () => {
    const { answer, runner } = await watched("rate-limited");

    expect(answer.run.outcome).toBe("rate-limited");
    expect(answer.run.retryAfterMs).toBeGreaterThan(0);
    expect(runner.started[0]?.child.signals).toEqual([]);
  });
});

describe("a refused turn that never reached its result", () => {
  const refusal = JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", resetsAt: 1_893_456_000, rateLimitType: "five_hour" },
  });

  it("rate_limited_interrupted_run_preserves_reported_tokens", async () => {
    // The plan refused the turn, the run was ended in circles before any
    // result envelope: the tokens its messages reported are what it spent, and
    // that is what it is charged.
    vi.useFakeTimers();
    let answer;
    try {
      const child = new Stubborn();
      const pending = watching(child, 600_000);
      const lines = [...recorded("in-circles").slice(0, 1), refusal, ...recorded("in-circles").slice(2)];
      await play(child, lines, () => vi.advanceTimersByTimeAsync(0));
      await vi.advanceTimersByTimeAsync(2_000);
      answer = await pending;
    } finally {
      vi.useRealTimers();
    }

    expect(answer.run.outcome).toBe("rate-limited");
    expect(answer.run.retryAfterMs).toBeGreaterThan(0);
    expect(answer.run.tokens).toEqual({ input: 36, output: 163, cacheRead: 24540, cacheWrite: 0 });
    expect(answer.run.costUsd).toBeUndefined();
    expect(answer.run.costSource).toBe("unknown");
  });

  it("rate_limited_run_without_result_preserves_retry_after", async () => {
    // A refusal and one message, and the child exits without a result: the
    // wait for the reset is still what the run says.
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 600_000);
      const usage = { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 };
      await play(
        child,
        [refusal, line({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", content: [{ type: "text", text: "hi" }], usage } })],
        () => vi.advanceTimersByTimeAsync(0),
      );
      child.end(1);
      const answer = await pending;

      expect(answer.run.outcome).toBe("rate-limited");
      expect(answer.run.retryAfterMs).toBeGreaterThan(0);
      expect(answer.run.tokens).toEqual({ input: 7, output: 3, cacheRead: 100, cacheWrite: 0 });
      expect(answer.run.costUsd).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reported_result_usage_is_not_double_counted_with_message_usage", async () => {
    // The result envelope is the account of the whole run. When it is there,
    // the messages' own usage is not added on top of it.
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 600_000);
      const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      await play(
        child,
        [
          line({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", content: [{ type: "text", text: "hi" }], usage } }),
          line({
            type: "result",
            subtype: "success",
            is_error: false,
            result: "done",
            duration_ms: 10,
            total_cost_usd: 0.5,
            usage: { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
            modelUsage: {},
          }),
        ],
        () => vi.advanceTimersByTimeAsync(0),
      );
      child.end(0);
      const answer = await pending;

      expect(answer.run.outcome).toBe("completed");
      expect(answer.run.tokens).toEqual({ input: 2, output: 4, cacheRead: 0, cacheWrite: 0 });
      expect(answer.run.costUsd).toBe(0.5);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a run ended in circles that still reported its result", () => {
  it("circled_run_without_result_has_unknown_cost", async () => {
    // The run was killed before it said what it spent: the messages' usage is
    // what it is charged, and no cost is invented for it.
    const child = new Stubborn();
    const pending = watching(child, 600_000);
    await play(child, recorded("in-circles"), async () => {});
    const answer = await pending;

    expect(answer.run.outcome).toBe("failed");
    expect(answer.run.tokens).toEqual({ input: 36, output: 163, cacheRead: 24540, cacheWrite: 0 });
    expect(answer.run.costUsd).toBeUndefined();
    expect(answer.run.costSource).toBe("unknown");
  });

  it("circled_run_with_result_during_shutdown_preserves_reported_cost", async () => {
    // The child printed its result while it was being stopped: what it
    // reported is the account, and the loop is still what ended the run.
    const child = new Stubborn();
    const pending = watching(child, 600_000);
    await play(child, recorded("in-circles"), async () => {});
    child.print(
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "done",
        duration_ms: 900,
        total_cost_usd: 0.42,
        usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 11, cache_creation_input_tokens: 0 },
        modelUsage: {},
      }),
    );
    child.end(1);
    const answer = await pending;

    expect(answer.run.outcome).toBe("failed");
    expect(answer.text).toContain("same_call");
    expect(answer.run.costUsd).toBe(0.42);
    expect(answer.run.costSource).not.toBe("unknown");
  });

  it("circled_run_with_result_does_not_double_count_message_usage", async () => {
    const child = new Stubborn();
    const pending = watching(child, 600_000);
    await play(child, recorded("in-circles"), async () => {});
    child.print(
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "done",
        duration_ms: 900,
        total_cost_usd: 0.42,
        usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 11, cache_creation_input_tokens: 0 },
        modelUsage: {},
      }),
    );
    child.end(1);
    const answer = await pending;

    expect(answer.run.tokens).toEqual({ input: 5, output: 7, cacheRead: 11, cacheWrite: 0 });
  });
});

describe("a mount that could not end a run (A7)", () => {
  it("is refused with a runner that cannot start a child, naming the setting", async () => {
    const outcome = await mount([plugin], { "@amykit/plugin-claude": { stopInCircles: true } }, HOST_NO_CHILD);

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : outcome.problems.join("\n")).toContain("stopInCircles");
  });

  it("mounts with such a runner once the setting is off", async () => {
    expect((await mount([plugin], { "@amykit/plugin-claude": { stopInCircles: false } }, HOST_NO_CHILD)).ok).toBe(true);
  });
});

/** One line of a stream, as the CLI prints it. */
function line(event: object): string {
  return JSON.stringify(event);
}

/** An assistant message that made the same call, with the usage the CLI repeats. */
function called(id: string, parent: string | null = null): string {
  return line({
    type: "assistant",
    parent_tool_use_id: parent,
    message: {
      id: `msg_${id}`,
      content: [{ type: "tool_use", id: `toolu_${id}`, name: "Bash", input: { command: "npm test" } }],
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  });
}

/** The result of that call, matched to it by id. */
function answered(id: string, parent: string | null = null): string {
  return line({
    type: "user",
    parent_tool_use_id: parent,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${id}`, content: "FAIL" }] },
  });
}

/** One assistant event carrying a single call, under the message id it belongs to. */
function use(messageId: string, useId: string, name: string, input: object): string {
  return line({
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      id: messageId,
      content: [{ type: "tool_use", id: useId, name, input }],
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  });
}

/** One user event answering a call by its tool_use_id. */
function result(useId: string, content: unknown): string {
  return line({
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: useId, content }] },
  });
}

/** Everything a run of lines found, in the order the steps completed. */
function findings(lines: readonly string[]): string[] {
  const steps = new WatchedSteps();
  return lines.flatMap((one) => {
    const found = steps.feed(one);
    return found === undefined ? [] : [found.message];
  });
}

describe("what a run is charged (A11)", () => {
  /** An assistant message that only thought, with the usage it reports. */
  function thinking(id: string, usage: object, parent: string | null = null): string {
    return line({
      type: "assistant",
      parent_tool_use_id: parent,
      message: { id, content: [{ type: "text", text: "thinking" }], usage },
    });
  }

  it("charges_assistant_messages_without_tool_calls", () => {
    // A message that called nothing still cost what it reports: the budget
    // spends it, so it is charged.
    const steps = new WatchedSteps();
    steps.feed(thinking("msg_1", { input_tokens: 3, output_tokens: 1 }));

    expect(steps.tokens).toEqual({ input: 3, output: 1, cacheRead: 0, cacheWrite: 0 });
  });

  it("charges_reported_subagent_usage_without_polluting_steps", () => {
    // A subagent's own messages report their own usage. They are not the main
    // run's steps, but the tokens were spent, so they are charged.
    const steps = new WatchedSteps();
    steps.feed(called("1"));
    steps.feed(answered("1"));
    steps.feed(thinking("msg_sub", { input_tokens: 100, output_tokens: 50 }, "toolu_1"));

    expect(steps.tokens).toEqual({ input: 110, output: 55, cacheRead: 0, cacheWrite: 0 });
  });

  it("does_not_double_charge_repeated_or_aggregated_usage", () => {
    // The CLI repeats a message's usage on each of its lines, and a subagent's
    // line can carry the main message's id back. One message id is one charge.
    const steps = new WatchedSteps();
    const usage = { input_tokens: 10, output_tokens: 5 };
    steps.feed(called("1"));
    steps.feed(thinking("msg_1", usage, null));
    steps.feed(thinking("msg_1", usage, "toolu_1"));
    steps.feed(called("1"));

    expect(steps.tokens).toEqual({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 });
  });

  it("preserves_cache_token_accounting_when_interrupted", () => {
    // A run ended in circles is charged what its messages reported, cache
    // reads and writes included, because those are most of what it spent.
    const steps = new WatchedSteps();
    const usage = { input_tokens: 2, output_tokens: 7, cache_read_input_tokens: 900, cache_creation_input_tokens: 300 };
    steps.feed(line({ type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }], usage } }));

    expect(steps.tokens).toEqual({ input: 2, output: 7, cacheRead: 900, cacheWrite: 300 });
  });

  it("interrupted_run_does_not_invent_a_monetary_cost", async () => {
    // Nothing reported a cost for a run that never reached its result, so none
    // is worked out: a table would spend a number nobody charged.
    const { answer } = await watched("in-circles");

    expect(answer.run.costUsd).toBeUndefined();
    expect(answer.run.costSource).toBe("unknown");
  });
});

describe("what counts as a step (A10, A11)", () => {
  it("completes only when every call of the message has its result", () => {
    const two = (id: string) =>
      line({
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          id: `msg_${id}`,
          content: [
            { type: "tool_use", id: `toolu_${id}a`, name: "Bash", input: { command: "npm test" } },
            { type: "tool_use", id: `toolu_${id}b`, name: "Read", input: { file_path: "src/total.ts" } },
          ],
          usage: { input_tokens: 10, output_tokens: 5 },
        },
      });
    const half = (id: string) =>
      line({
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${id}a`, content: "FAIL" }] },
      });
    const rest = (id: string) =>
      line({
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${id}b`, content: "export {}" }] },
      });

    // Two steps are answered, and a third is asked for but never completed:
    // a message with one call still waiting is not a step the run took.
    const incomplete = findings([two("1"), half("1"), rest("1"), two("2"), half("2"), rest("2"), two("3"), half("3")]);
    expect(incomplete).toEqual([]);

    // Its second result completes it, and the repetition it shows is the sign.
    expect(findings([two("1"), half("1"), rest("1"), two("2"), half("2"), rest("2"), two("3"), half("3"), rest("3")]).at(-1)).toContain(
      "same_call",
    );
  });

  it("merges_tool_uses_from_events_with_the_same_message_id", () => {
    // One assistant message, printed as two events under its id: the CLI
    // emits a message's blocks as they are produced, so a message that made
    // two calls can arrive twice. Neither call may be dropped.
    const split = (id: string): string[] => [
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "npm test" }),
      use(`msg_${id}`, `toolu_${id}b`, "Read", { file_path: "src/total.ts" }),
    ];
    const answeredBoth = (id: string): string[] => [result(`toolu_${id}b`, "export {}"), result(`toolu_${id}a`, "FAIL")];
    const lines = ["1", "2", "3"].flatMap((id) => [...split(id), ...answeredBoth(id)]);

    const said = findings(lines);

    // Three completed steps, one per message, each naming both of its calls.
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("same_call");
    expect(said[0]!.match(/Bash\(/g)).toHaveLength(1);
    expect(said[0]).toContain("Read(");
  });

  it("does_not_complete_a_step_while_any_tool_result_is_pending", () => {
    // The first call of the message is answered, its second is not: the run
    // has not finished that step, so nothing about it is a repetition yet.
    const lines = [
      use("msg_1", "toolu_1a", "Bash", { command: "npm test" }),
      use("msg_1", "toolu_1b", "Read", { file_path: "src/total.ts" }),
      result("toolu_1a", "FAIL"),
    ];

    expect(findings(lines)).toEqual([]);
    expect(findings([...lines, result("toolu_1b", "export {}")])).toEqual([]);
  });

  it("matches_tool_results_independently_of_arrival_order", () => {
    // The results come back in the order the calls did not: two calls of one
    // message, answered second first, still make one step of both.
    const lines = ["1", "2", "3"].flatMap((id) => [
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "npm test" }),
      use(`msg_${id}`, `toolu_${id}b`, "Read", { file_path: "src/total.ts" }),
      result(`toolu_${id}b`, "export {}"),
      result(`toolu_${id}a`, "FAIL"),
    ]);

    const said = findings(lines);

    expect(said).toHaveLength(1);
    expect(said[0]).toContain("same_call");
  });

  it("does_not_count_duplicate_assistant_events_as_new_steps", () => {
    // The CLI repeats a message's line as it fills it in. The same line twice
    // is the same message, so the run took one step, not two, and the call it
    // made is named once.
    const lines = ["1", "2", "3"].flatMap((id) => [
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "npm test" }),
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "npm test" }),
      result(`toolu_${id}a`, "FAIL"),
      result(`toolu_${id}a`, "FAIL"),
    ]);

    const said = findings(lines);

    expect(said).toHaveLength(1);
    expect(said[0]).toContain("same_call");
    expect(said[0]!.match(/Bash\(/g)).toHaveLength(1);
  });

  it("does_not_count_duplicate_tool_results_as_new_steps", () => {
    // A repeated result is the same answer to the same call: it completes the
    // step it belongs to and never settles one twice.
    const lines = ["1", "2", "3"].flatMap((id) => [
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "npm test" }),
      result(`toolu_${id}a`, "FAIL"),
      result(`toolu_${id}a`, "FAIL"),
    ]);

    expect(findings(lines)).toHaveLength(1);
  });

  it("is not a repeat when the message repeated a call but its answer moved", () => {
    // Three messages whose first call is the same, but whose answers differ:
    // the run is polling something that moves, which is not a loop.
    const lines = ["1", "2", "3"].flatMap((id, index) => [
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "curl /progress" }),
      result(`toolu_${id}a`, `progress: ${(index + 1) * 10}%`),
    ]);

    expect(findings(lines)).toEqual([]);
  });

  it("different_image_results_are_not_identical", () => {
    // Three identical calls whose screenshots differ: two pictures are two
    // answers, so the run is looking at something new each time.
    const image = (data: string): unknown[] => [
      { type: "image", source: { type: "base64", media_type: "image/png", data } },
    ];
    const lines = ["AAAA", "BBBB", "CCCC"].flatMap((data, index) => [
      use(`msg_${index + 1}`, `toolu_${index + 1}`, "Screenshot", { url: "http://localhost:3000" }),
      result(`toolu_${index + 1}`, image(data)),
    ]);

    expect(findings(lines)).toEqual([]);
  });

  it("different_structured_tool_results_are_not_identical", () => {
    // A document or a resource block is an answer too, and two of them that
    // differ are not the same answer written twice.
    const document = (uri: string): unknown[] => [
      { type: "resource", resource: { uri, mimeType: "application/json", text: '{"ok":true}' } },
    ];
    const lines = ["file:///one", "file:///two", "file:///three"].flatMap((uri, index) => [
      use(`msg_${index + 1}`, `toolu_${index + 1}`, "Read", { file_path: "config.json" }),
      result(`toolu_${index + 1}`, document(uri)),
    ]);

    expect(findings(lines)).toEqual([]);
  });

  it("mixed_text_and_non_text_results_preserve_progress", () => {
    const mixed = (data: string): unknown[] => [
      { type: "text", text: "rendered" },
      { type: "image", source: { type: "base64", media_type: "image/png", data } },
    ];
    const moving = ["AAAA", "BBBB", "CCCC"].flatMap((data, index) => [
      use(`msg_${index + 1}`, `toolu_${index + 1}`, "Screenshot", { url: "http://localhost:3000" }),
      result(`toolu_${index + 1}`, mixed(data)),
    ]);
    const same = ["AAAA", "AAAA", "AAAA"].flatMap((data, index) => [
      use(`msg_${index + 1}`, `toolu_${index + 1}`, "Screenshot", { url: "http://localhost:3000" }),
      result(`toolu_${index + 1}`, mixed(data)),
    ]);

    // The picture that moved is progress; the one that did not is a repeat.
    expect(findings(moving)).toEqual([]);
    expect(findings(same).at(-1)).toContain("same_call");
  });

  it("unsupported_result_content_does_not_trigger_a_false_positive", () => {
    // Content this reader has no rule for is compared only by being unknown:
    // three different payloads are not the same answer, and a run is not
    // ended over a block nobody can read.
    const odd = (payload: string): unknown[] => [{ type: "future_block", payload }];
    const lines = ["one", "two", "three"].flatMap((payload, index) => [
      use(`msg_${index + 1}`, `toolu_${index + 1}`, "Inspect", { what: "state" }),
      result(`toolu_${index + 1}`, odd(payload)),
    ]);

    expect(findings(lines)).toEqual([]);
  });

  it("fragmented_multi_tool_messages_with_changing_results_do_not_trigger_same_call", () => {
    // Three messages of two calls, each printed as two events, whose first
    // call answers the same thing every time and whose second moves: one
    // answer that keeps coming back is not a loop when the other one moves.
    const lines = ["1", "2", "3"].flatMap((id, index) => [
      use(`msg_${id}`, `toolu_${id}a`, "Bash", { command: "npm test" }),
      use(`msg_${id}`, `toolu_${id}b`, "Bash", { command: "curl /progress" }),
      result(`toolu_${id}b`, `progress: ${(index + 1) * 10}%`),
      result(`toolu_${id}a`, "FAIL"),
    ]);

    expect(findings(lines)).toEqual([]);
  });

  it("duplicate_tool_results_do_not_consume_early_result_capacity", () => {
    // A long run: sixty-eight calls answered, then every one of their results
    // printed again. A repeated result for a call already answered is nothing
    // to keep, and must not crowd out a result that genuinely arrived first.
    const steps = new WatchedSteps();
    for (let n = 0; n < 68; n += 1) {
      steps.feed(use(`msg_long${n}`, `toolu_long${n}`, "Bash", { command: `run ${n}` }));
      steps.feed(result(`toolu_long${n}`, "fine"));
    }
    for (let n = 0; n < 68; n += 1) steps.feed(result(`toolu_long${n}`, "fine"));

    // Now a message whose result arrives before its call, three times over:
    // the third step is the repetition, and it only completes if the first
    // two were read at all.
    const said: string[] = [];
    for (const id of ["1", "2", "3"]) {
      steps.feed(result(`toolu_early${id}`, "FAIL"));
      const found = steps.feed(use(`msg_early${id}`, `toolu_early${id}`, "Bash", { command: "npm test" }));
      if (found) said.push(found.message);
    }

    expect(said.at(-1)).toContain("same_call");
  });

  it("reads a message that made two calls at the boundary the CLI prints", () => {
    // The recorded boundary: one assistant event carrying both calls, one
    // user event carrying both results, in the order the plan's source says
    // the CLI emits them (S11).
    const boundary = path.join(HERE, "../../../.software-factory/evidence/circles/stream-two-calls.jsonl");
    const lines = fs.readFileSync(boundary, "utf8").trim().split("\n");
    const steps = new WatchedSteps();
    for (const one of lines) steps.feed(one);

    expect(findings(lines)).toEqual([]);
    expect(steps.tokens).toEqual({ input: 12, output: 44, cacheRead: 8100, cacheWrite: 0 });
  });

  it("never joins a subagent's calls to the main run's steps", () => {
    // The same call three times, every line of it a subagent's: nothing the
    // main run did, so there is nothing to be in circles about.
    const subagent = ["1", "2", "3"].flatMap((id) => [called(id, "toolu_main"), answered(id, "toolu_main")]);
    expect(findings(subagent)).toEqual([]);
  });

  it("charges a message's usage once, however many of its lines carry it", () => {
    const steps = new WatchedSteps();
    for (const one of [called("1"), called("1"), answered("1")]) steps.feed(one);

    expect(steps.tokens).toEqual({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 });
  });
});

/** The lines of a recording, as a stream the harness reads. */
const recording = (name: "completed" | "in-circles"): string[] => recorded(name);

/**
 * A watched run is a child being read, so how it is stopped is part of what
 * the run says. The timers are faked and the child is a stub, so the ordering
 * is exact; the gate's scenario is where a real process is asked to stop and
 * does not.
 */

/** A child that ignores being asked to stop, which is what a wedged CLI looks like. */
/** A child that ignores every signal and never says it stopped. */
class Deaf extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  readonly signals: string[] = [];

  constructor() {
    super();
    this.stdin.resume();
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.signals.push(signal);
    return true;
  }

  print(line: string): void {
    this.stdout.write(`${line}\n`);
  }
}

class Stubborn extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  /** Every signal it was sent, in order. */
  readonly signals: string[] = [];

  constructor() {
    super();
    this.stdin.resume();
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.signals.push(signal);
    if (signal === "SIGKILL") queueMicrotask(() => this.emit("close", null, "SIGKILL"));
    return true;
  }

  /** Prints one line of the stream. */
  print(line: string): void {
    this.stdout.write(`${line}\n`);
  }

  /** Ends as a run that finished on its own would. */
  end(code = 0): void {
    this.stdout.end();
    this.emit("close", code);
  }
}

/** What the harness is handed: a child it can read, stop and wait on. */
type Child = Stubborn | Deaf;

/** A runner that starts this child, and never answers a run any other way. */
function starting(child: Child): CommandRunner {
  return {
    spawn: () => child as unknown as ChildProcessWithoutNullStreams,
    run: async (): Promise<CommandResult> => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }),
  };
}

function watching(child: Child, timeoutMs: number) {
  return new ClaudeHarness(starting(child), { model: "sonnet", timeoutMs }).ask("Ticket PROJ-1239", "/w/northwind");
}

/**
 * Prints a recording line by line, as a child the harness reads would print it.
 *
 * A child that was asked to stop prints nothing more, so neither does this:
 * what the run is charged is what it printed before it was ended.
 */
async function play(child: Child, lines: readonly string[], settle: () => Promise<unknown>): Promise<void> {
  for (const line of lines) {
    if (child.signals.length > 0) return;
    child.print(line);
    await settle();
  }
}

const immediates = () => new Promise((resolve) => setImmediate(resolve));

describe("a watched run given up on (A5)", () => {
  it("watched_and_unwatched_timeout_preserve_the_same_diagnostic", async () => {
    // A CLI that never answers is given up on, and the account says so in the
    // words the runner uses for any command it had to stop: the watched path
    // reads the child itself, so it has to say what the runner would have.
    vi.useFakeTimers();
    let watched;
    try {
      const child = new Stubborn();
      const pending = watching(child, 40);
      await vi.advanceTimersByTimeAsync(40);
      await vi.advanceTimersByTimeAsync(2_000);
      watched = await pending;

      expect(watched.run.output).toContain("claude timed out after 40ms");
      expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    } finally {
      vi.useRealTimers();
    }

    // The runner's own words for the same situation, on a real process.
    const real = await new NodeCommandRunner().run(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
      timeoutMs: 40,
    });
    expect(real.stderr.trim()).toBe(`${process.execPath} timed out after 40ms`);
    // A run that never answered is abandoned, which is what the unread path
    // calls it too: nothing it printed says it failed at the task.
    expect(watched.run.outcome).toBe("abandoned");
  });

  it("timeout_does_not_resolve_more_than_once", async () => {
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 30);
      await vi.advanceTimersByTimeAsync(30);
      await vi.advanceTimersByTimeAsync(2_000);
      const answer = await pending;
      child.end(0);
      await vi.advanceTimersByTimeAsync(2_000);

      // One account, one sentence: a child that closes after it was given up
      // on does not settle the run a second time.
      expect(answer.run.output.split("timed out").length - 1).toBe(1);
      expect(answer.run.outcome).toBe("abandoned");
    } finally {
      vi.useRealTimers();
    }
  });

  it("interrupted_run_does_not_complete_before_child_termination", async () => {
    // A run given up on is not reported finished while its child is still
    // alive: the answer is what the next attempt is allowed to start from.
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      let settled = false;
      const pending = watching(child, 40).then((answer) => {
        settled = true;
        return answer;
      });

      await vi.advanceTimersByTimeAsync(40);
      expect(child.signals).toEqual(["SIGTERM"]);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1_000);
      const answer = await pending;
      expect(settled).toBe(true);
      expect(answer.run.outcome).toBe("abandoned");
      expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("timeout_cleanup_does_not_race_with_the_next_attempt", async () => {
    // The engine starts its next attempt when this one answers, so the answer
    // waits for the child: two children over one session is what the refusal
    // in the envelope warns about.
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 40);
      await vi.advanceTimersByTimeAsync(40);
      await vi.advanceTimersByTimeAsync(100);

      // Still waiting on the child that was asked to stop.
      expect(child.signals).toEqual(["SIGTERM"]);

      await vi.advanceTimersByTimeAsync(1_000);
      await pending;
      expect(child.signals).toContain("SIGKILL");
    } finally {
      vi.useRealTimers();
    }
  });

  it("forced_termination_clears_all_timers", async () => {
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const answer = await (async () => {
        const pending = watching(child, 40);
        await vi.advanceTimersByTimeAsync(1_100);
        return pending;
      })();
      const signals = [...child.signals];

      await vi.advanceTimersByTimeAsync(600_000);

      expect(child.signals).toEqual(signals);
      expect(answer.run.output.split("timed out").length - 1).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("late_stream_events_do_not_mutate_a_settled_run", async () => {
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 40);
      await vi.advanceTimersByTimeAsync(1_100);
      const answer = await pending;
      const tokens = answer.run.tokens;

      // Lines that land after the run was accounted for change nothing.
      child.print(JSON.stringify({ type: "assistant", message: { id: "msg_late", content: [], usage: { input_tokens: 900, output_tokens: 900 } } }));
      await vi.advanceTimersByTimeAsync(10);

      expect(answer.run.tokens).toEqual(tokens);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shutdown_fallback_is_bounded_when_child_never_closes", async () => {
    // A child that ignores SIGTERM and SIGKILL cannot be waited on forever:
    // the run is accounted for after a bounded wait, and it says the stop was
    // never confirmed.
    vi.useFakeTimers();
    try {
      const child = new Deaf();
      const pending = watching(child, 40);
      await vi.advanceTimersByTimeAsync(40);
      expect(child.signals).toEqual(["SIGTERM"]);

      await vi.advanceTimersByTimeAsync(1_000);
      expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);

      await vi.advanceTimersByTimeAsync(5_000);
      const answer = await pending;

      expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
      expect(answer.run.outcome).toBe("abandoned");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shutdown_fallback_reports_unconfirmed_termination", async () => {
    vi.useFakeTimers();
    try {
      const child = new Deaf();
      const pending = watching(child, 40);
      await vi.advanceTimersByTimeAsync(6_000);
      const answer = await pending;

      expect(answer.run.output).toContain("claude timed out after 40ms");
      expect(answer.run.output).toContain("did not confirm it stopped");
    } finally {
      vi.useRealTimers();
    }
  });

  it("late_close_after_shutdown_fallback_does_not_change_the_reply", async () => {
    vi.useFakeTimers();
    try {
      const child = new Deaf();
      const pending = watching(child, 40);
      await vi.advanceTimersByTimeAsync(6_000);
      const answer = await pending;
      const before = JSON.stringify(answer.run);

      child.emit("close", null, "SIGKILL");
      await vi.advanceTimersByTimeAsync(1_000);

      expect(JSON.stringify(answer.run)).toBe(before);
      expect(answer.run.tokens).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("normal_completion_clears_the_timeout", async () => {
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 5_000);
      await play(child, recording("completed"), () => vi.advanceTimersByTimeAsync(0));
      child.end(0);

      const answer = await pending;
      await vi.advanceTimersByTimeAsync(60_000);

      expect(answer.run.outcome).toBe("completed");
      expect(child.signals).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a watched run ended in circles (A5)", () => {
  it("circle_detection_kills_the_child_only_once_before_timeout", async () => {
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 600_000);
      await play(child, recording("in-circles"), () => vi.advanceTimersByTimeAsync(0));

      // Asked once while the step is read, then forced once after the grace
      // period: never a second ask, and never the timeout, which is minutes off.
      expect(child.signals).toEqual(["SIGTERM"]);
      await vi.advanceTimersByTimeAsync(2_000);
      const answer = await pending;

      expect(answer.run.outcome).toBe("failed");
      expect(answer.text).toContain("same_call");
      expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);

      await vi.advanceTimersByTimeAsync(600_000);
      expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("child_ignoring_sigterm_does_not_remain_running_indefinitely", async () => {
    vi.useFakeTimers();
    try {
      const child = new Stubborn();
      const pending = watching(child, 600_000);
      await play(child, recording("in-circles"), () => vi.advanceTimersByTimeAsync(0));

      // The grace period ends it, not the ten-minute timeout.
      await vi.advanceTimersByTimeAsync(1_000);
      const answer = await pending;

      expect(answer.run.outcome).toBe("failed");
      expect(child.signals).toContain("SIGKILL");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rate_limit_classification_survives_circle_detection", async () => {
    // The refusal is reported before the steps the run repeats, and a refused
    // turn is not a loop: the run waits for its reset instead of being called
    // stuck, and its child is left alone.
    const refusal = JSON.stringify({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: 1_893_456_000, rateLimitType: "five_hour" },
    });
    const lines = recording("in-circles");
    const child = new Stubborn();
    const pending = watching(child, 600_000);

    await play(child, [lines[0]!, refusal, ...lines.slice(2)], immediates);
    child.end(0);
    const answer = await pending;

    expect(answer.run.outcome).toBe("rate-limited");
    expect(answer.run.retryAfterMs).toBeGreaterThan(0);
    // Stopped once, and no more: the refusal is the last thing the run had to
    // say, so nothing is asked of the child after it.
    expect(child.signals).toEqual(["SIGTERM"]);
  });
});

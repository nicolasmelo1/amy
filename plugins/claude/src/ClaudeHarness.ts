import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AgentRun, AskContext, CommandRunner, Harness, HarnessReply } from "@amykit/core";
import { costOf, specFor } from "@amykit/model-specs";
import { ParsedRun, parseRun } from "./envelope.js";
import { StepFinding, WatchedSteps } from "./steps.js";

export interface ClaudeHarnessConfig {
  /** Passed to the CLI as --model. Omit to use whatever the CLI defaults to. */
  model?: string;
  /** What a run that may write passes as --permission-mode; `acceptEdits` unless set. */
  permissionMode?: WritingMode;
  timeoutMs?: number;
  /**
   * Whether a run is ended at the step where it stops learning anything.
   *
   * On unless set false: a run repeating a call whose answer does not move is
   * ended, and reads as failed with the sign and the call in its output. It
   * needs a command runner that can start the CLI as a child, because ending
   * a run is killing the child being read.
   */
  stopInCircles?: boolean;
}

/**
 * The permission modes under which a print-mode run can write.
 *
 * With the user's settings dropped, no allow rule reaches the run, so
 * `default` and `dontAsk` deny every edit and `plan` blocks them: a writing
 * run handed one of those answers and changes nothing.
 * https://code.claude.com/docs/en/permission-modes
 */
export const WRITING_MODES = ["acceptEdits", "auto", "bypassPermissions"] as const;
export type WritingMode = (typeof WRITING_MODES)[number];

/**
 * What a run may do whatever tools it was handed: read what it works on.
 *
 * A step held to one command still has to see the tree it runs in, and a
 * read-only step may do nothing else, so this list is added to every run that
 * names tools and is the whole of the list for one that may not write.
 */
const READING_TOOLS = ["Read", "Grep", "Glob"] as const;

/** The configured mode, or why it is refused, naming the setting. */
export function writingMode(value: unknown): WritingMode {
  if (typeof value === "string" && (WRITING_MODES as readonly string[]).includes(value)) return value as WritingMode;
  throw new Error(
    `permissionMode is ${JSON.stringify(value ?? "")}, under which a run cannot write: ` +
      `set it to ${WRITING_MODES.map((mode) => `\`${mode}\``).join(", ")}`,
  );
}

/**
 * What keeps a run apart from the operator's own Claude.
 *
 * Without these a ticket run read the operator's personal CLAUDE.md, every
 * skill they had installed, their hooks and plugins, and kept a session and
 * an auto-memory under `~/.claude/projects`. The repository's own settings —
 * `project` and `local` — still load: they belong to the code being worked
 * on, not to the person running amy.
 */
export const ISOLATED = [
  "--setting-sources",
  "project,local",
  "--strict-mcp-config",
  "--no-session-persistence",
] as const;

/** How long a run may take when the config names nothing, as the runner's own default. */
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * How long a child that was asked to stop is given before it is forced.
 *
 * A CLI that ignores SIGTERM must not keep the run alive: the same grace
 * period the codex app-server is closed with, for the same reason.
 */
const KILL_GRACE_MS = 1_000;

/** Starting the CLI as a child, which is what a watched run is ended through. */
type Spawner = NonNullable<CommandRunner["spawn"]>;

/**
 * Lends one skill to a run: a fresh directory whose `.claude/skills/<name>`
 * links to where the skill is installed, for `--add-dir`.
 *
 * Dropping the user setting source drops `~/.claude/skills` with it, so the
 * skill a step was addressed to is handed over by place, and nothing else of
 * the operator's comes along. A skill whose directory is gone is not lent,
 * and the run goes ahead without it.
 */
export function lend(tmpDir: string, skill: { name: string; path: string }): string | undefined {
  // Absolute, since a link is read from where it lies: a relative skill root
  // would otherwise point inside the lent directory and lend nothing.
  const source = path.resolve(skill.path);
  if (!fs.existsSync(path.join(source, "SKILL.md"))) return undefined;

  const root = fs.mkdtempSync(path.join(tmpDir, "amy-claude-skill-"));
  const skills = path.join(root, ".claude", "skills");
  fs.mkdirSync(skills, { recursive: true });
  fs.symlinkSync(source, path.join(skills, skill.name), "dir");
  return root;
}

/**
 * The `claude` CLI, and everything knowable about what a call to it took.
 *
 * `--output-format stream-json` is what makes the run measurable rather than
 * guessed: the result line returns the answer, the token counts, the cost the
 * harness itself worked out and an error status to classify on, and the
 * `rate_limit_event` before it says when the plan refused the turn and when
 * the quota resets. Read while it prints, the same lines also say what each
 * step did, which is how a run going in circles is ended early.
 */
export class ClaudeHarness implements Harness {
  readonly name = "claude";
  /** It is handed a skill by place: a fresh `--add-dir` whose skills link to it. */
  readonly lendsSkill = true;
  /** The operator's own skills, where Claude Code installs them. */
  readonly skillsDirectory = path.join(os.homedir(), ".claude", "skills");

  constructor(
    private readonly runner: CommandRunner,
    private readonly config: ClaudeHarnessConfig = {},
    private readonly tmpDir: string = os.tmpdir(),
  ) {}

  async ask(prompt: string, cwd: string, context: AskContext = {}): Promise<HarnessReply> {
    const lent = context.skill ? lend(this.tmpDir, context.skill) : undefined;
    const args = this.argsFor(context, lent);
    const started = Date.now();
    // Watching is what needs a child: a runner that cannot start one reads the
    // run after it exits, and the mount is where that combination is refused.
    const spawn = this.config.stopInCircles === false ? undefined : this.runner.spawn?.bind(this.runner);

    try {
      if (!spawn) return await this.unwatched(args, prompt, cwd, started);

      const watched = await this.watch(spawn, args, prompt, cwd);
      const parsed = parseRun(watched.stdout, watched.ok, this.config.model ?? "");
      const elapsed = Date.now() - started;
      // A refused turn settles it before anything else is read: another child
      // started over the same quota is the failure the envelope warns about.
      if (!watched.finding || parsed.outcome === "rate-limited") {
        return this.reply(parsed, elapsed, watched.stderr, watched.tokens);
      }
      return this.circled(parsed, watched.finding, watched.tokens, elapsed, watched.stderr);
    } finally {
      if (lent) fs.rmSync(lent, { recursive: true, force: true });
    }
  }

  /** Reads the run after it exits, which is all a runner with no child can do. */
  private async unwatched(args: string[], prompt: string, cwd: string, started: number): Promise<HarnessReply> {
    const result = await this.runner.run("claude", args, {
      cwd,
      stdin: prompt,
      timeoutMs: this.config.timeoutMs,
    });
    return this.reply(parseRun(result.stdout, result.ok, this.config.model ?? ""), Date.now() - started, result.stderr);
  }

  /** The command line, which is the contract that survives either side changing. */
  private argsFor(context: AskContext, lent: string | undefined): string[] {
    const args: string[] = [];
    if (this.config.model) {
      args.push("--model", this.config.model);
    }
    const held = this.held(context);
    if (held) {
      // dontAsk denies every tool that was not pre-approved, so the list is the
      // whole of what the run may do. A read-only run keeps the stricter plan
      // mode and names only what reads, whatever list it was handed.
      args.push("--permission-mode", context.readOnly ? "plan" : "dontAsk");
      const writing = context.readOnly && process.env.SF_FALSIFIER !== "claude_passes_writing_tools_under_read_only";
      args.push("--allowedTools", ...(writing ? READING_TOOLS : [...new Set([...READING_TOOLS, ...held])]));
    } else {
      // Plan mode reads and does not edit or run anything, enforced by the CLI.
      // A mode is always passed: with no mode a print-mode run may not write.
      args.push("--permission-mode", context.readOnly ? "plan" : (this.config.permissionMode ?? "acceptEdits"));
    }
    args.push(...ISOLATED);
    if (lent) args.push("--add-dir", lent);
    args.push("--output-format", "stream-json", "--verbose", "-p");
    return args;
  }

  /**
   * The tools the run is held to, or undefined when it was handed no list.
   *
   * A name that is only space says nothing, and a list of nothing but those is
   * no list: the run is the one it would have been without one.
   */
  private held(context: AskContext): readonly string[] | undefined {
    // The mutation check:proofs plants for A7, which must be read as a list.
    if (process.env.SF_FALSIFIER === "treat_empty_tools_as_restricted") return context.tools;
    if (process.env.SF_FALSIFIER === "claude_ignores_tools_flag") return undefined;
    const named = context.tools?.map((tool) => tool.trim()).filter((tool) => tool.length > 0);
    return named?.length ? named : undefined;
  }

  /**
   * Runs the CLI as a child, reading each line as it arrives.
   *
   * The whole stream is kept, so a run that gives no sign is accounted for
   * exactly as it would be unread. A step that gives one ends the child where
   * it stands: what the run has to say is already in the stream.
   */
  private watch(spawn: Spawner, args: string[], prompt: string, cwd: string): Promise<Watched> {
    const child = spawn("claude", args, { cwd });
    const steps = new WatchedSteps();
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let stdout = "";
    let stderr = "";
    let buffer = "";
    let finding: StepFinding | undefined;

    return new Promise((resolve) => {
      let settled = false;
      let closed = false;
      let asked = false;
      let forced: NodeJS.Timeout | undefined;
      let last: NodeJS.Timeout | undefined;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ stdout, ok, stderr, finding, tokens: steps.tokens });
      };
      // Asking once and forcing once: a child that ignores the ask is killed
      // after the grace period rather than left to the run's whole timeout.
      const stop = () => {
        if (asked) return;
        asked = true;
        child.kill();
        forced = setTimeout(() => {
          if (!closed) child.kill("SIGKILL");
        }, KILL_GRACE_MS);
        // A child that survives even that is not waited on for the run's whole
        // timeout: the run is accounted for and the process is left to exit.
        last = setTimeout(() => {
          // Nothing confirmed the child is gone. The run is still accounted
          // for — waiting forever would hang the workflow — and it says so,
          // because an unconfirmed stop is a fact about the run.
          if (!closed) stderr += "\nclaude did not confirm it stopped after SIGKILL";
          finish(false);
        }, KILL_GRACE_MS * 3);
        forced.unref?.();
        last.unref?.();
      };
      // Given up on, the run is not accounted for yet: it is accounted for
      // when the child is gone, so nothing starts from an answer while the
      // process it left behind is still running.
      const timer = setTimeout(() => {
        // The runner's own words for a command it had to stop, so a watched
        // run that never answered is accounted for like an unread one.
        stderr += `\nclaude timed out after ${timeoutMs}ms`;
        stop();
      }, timeoutMs);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (settled) return;
        stdout += chunk;
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const found = steps.feed(line);
          if (!found || finding) continue;
          finding = found;
          stop();
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (settled) return;
        stderr += chunk;
      });
      child.on("error", (error) => {
        stderr += `\ncould not start claude: ${error.message}`;
        finish(false);
      });
      child.on("close", (code) => {
        closed = true;
        if (forced) clearTimeout(forced);
        if (last) clearTimeout(last);
        if (buffer.trim()) {
          const found = steps.feed(buffer);
          finding ??= found;
        }
        // A run that was asked to stop did not finish whatever it exited
        // with, and its account says so.
        finish(asked ? false : code === 0);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(prompt);
    });
  }

  /**
   * A run ended in circles: failed, naming the sign and the call it repeated.
   *
   * A child stopped for going in circles may still print its result on the way
   * down, and that envelope is the account of the whole run — what was spent
   * and what it cost. Without one, the messages' own usage is what the run is
   * charged and no cost is invented: a table applied to a plan nobody finished
   * spends a number against the budget that no provider ever asked for.
   */
  private circled(
    parsed: ParsedRun,
    found: StepFinding,
    tokens: AgentRun["tokens"],
    elapsedMs: number,
    stderr: string,
  ): HarnessReply {
    const reported = parsed.tokens ?? tokens;

    return {
      text: found.message,
      run: {
        outcome: "failed",
        harness: this.name,
        model: parsed.model,
        ...(reported === undefined ? {} : { tokens: reported }),
        ...(parsed.costUsd === undefined
          ? { costSource: "unknown" as const }
          : { costUsd: parsed.costUsd, costSource: parsed.costSource }),
        durationMs: elapsedMs,
        output: [found.message, stderr].filter(Boolean).join("\n").trim(),
      },
    };
  }

  private reply(parsed: ParsedRun, elapsedMs: number, stderr: string, watched?: AgentRun["tokens"]): HarnessReply {
    return { text: parsed.text, run: this.account(parsed, elapsedMs, stderr, watched) };
  }

  /**
   * Turns a parsed run into the account the engine logs and the budget spends.
   *
   * A cost the harness reported wins, because it knows the plan and the
   * discounts. Failing that, the vendored table computes one and says so. A
   * model the table has never heard of leaves the cost absent rather than
   * inventing a rate to spend against a ceiling.
   */
  private account(parsed: ParsedRun, elapsedMs: number, stderr: string, watched?: AgentRun["tokens"]): AgentRun {
    let costUsd = parsed.costUsd;
    let costSource = parsed.costSource;
    // A run that never printed its result was still charged what its messages
    // reported; a result envelope is the account of the whole run, so when it
    // is there the messages' own usage is not added on top of it.
    const tokens = parsed.tokens ?? watched;

    // Only a reported cost or a completed run's tokens are worked out against
    // a table: a run ended before its result has no cost anybody charged.
    if (costUsd === undefined && parsed.tokens) {
      const spec = specFor(parsed.model);
      if (spec) {
        costUsd = costOf(spec, parsed.tokens);
        costSource = "computed";
      }
    }

    return {
      outcome: parsed.outcome,
      harness: this.name,
      model: parsed.model,
      tokens,
      costUsd,
      costSource,
      durationMs: parsed.durationMs ?? elapsedMs,
      ...(parsed.retryAfterMs === undefined ? {} : { retryAfterMs: parsed.retryAfterMs }),
      output: [parsed.text, stderr].filter(Boolean).join("\n").trim(),
    };
  }
}

/** What a watched run left behind: the stream, how it ended, and what it found. */
interface Watched {
  readonly stdout: string;
  readonly ok: boolean;
  readonly stderr: string;
  readonly finding?: StepFinding;
  readonly tokens?: AgentRun["tokens"];
}

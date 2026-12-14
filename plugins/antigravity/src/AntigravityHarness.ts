import type {
  AgentOutcome,
  AgentRun,
  AskContext,
  CommandRunner,
  Harness,
  HarnessReply,
  TokenUsage,
} from "@amykit/core";
import { costOf, specFor } from "@amykit/model-specs";
import { existsSync } from "node:fs";
import path from "node:path";

export interface AntigravityHarnessConfig {
  model?: string;
  effort?: string;
  timeoutMs?: number;
  sandbox?: boolean;
}

interface AgyUsage {
  input_tokens?: number;
  output_tokens?: number;
  thinking_tokens?: number;
  cache_read_tokens?: number;
  total_tokens?: number;
}

interface AgyResult {
  conversation_id?: string;
  status?: string;
  response?: string;
  error?: string;
  duration_seconds?: number;
  num_turns?: number;
  usage?: AgyUsage;
  finished_reason?: string;
}

interface AgyStreamEvent {
  event?: string;
  result?: AgyResult;
  step_update?: {
    text_delta?: string;
    usage?: AgyUsage;
  };
}

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const RATE_LIMIT_RE = /rate[\s_-]?limit|resource_exhausted|quota[\s_-]?exceeded|\b429\b/i;

/** Runs one Antigravity CLI (`agy`) turn over its `stream-json` NDJSON output. */
export class AntigravityHarness implements Harness {
  readonly name = "antigravity";
  readonly lendsSkill = true;
  readonly #runner: CommandRunner;
  readonly #config: AntigravityHarnessConfig;

  constructor(runner: CommandRunner, config: AntigravityHarnessConfig = {}) {
    this.#runner = runner;
    this.#config = config;
  }

  async ask(prompt: string, cwd: string, context?: AskContext): Promise<HarnessReply> {
    const model = this.#config.model ?? "";
    const skill = context?.skill;
    if (skill && !existsSync(path.join(skill.path, "SKILL.md"))) {
      const message = `skill ${skill.name} at ${skill.path} has no SKILL.md`;
      return {
        text: message,
        run: {
          outcome: "failed",
          harness: this.name,
          model,
          costSource: "unknown",
          durationMs: 0,
          output: message,
        },
      };
    }

    const readOnly = Boolean(context?.readOnly);
    // `agy` has a mode and nothing finer: no flag names the tools a run may
    // use, so a run held to one is refused before it starts. A blank name or
    // an empty list says nothing, and the run is the one it always was.
    const named = context?.tools?.map((tool) => tool.trim()).filter((tool) => tool.length > 0);
    const held = process.env.SF_FALSIFIER === "antigravity_runs_when_handed_tools" ? undefined : named;
    if (held?.length) {
      const message =
        "agy has no flag for a tool list, so it cannot hold a run to a tool list and does not take a step that names tools";
      return {
        text: "",
        run: { outcome: "failed", harness: this.name, model, costSource: "unknown", durationMs: 0, output: message },
      };
    }
    const timeoutMs = this.#config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const args = this.#buildArgs(prompt, readOnly, timeoutMs, skill?.path);

    const startedAt = Date.now();
    const runResult = await this.#runner.run("agy", args, { cwd, timeoutMs });
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    const parsed = parseStream(runResult.stdout);

    if (parsed.result) {
      return replyFromResult(
        parsed.result,
        this.name,
        model,
        runResult.stderr,
        elapsedMs,
      );
    }

    const fallbackText =
      parsed.deltas.trim() || runResult.stderr.trim() || runResult.stdout.trim();
    if (!runResult.ok) {
      const text = fallbackText || `agy exited with code ${String(runResult.exitCode)}`;
      return {
        text,
        run: {
          outcome: classifyFailure(text),
          harness: this.name,
          model,
          costSource: "unknown",
          durationMs: elapsedMs,
          output: text,
        },
      };
    }
    return {
      text: fallbackText,
      run: {
        outcome: "completed",
        harness: this.name,
        model,
        costSource: "unknown",
        durationMs: elapsedMs,
        output: fallbackText,
      },
    };
  }

  #buildArgs(
    prompt: string,
    readOnly: boolean,
    timeoutMs: number,
    skillPath?: string,
  ): string[] {
    const args = ["-p", prompt, "--output-format", "stream-json"];
    if (readOnly) {
      args.push("--mode", "plan");
    } else {
      args.push("--mode", "auto", "--dangerously-skip-permissions");
    }
    if (skillPath) {
      args.push("--add-dir", skillPath);
    } else {
      args.push("--disable-slash-commands");
    }
    if (this.#config.model) {
      args.push("--model", this.#config.model);
    }
    if (this.#config.effort) {
      args.push("--effort", this.#config.effort);
    }
    if (this.#config.sandbox) {
      args.push("--sandbox");
    }
    if (timeoutMs > 0) {
      args.push("--print-timeout", `${Math.ceil(timeoutMs / 1000)}s`);
    }
    return args;
  }
}

function parseStream(stdout: string): { result?: AgyResult; deltas: string } {
  let result: AgyResult | undefined;
  let deltas = "";

  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line) as AgyStreamEvent;
      if (event.event === "result" && event.result) {
        result = event.result;
      } else if (event.event === "step_update" && event.step_update?.text_delta) {
        deltas += event.step_update.text_delta;
      }
    } catch {
      // Ignore non-JSON log lines interleaved on stdout.
    }
  }
  return { result, deltas };
}

function resolveDurationMs(result: AgyResult, elapsedMs: number): number {
  return typeof result.duration_seconds === "number" && Number.isFinite(result.duration_seconds)
    ? Math.round(result.duration_seconds * 1000)
    : elapsedMs;
}

function isResultError(result: AgyResult): boolean {
  return result.status?.toUpperCase() === "ERROR"
    || Boolean(result.error)
    || result.finished_reason === "error";
}

function replyFromResult(
  result: AgyResult,
  harness: string,
  model: string,
  stderr: string,
  elapsedMs: number,
): HarnessReply {
  const tokens = normalizeUsage(result.usage);
  const durationMs = resolveDurationMs(result, elapsedMs);
  const costUsd = computeCost(model, tokens);
  const costSource = costUsd !== undefined ? "computed" : "unknown";
  const isError = isResultError(result);
  const text = (isError
    ? (result.error || result.response || stderr || "agy error")
    : (result.response ?? "")).trim();

  const run: AgentRun = {
    outcome: isError ? classifyFailure(text) : "completed",
    harness,
    model,
    costSource,
    durationMs,
    output: text,
    ...(tokens ? { tokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };

  return { text, run };
}

function normalizeUsage(usage: AgyUsage | undefined): TokenUsage | undefined {
  if (!usage) return undefined;
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cache_read_tokens ?? 0;
  if (input === 0 && output === 0 && cacheRead === 0) return undefined;
  return {
    input,
    output,
    cacheRead,
    cacheWrite: 0,
  };
}

function computeCost(model: string, tokens: TokenUsage | undefined): number | undefined {
  if (!model || !tokens) return undefined;
  const spec = specFor(model);
  if (!spec) return undefined;
  return costOf(spec, tokens);
}

function classifyFailure(message: string): AgentOutcome {
  if (RATE_LIMIT_RE.test(message)) return "rate-limited";
  return "failed";
}

import { CircleCall, CirclesSign, CirclesState, circlesMessage, noteStep } from "@amykit/agent-kit";
import type { TokenUsage } from "@amykit/core";
import { ClaudeEnvelope, tokensOf } from "./envelope.js";

/** What a step found: the sign it gave, and the sentence a run ends with. */
export interface StepFinding {
  readonly sign: CirclesSign;
  readonly message: string;
}

interface WaitingStep {
  readonly ids: string[];
  readonly calls: Map<string, CircleCall>;
  readonly done: Set<string>;
}

/**
 * Reads a `stream-json` run while it is still printing.
 *
 * A step is one assistant message and the calls it made: it completes when
 * every `tool_use` in it has its `tool_result` by id. A subagent's lines carry
 * a `parent_tool_use_id` and never join the main run's steps, and usage is
 * kept once per message id, because the CLI repeats it on every line of that
 * message.
 */
export class WatchedSteps {
  private state: CirclesState | undefined;
  private turn = 0;
  private readonly waiting = new Map<string, WaitingStep>();
  private readonly holders = new Map<string, string>();
  private readonly charged = new Map<string, TokenUsage>();

  /** Feeds one line; a step that completes says what it found, if anything. */
  feed(line: string): StepFinding | undefined {
    const event = eventOf(line);
    if (!event) return undefined;
    // A subagent's lines say which call spawned them: they are its work, not
    // this run's, and mixing them would make one step of two runs.
    if (event.parent_tool_use_id !== undefined && event.parent_tool_use_id !== null) return undefined;
    if (event.type === "assistant") return this.step(event);
    if (event.type === "user") return this.results(event);

    return undefined;
  }

  /** The tokens of every assistant message read so far, one per message id. */
  get tokens(): TokenUsage | undefined {
    if (this.charged.size === 0) return undefined;

    const sum = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let oneHour: number | undefined;
    for (const usage of this.charged.values()) {
      sum.input += usage.input;
      sum.output += usage.output;
      sum.cacheRead += usage.cacheRead;
      sum.cacheWrite += usage.cacheWrite;
      if (usage.cacheWrite1h !== undefined) oneHour = (oneHour ?? 0) + usage.cacheWrite1h;
    }

    return { ...sum, ...(oneHour === undefined ? {} : { cacheWrite1h: oneHour }) };
  }

  /** Remembers a message's calls, and the sign the step gave if it already has. */
  private step(event: Record<string, unknown>): StepFinding | undefined {
    const message = recordOf(event.message);
    const id = typeof message?.id === "string" ? message.id : undefined;
    if (!id) return undefined;

    this.charge(id, message?.usage);
    const uses = blocksOf(message?.content).filter((block) => block.type === "tool_use");
    if (uses.length === 0) return undefined;

    const step: WaitingStep = { ids: [], calls: new Map(), done: new Set() };
    for (const use of uses) {
      const useId = typeof use.id === "string" ? use.id : undefined;
      if (!useId) continue;
      step.ids.push(useId);
      step.calls.set(useId, { tool: String(use.name ?? "tool"), input: use.input, result: "" });
      this.holders.set(useId, id);
    }
    this.waiting.set(id, step);

    // A result that arrived before its call, which is not how the CLI prints
    // but is how a stream read from two places can arrive.
    return this.settle(id);
  }

  /** Attaches the results a user line carries, and settles what they complete. */
  private results(event: Record<string, unknown>): StepFinding | undefined {
    const blocks = blocksOf(recordOf(event.message)?.content).filter((block) => block.type === "tool_result");
    const settle = new Set<string>();

    for (const block of blocks) {
      const useId = typeof block.tool_use_id === "string" ? block.tool_use_id : undefined;
      const holder = useId === undefined ? undefined : this.holders.get(useId);
      const step = holder === undefined ? undefined : this.waiting.get(holder);
      const call = useId === undefined ? undefined : step?.calls.get(useId);
      if (!useId || !holder || !step || !call) continue;

      step.calls.set(useId, { ...call, result: textOf(block.content), failed: block.is_error === true });
      step.done.add(useId);
      this.holders.delete(useId);
      settle.add(holder);
    }

    for (const holder of settle) {
      const found = this.settle(holder);
      if (found) return found;
    }

    return undefined;
  }

  /** Notes a step whose calls all have their results, and says what repeats. */
  private settle(holder: string): StepFinding | undefined {
    const step = this.waiting.get(holder);
    if (!step || step.done.size < step.ids.length || step.ids.length === 0) return undefined;
    this.waiting.delete(holder);

    const calls = step.ids.flatMap((useId) => {
      const call = step.calls.get(useId);
      return call === undefined ? [] : [call];
    });
    this.turn += 1;
    const noted = noteStep(this.state, this.turn, calls);
    this.state = noted.state;
    const last = noted.state.steps[noted.state.steps.length - 1];
    if (!noted.sign || !last) return undefined;

    return { sign: noted.sign, message: circlesMessage(noted.sign, last) };
  }

  /** Keeps one message's usage, once: the CLI repeats it on every line. */
  private charge(id: string, usage: unknown): void {
    if (this.charged.has(id) || !recordOf(usage)) return;
    const tokens = tokensOf({ usage } as ClaudeEnvelope);
    if (tokens) this.charged.set(id, tokens);
  }
}

function eventOf(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return undefined;

  try {
    return recordOf(JSON.parse(trimmed));
  } catch {
    return undefined;
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function blocksOf(content: unknown): Record<string, unknown>[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) => {
    const one = recordOf(block);
    return one === undefined ? [] : [one];
  });
}

/** What a tool_result carried, as text: a string, or the text blocks it holds. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return blocksOf(content)
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text))
    .join("\n");
}

import { createHash } from "node:crypto";
import { CircleCall, CirclesSign, CirclesState, canonical, circlesMessage, noteStep } from "@amykit/agent-kit";
import type { TokenUsage } from "@amykit/core";
import { ClaudeEnvelope, tokensOf } from "./envelope.js";

/** What a step found: the sign it gave, and the sentence a run ends with. */
export interface StepFinding {
  readonly sign: CirclesSign;
  readonly message: string;
}

/** How many results read before their call are kept, so a stray line cannot grow the read. */
const EARLY_LIMIT = 64;

interface WaitingStep {
  readonly ids: string[];
  readonly calls: Map<string, CircleCall>;
  readonly done: Set<string>;
}

/**
 * Reads a `stream-json` run while it is still printing.
 *
 * A step is one assistant message and the calls it made: it completes when
 * every `tool_use` of that message has its `tool_result` by id.
 *
 * The boundary is the protocol's, not a guess: the CLI prints a message once,
 * carrying every call it made, and the `tool_result` lines come after it —
 * one message is one API response, so it cannot be answered and then grow
 * another call (`docs/design/a-run-that-goes-in-circles-stops.md`, S11; the
 * recorded boundary is `.software-factory/evidence/circles/stream-two-calls.jsonl`,
 * one assistant event with two calls and one user event with both results —
 * synthetic, shaped after the captured stream, and the only ordering the
 * supported protocol emits: see that directory's `README.md`). Merging events
 * that share a message id is kept anyway, because a stream relayed through a
 * proxy can split and reorder lines, and a split costs nothing to read.
 *
 * A subagent's lines carry a `parent_tool_use_id` and never join the main
 * run's steps, and usage is kept once per message id, because the CLI repeats
 * it on every line of that message.
 */
export class WatchedSteps {
  private state: CirclesState | undefined;
  private turn = 0;
  private readonly waiting = new Map<string, WaitingStep>();
  private readonly holders = new Map<string, string>();
  private readonly charged = new Map<string, TokenUsage>();
  /** Messages already counted as steps: a line repeated after that is the same step. */
  private readonly settled = new Set<string>();
  /** Results read before their call, kept by tool_use_id until it arrives. */
  private readonly early = new Map<string, { text: string; comparable: boolean; failed: boolean }>();
  /** Every call already answered, so a result printed again is never kept. */
  private readonly answered = new Set<string>();

  /** Feeds one line; a step that completes says what it found, if anything. */
  feed(line: string): StepFinding | undefined {
    const event = eventOf(line);
    if (!event) return undefined;
    // Every assistant message is charged, whoever it belongs to: a subagent's
    // tokens were spent by this run, and the main message's usage is never
    // the whole of what it cost. One message id is one charge, so a line that
    // repeats another's usage — which the CLI does — adds nothing.
    const message = recordOf(event.message);
    const id = typeof message?.id === "string" ? message.id : undefined;
    if (event.type === "assistant" && id !== undefined) this.charge(id, message?.usage);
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

    const uses = blocksOf(message?.content).filter((block) => block.type === "tool_use");
    if (uses.length === 0) return undefined;
    // A message already counted is not a second step: the CLI prints its
    // blocks as it fills the message in, so its id is the step's identity.
    if (this.settled.has(id)) return undefined;

    // The same message may arrive more than once, each event carrying the
    // blocks produced so far: they join the step already waiting, and a call
    // whose id is known is never added twice.
    const step: WaitingStep = this.waiting.get(id) ?? { ids: [], calls: new Map(), done: new Set() };
    for (const use of uses) this.add(step, id, use);
    this.waiting.set(id, step);

    return this.settle(id);
  }

  /** Adds one call to a waiting step, answered already if its result came first. */
  private add(step: WaitingStep, id: string, use: Record<string, unknown>): void {
    const useId = typeof use.id === "string" ? use.id : undefined;
    if (!useId || step.calls.has(useId)) return;

    const call: CircleCall = { tool: String(use.name ?? "tool"), input: use.input, result: "" };
    const early = this.early.get(useId);
    step.ids.push(useId);
    if (early === undefined) {
      step.calls.set(useId, call);
      this.holders.set(useId, id);
      return;
    }

    step.calls.set(useId, { ...call, ...answerOf(early) });
    step.done.add(useId);
    this.answered.add(useId);
    this.early.delete(useId);
  }

  /** Attaches the results a user line carries, and settles what they complete. */
  private results(event: Record<string, unknown>): StepFinding | undefined {
    const blocks = blocksOf(recordOf(event.message)?.content).filter((block) => block.type === "tool_result");
    const settle = new Set<string>();

    for (const block of blocks) {
      const useId = typeof block.tool_use_id === "string" ? block.tool_use_id : undefined;
      if (!useId) continue;
      const holder = this.attach(useId, block);
      if (holder !== undefined) settle.add(holder);
    }

    for (const holder of settle) {
      const found = this.settle(holder);
      if (found) return found;
    }

    return undefined;
  }

  /**
   * Attaches one result to the call it answers, and names the step it settles.
   *
   * A result that arrived before its call — not how the CLI prints, but how a
   * stream read from two places can arrive — is kept until the call is read.
   */
  private attach(useId: string, block: Record<string, unknown>): string | undefined {
    const holder = this.holders.get(useId);
    const step = holder === undefined ? undefined : this.waiting.get(holder);
    const call = step?.calls.get(useId);
    if (holder === undefined || step === undefined || call === undefined) {
      this.rememberEarly(useId, block);
      return undefined;
    }

    step.calls.set(useId, { ...call, ...answerOf({ ...textOf(block.content), failed: block.is_error === true }) });
    step.done.add(useId);
    this.answered.add(useId);
    this.holders.delete(useId);
    return holder;
  }

  /** Notes a step whose calls all have their results, and says what repeats. */
  private settle(holder: string): StepFinding | undefined {
    const step = this.waiting.get(holder);
    if (!step || step.done.size < step.ids.length || step.ids.length === 0) return undefined;
    this.waiting.delete(holder);
    this.settled.add(holder);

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

  /**
   * Keeps a result until the call it answers is read.
   *
   * Only a call nobody has answered yet is kept: a result printed again for a
   * call already settled is the same answer to the same call, and keeping it
   * would let a long run's repeats crowd out one that genuinely came first.
   */
  private rememberEarly(useId: string, block: Record<string, unknown>): void {
    if (this.answered.has(useId) || this.early.has(useId) || this.early.size >= EARLY_LIMIT) return;
    this.early.set(useId, { ...textOf(block.content), failed: block.is_error === true });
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

/** The fields a result adds to its call: what came back, and whether it can be compared. */
function answerOf(result: { text: string; comparable: boolean; failed?: boolean }): Partial<CircleCall> {
  return {
    result: result.text,
    ...(result.failed === undefined ? {} : { failed: result.failed }),
    ...(result.comparable ? {} : { comparable: false }),
  };
}

/** What a tool_result is remembered by, and whether it can be compared at all. */
interface ResultIdentity {
  readonly text: string;
  readonly comparable: boolean;
}

/**
 * What a tool_result carried: a string, or the blocks it holds.
 *
 * A picture or a document is an answer like any other, so it is remembered by
 * a fingerprint of its payload rather than dropped: two screenshots that
 * differ are two answers. A block this reader has no rule for is not
 * comparable, and the detector is told so rather than handed an empty string
 * that would read as the same answer twice.
 */
function textOf(content: unknown): ResultIdentity {
  if (typeof content === "string") return { text: content, comparable: true };

  const blocks = blocksOf(content);
  if (blocks.length === 0) {
    const text = JSON.stringify(content ?? null);
    return { text: text === undefined ? "null" : text, comparable: false };
  }

  const parts = blocks.map(blockIdentity);
  return { text: parts.map((part) => part.text).join("\n"), comparable: parts.every((part) => part.comparable) };
}

/** One block of a result, remembered by what it holds. */
function blockIdentity(block: Record<string, unknown>): ResultIdentity {
  const type = typeof block.type === "string" ? block.type : "unknown";
  if (type === "text" && typeof block.text === "string") return { text: block.text, comparable: true };
  if (type === "image" || type === "document" || type === "resource") {
    return { text: `${type}:${fingerprint(block)}`, comparable: true };
  }

  return { text: `${type}:${fingerprint(block)}`, comparable: false };
}

/** A payload written short and the same way every time, so it can be compared. */
function fingerprint(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex").slice(0, 32);
}


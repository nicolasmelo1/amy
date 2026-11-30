/**
 * A run that goes in circles stops (docs/design/a-run-that-goes-in-circles-stops.md).
 * A step is one assistant message and the calls it made. The thresholds are the
 * ones agentes.chat tuned: one identical retry is normal, three is a loop. With
 * no judge, a call repeats only when its result repeats too, so a number that
 * moved is progress.
 */
export const CIRCLES = { sameCall: 3, sameError: 3, failing: 4, nothingNew: 5, window: 8 } as const;

export type CirclesSign = "same_call" | "same_error" | "failing" | "nothing_new";

/** One call a step made: the tool, its input, and what came back. */
export interface CircleCall {
  readonly tool: string;
  readonly input?: unknown;
  readonly result: string;
  readonly failed?: boolean;
  /**
   * Whether the result can be compared with another at all.
   *
   * A harness that reads a payload it has no rule for — a block type it does
   * not know — says so with false, and two of those are never the same
   * answer: a run is not ended over something nobody could read.
   */
  readonly comparable?: boolean;
}

/** One step as remembered: what repeats, and how a failure names it. */
export interface CircleStep {
  readonly turn: number;
  readonly call: string;
  readonly outcomes: readonly string[];
  readonly error?: string;
  readonly allFailed: boolean;
  readonly stale: boolean;
  readonly label: string;
}

/** The steps a run has been seen taking, newest last. */
export interface CirclesState {
  readonly steps: readonly CircleStep[];
}

export interface Noted {
  readonly state: CirclesState;
  readonly sign: CirclesSign | null;
}

/** Remembers one step and says what it repeats, if anything. */
export function noteStep(
  state: CirclesState | undefined,
  turn: number,
  calls: readonly CircleCall[],
): Noted {
  const before = state?.steps ?? [];
  // Only what will still be remembered once this step is added counts as
  // something the run already had: an answer that is about to fall out of the
  // window is one the run is seeing fresh.
  const kept = before.slice(-(CIRCLES.window - 1));
  const seen = new Set(kept.flatMap((step) => step.outcomes));
  const outcomes = calls.map((call, index) => remembered(call, turn, index));
  // An error is remembered by its message alone: the same error from another
  // call is still the run failing the same way, which is `same_error`'s point.
  const failed = calls.filter((call) => call.failed === true).map((call) => print(call.result));
  const step: CircleStep = {
    turn,
    call: identityOf(calls),
    outcomes,
    ...(failed.length === 0 ? {} : { error: print([...failed].sort().join("\n")) }),
    allFailed: calls.length > 0 && failed.length === calls.length,
    stale: outcomes.length > 0 && outcomes.every((outcome) => seen.has(outcome)),
    label: calls.map(named).join(", "),
  };
  const steps = [...before, step].slice(-CIRCLES.window);

  return { state: { steps }, sign: signOf(steps) };
}

/** What a run reads when it is ended in circles: the sign, and the call it repeated. */
export function circlesMessage(sign: CirclesSign, step: CircleStep): string {
  return `stopped in circles (${sign}): ${CIRCLES_SAID[sign]}: ${step.label}`;
}

const CIRCLES_SAID: Record<CirclesSign, string> = {
  same_call: `the same call with the same result, ${CIRCLES.sameCall} times in a row`,
  same_error: `the same error, ${CIRCLES.sameError} times`,
  failing: `${CIRCLES.failing} steps in a row whose calls all failed`,
  nothing_new: `${CIRCLES.nothingNew} steps in a row that only repeated earlier calls and got the same back`,
};

/**
 * The sign this step gives, read off the steps remembered.
 *
 * A retry is normal where one thing was flaky, so each rule needs the run to
 * have kept doing it: the same call and the same answer three times, the same
 * error three times, four steps whose calls all failed, or five that only went
 * back over what the run already had.
 */
function signOf(steps: readonly CircleStep[]): CirclesSign | null {
  const last = steps[steps.length - 1];
  if (!last) return null;

  const tail = (count: number) => (steps.length >= count ? steps.slice(-count) : null);

  if (tail(CIRCLES.sameCall)?.every((step) => step.call === last.call && same(step.outcomes, last.outcomes))) {
    return "same_call";
  }
  // The same error three times inside the window, whether or not anything
  // succeeded between them: a run that meets the same failure again and again
  // is going nowhere, however it got there.
  if (
    last.error !== undefined &&
    steps.filter((step) => step.error === last.error).length >= CIRCLES.sameError
  ) {
    return "same_error";
  }
  if (tail(CIRCLES.failing)?.every((step) => step.allFailed)) return "failing";
  if (tail(CIRCLES.nothingNew)?.every((step) => step.stale)) return "nothing_new";

  return null;
}

function same(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((value, index) => value === other[index]);
}

/** A result as compared: spacing does not count, and a number that moved does. */
function spacing(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * What a call is remembered by besides its answer: its tool and its input.
 *
 * An input is the request, so nothing about it is normalised: two commands
 * apart by one space are two commands to the shell. Only the order an object
 * wrote its keys in is levelled, because that is spelling rather than meaning.
 */
function identityOf(calls: readonly CircleCall[]): string {
  return calls.map((call) => `${call.tool}\u0000${canonical(call.input ?? null)}`).join("\u0001");
}

/** A result as compared: what came back, with spacing levelled. */
function print(text: string): string {
  return spacing(text);
}

/**
 * What an outcome is remembered by: the call that asked, and what came back.
 *
 * A result alone is not an outcome. Editing one file and then another, both
 * answering "Success", is a run working through a list; only the same call
 * answering the same thing is the run going back over what it had. The three
 * parts are written as one JSON array, so no value can be spelled to look like
 * a separator.
 *
 * A result nobody can read is remembered by its place instead: it never
 * equals another, so it neither repeats a call nor counts as something the
 * run already had.
 */
function remembered(call: CircleCall, turn: number, index: number): string {
  if (call.comparable === false) return `\u0002opaque:${turn}:${index}`;
  return JSON.stringify([call.tool, canonical(call.input ?? null), print(call.result)]);
}

/** A value written the same way every time, whatever order its keys came in. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;

  const entries = Object.entries(value as Record<string, unknown>).sort(([one], [other]) =>
    one < other ? -1 : one > other ? 1 : 0,
  );

  return `{${entries.map(([key, one]) => `${JSON.stringify(key)}:${canonical(one)}`).join(",")}}`;
}

/** How the failure names the calls it was repeating. */
function named(call: CircleCall): string {
  const input = canonical(call.input ?? null);
  return `${call.tool}(${input.length > 80 ? `${input.slice(0, 80)}...` : input})`;
}

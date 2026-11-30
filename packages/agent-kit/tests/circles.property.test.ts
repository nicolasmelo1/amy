import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CircleCall, CirclesSign, CirclesState, noteStep } from "../src/circles.js";

/**
 * The mutations these properties must reject.
 *
 * `results_ignored_for_same_call` is the detector that decides a call repeated
 * from its tool and input alone, so a poll whose answer moves is ended.
 * `digits_normalised_away` is the one that compares results with numbers
 * stripped, so `10%` and `20%` read as the same answer and a run that is
 * making progress is ended.
 */
const IGNORES_RESULTS = "results_ignored_for_same_call";
const NORMALISES_DIGITS = "digits_normalised_away";
const planted = process.env.SF_FALSIFIER ?? "";

/** Reads the steps, or the run the falsifier names. */
function detect(state: CirclesState | undefined, turn: number, calls: readonly CircleCall[]) {
  if (planted === IGNORES_RESULTS) {
    return noteStep(state, turn, calls.map((call) => ({ ...call, result: "" })));
  }
  if (planted === NORMALISES_DIGITS) {
    return noteStep(state, turn, calls.map((call) => ({ ...call, result: call.result.replace(/\d+/g, "#") })));
  }
  return noteStep(state, turn, calls);
}

/** Every step fed in order, with the sign each one gave. */
function walk(steps: readonly CircleCall[][]): (CirclesSign | null)[] {
  let state: CirclesState | undefined;
  return steps.map((calls, index) => {
    const noted = detect(state, index + 1, calls);
    state = noted.state;
    return noted.sign;
  });
}

/** What one step's results are remembered by, with the numbers left in. */
function remembered(result: string): string {
  const state = noteStep(undefined, 1, [{ tool: "Read", input: { one: true }, result }]).state;
  return (state.steps[0]?.outcomes ?? []).join("|");
}

describe("a run whose steps are all new", () => {
  it("is never said to repeat calls that change something", () => {
    // The same call over and over, each answering with a number that has never
    // been seen, beside steps whose call is new: a run polling something that
    // moves, or working through a list, which is not stuck.
    const tools = fc.constantFrom("Read", "Bash");
    const calls = fc.tuple(
      fc.array(fc.tuple(tools, fc.integer({ min: 1, max: 4 })), { maxLength: 6 }),
      fc.integer({ min: 0, max: 1_000 }),
    );

    fc.assert(
      fc.property(calls, ([made, seed]) => {
        const polling: CircleCall[] = [{ tool: "Bash", input: { command: "curl /progress" }, result: "" }];
        const generated: CircleCall[][] = made.map(([tool, which]) => [{ tool, input: { which }, result: "" }]);
        const steps = [polling, polling, polling, ...generated].map((calls, index) =>
          calls.map((call) => ({ ...call, result: `answer ${seed + index}` })),
        );

        const signs = walk(steps);
        expect(signs).not.toContain("same_call");
        expect(signs).not.toContain("nothing_new");
      }),
      { numRuns: 200 },
    );
  });
});

describe("a result as compared", () => {
  it("ignores spacing, hears a changed digit, and forgets what is older than eight steps", () => {
    const text = fc.string({ minLength: 1, maxLength: 20 });

    // Spacing never makes two results differ: the same answer wrapped and
    // broken differently is the same answer.
    fc.assert(
      fc.property(text, (value) => {
        const wrapped = `  ${value.replaceAll(" ", "\n")}  `;
        expect(remembered(wrapped)).toBe(remembered(value));
      }),
      { numRuns: 100 },
    );

    // A changed digit always does: `progress: 10` and `progress: 20` are two
    // answers, so the same call is not stuck when what came back moved.
    fc.assert(
      fc.property(text, fc.integer({ min: 0, max: 999 }), (value, number) => {
        expect(remembered(`${value} ${number + 1}`)).not.toBe(remembered(`${value} ${number}`));
      }),
      { numRuns: 100 },
    );

    // Only the last eight steps count: the ninth drops the first, so a failed
    // step older than that can never make a run of failures.
    let state: CirclesState | undefined;
    for (let step = 1; step <= 9; step += 1) {
      const failed = step === 1;
      state = noteStep(state, step, [
        { tool: "Bash", input: { command: `run ${step}` }, result: failed ? "boom" : "fine", failed },
      ]).state;
    }
    expect(state?.steps).toHaveLength(8);
    expect(state?.steps.some((step) => step.turn === 1)).toBe(false);
  });
});

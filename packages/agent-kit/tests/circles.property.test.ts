import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CircleCall, CirclesSign, CirclesState, noteStep } from "../src/circles.js";

/**
 * The mutations these properties must reject.
 *
 * `results_ignored_for_same_call` is the detector that decides a call repeated
 * from its tool and input alone, so a poll whose answer moved is ended.
 * `digits_normalised_away` is the one that compares results with numbers
 * stripped, so `10%` and `20%` read as the same answer and a run that is
 * making progress is ended.
 *
 * Each property below reads through `detect`, so the mutation it names is the
 * one that has to fail it: a falsifier only ever proven by a property about
 * something else would leave the criterion it is cited for unfalsified.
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

/** One step read on its own, as the detector remembers it. */
function stepOf(calls: readonly CircleCall[]) {
  return detect(undefined, 1, calls).state.steps[0]!;
}

/** What one step's results are remembered by, with the numbers left in. */
function remembered(result: string): string {
  return stepOf([{ tool: "Read", input: { one: true }, result }]).outcomes.join("|");
}

/** What a call is remembered by: its tool and its input, nothing else. */
function identityOf(input: unknown, tool = "Bash"): string {
  return stepOf([{ tool, input, result: "same" }]).call;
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

  it("never calls a step of two tools a repeat of one of its own calls", () => {
    // A step that ran two calls is not the first of them: the calls of a step
    // are compared as the step, in order, and a step of one is not a step of
    // two with the same beginning.
    const tools = fc.constantFrom("Read", "Bash", "Grep");
    const pairs = fc.array(fc.tuple(tools, fc.integer({ min: 0, max: 50 })), { minLength: 2, maxLength: 3 });

    fc.assert(
      fc.property(pairs, (made) => {
        const calls: CircleCall[] = made.map(([tool, which], index) => ({
          tool,
          input: { which },
          result: `answer ${index}`,
        }));
        const first = calls[0]!;
        const signs = walk([calls, calls, [first], calls, calls]);

        expect(signs).not.toContain("same_call");
      }),
      { numRuns: 100 },
    );
  });
});

describe("a run working through a list", () => {
  it("is never stuck when every call is new, however alike its answers are", () => {
    // Nine or more steps, each editing a file no other step touched, every one
    // of them answering "Success": the answers repeat and the calls do not, so
    // the run is making progress and no sign may be given.
    const files = fc.uniqueArray(fc.integer({ min: 0, max: 100_000 }), { minLength: 9, maxLength: 12 });

    fc.assert(
      fc.property(files, (edited) => {
        const steps = edited.map((file) => [
          { tool: "Edit", input: { file_path: `src/${file}.ts`, old: "x", new: "y" }, result: "Success" },
        ]);
        const signs = walk(steps);

        expect(signs).not.toContain("same_call");
        expect(signs).not.toContain("nothing_new");
      }),
      { numRuns: 100 },
    );
  });
});

describe("a result as compared", () => {
  it("ignores spacing, hears a changed digit, and forgets what is older than eight steps", () => {
    const text = fc.string({ minLength: 1, maxLength: 20 }).filter((value) => /\d/.test(value) === false);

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
      fc.property(fc.string({ minLength: 0, maxLength: 20 }), fc.integer({ min: 0, max: 999 }), (value, number) => {
        expect(remembered(`${value} ${number + 1}`)).not.toBe(remembered(`${value} ${number}`));
      }),
      { numRuns: 100 },
    );

    // Only the last eight steps count: the ninth drops the first, so a failed
    // step older than that can never make a run of failures.
    let state: CirclesState | undefined;
    for (let step = 1; step <= 9; step += 1) {
      const failed = step === 1;
      state = detect(state, step, [
        { tool: "Bash", input: { command: `run ${step}` }, result: failed ? "boom" : "fine", failed },
      ]).state;
    }
    expect(state?.steps).toHaveLength(8);
    expect(state?.steps.some((step) => step.turn === 1)).toBe(false);
  });
});

describe("an input as compared", () => {
  it("keeps whitespace its values carry, because the request is not spelled two ways", () => {
    // `echo 'a b'` and `echo 'a  b'` are two commands, however much their
    // answers may look alike: the input is what was asked, and nothing about
    // it is normalised.
    const word = fc.stringMatching(/^[a-z]{1,6}$/);

    fc.assert(
      fc.property(word, (value) => {
        const command = (gaps: number) => `echo 'a${" ".repeat(gaps)}b ${value}'`;
        const signs = walk([[command(1)], [command(2)], [command(3)]].map((made) =>
          made.map((text) => ({
            tool: "Bash",
            input: { command: text },
            result: "same answer",
          })),
        ));

        expect(signs).not.toContain("same_call");
      }),
      { numRuns: 100 },
    );
  });

  it("is not remembered by the order its keys were written in", () => {
    const numbers = fc.integer({ min: 0, max: 999 });

    fc.assert(
      fc.property(numbers, (value) => {
        expect(identityOf({ command: `run ${value}`, cwd: "/w" })).toBe(identityOf({ cwd: "/w", command: `run ${value}` }));
        expect(identityOf({ command: `run ${value}`, cwd: "/w" })).not.toBe(identityOf({ command: `run ${value + 1}`, cwd: "/w" }));
      }),
      { numRuns: 100 },
    );
  });
});

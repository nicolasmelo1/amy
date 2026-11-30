import { describe, expect, it } from "vitest";
import { CIRCLES, CircleCall, CirclesSign, CirclesState, circlesMessage, noteStep } from "../src/circles.js";

/**
 * A run repeating itself, step by step.
 *
 * The sign is what the harness acts on, so these are the cases agentes.chat
 * tuned: one identical retry is a flaky call, three is a run that stopped
 * learning anything.
 */

/** Feeds the calls in order, one step each, and says the sign each step gave. */
function walk(steps: readonly CircleCall[][]): (CirclesSign | null)[] {
  let state: CirclesState | undefined;
  return steps.map((calls, index) => {
    const noted = noteStep(state, index + 1, calls);
    state = noted.state;
    return noted.sign;
  });
}

const bash = (command: string, result: string, failed = false): CircleCall => ({
  tool: "Bash",
  input: { command },
  result,
  ...(failed ? { failed: true } : {}),
});

describe("a step that repeats itself", () => {
  it("is the same call only when its result repeated too", () => {
    const signs = walk([
      [bash("npm test", "2 failing")],
      [bash("npm test", "2 failing")],
      [bash("npm test", "2 failing")],
    ]);

    expect(signs).toEqual([null, null, "same_call"]);
  });

  it("is not the same call when the answer moved, a number included", () => {
    const signs = walk([
      [bash("curl /progress", "progress: 10%")],
      [bash("curl /progress", "progress: 20%")],
      [bash("curl /progress", "progress: 30%")],
      [bash("curl /progress", "progress: 40%")],
    ]);

    expect(signs).toEqual([null, null, null, null]);
  });

  it("is the same error three times, whatever the call", () => {
    const signs = walk([
      [bash("npm run build", "Error: cannot find module 'x'", true)],
      [bash("npm run build -- --fix", "Error: cannot find module 'x'", true)],
      [bash("npx tsc", "Error: cannot find module 'x'", true)],
    ]);

    expect(signs.at(-1)).toBe("same_error");
  });

  it("is failing after four steps whose calls all failed", () => {
    const signs = walk([
      [bash("grep a src/a.ts", "nothing matches 'a'", true)],
      [bash("grep b src/b.ts", "nothing matches 'b'", true)],
      [bash("grep c src/c.ts", "nothing matches 'c'", true)],
      [bash("grep d src/d.ts", "nothing matches 'd'", true)],
    ]);

    expect(signs).toEqual([null, null, null, "failing"]);
  });

  it("is nothing new once five steps in a row only went back over what it had", () => {
    // A two-step cycle, which stuck.ts catches at its seventh step: the two
    // steps that introduce an answer are not themselves repeats, so the five
    // that follow them are what shows the loop.
    const signs = walk([
      [bash("cat package.json", "{\"name\":\"amy\"}")],
      [bash("ls src", "index.ts")],
      [bash("cat package.json", "{\"name\":\"amy\"}")],
      [bash("ls src", "index.ts")],
      [bash("cat package.json", "{\"name\":\"amy\"}")],
      [bash("ls src", "index.ts")],
      [bash("cat package.json", "{\"name\":\"amy\"}")],
    ]);

    expect(signs).toEqual([null, null, null, null, null, null, "nothing_new"]);
  });

  it("remembers only the last eight steps", () => {
    let state: CirclesState | undefined;
    for (let step = 1; step <= 9; step += 1) {
      state = noteStep(state, step, [bash(`echo ${step}`, "done")]).state;
    }

    expect(state?.steps).toHaveLength(CIRCLES.window);
    expect(state?.steps[0]?.turn).toBe(2);
  });

  it("does not normalise whitespace inside tool inputs", () => {
    // Three calls whose inputs differ only in spacing, each answered with the
    // same text: an input is what the run asked for, so the shell sees three
    // different commands and no one of them repeats another.
    const signs = walk([
      [bash("echo 'a b'", "same")],
      [bash("echo 'a  b'", "same")],
      [bash("echo 'a   b'", "same")],
    ]);

    expect(signs).toEqual([null, null, null]);
  });

  it("is progress when the input changed and the result did not", () => {
    const read = (file: string): CircleCall[] => [
      { tool: "Read", input: { file_path: file }, result: "export const total = 1;" },
    ];
    const signs = walk([read("src/a.ts"), read("src/b.ts"), read("src/c.ts")]);

    expect(signs).toEqual([null, null, null]);
  });

  it("does not remember a call by the order its keys were written in", () => {
    const signs = walk([
      [{ tool: "Bash", input: { command: "npm test", cwd: "/w" }, result: "FAIL" }],
      [{ tool: "Bash", input: { cwd: "/w", command: "npm test" }, result: "FAIL" }],
      [{ tool: "Bash", input: { command: "npm test", cwd: "/w" }, result: "FAIL" }],
    ]);

    expect(signs.at(-1)).toBe("same_call");
  });

  it("keeps nested input values apart, key order aside", () => {
    const nested = (options: Record<string, unknown>): CircleCall[] => [
      { tool: "Bash", input: { command: "npm test", options }, result: "FAIL" },
    ];
    const reordered = walk([
      nested({ env: { CI: "1", TZ: "UTC" }, retries: 2 }),
      nested({ retries: 2, env: { TZ: "UTC", CI: "1" } }),
      nested({ env: { CI: "1", TZ: "UTC" }, retries: 2 }),
    ]);
    // A nested value that differs still differs, whatever the keys around it.
    const changed = walk([
      nested({ env: { CI: "1", TZ: "UTC" }, retries: 2 }),
      nested({ env: { CI: "1", TZ: "UTC" }, retries: 3 }),
      nested({ env: { CI: "1", TZ: "UTC" }, retries: 4 }),
    ]);

    expect(reordered.at(-1)).toBe("same_call");
    expect(changed).toEqual([null, null, null]);
  });

  it("same_error_detects_three_occurrences_within_the_window", () => {
    // Three of the same error with successes between them: the run keeps
    // failing the same way, which is what the sign is for.
    const signs = walk([
      [bash("npm run a", "Error: cannot find module 'x'", true)],
      [bash("npm test", "all good")],
      [bash("npm run c", "Error: cannot find module 'x'", true)],
      [bash("npm test", "all good")],
      [bash("npm run e", "Error: cannot find module 'x'", true)],
    ]);

    expect(signs.at(-1)).toBe("same_error");
  });

  it("same_error_does_not_require_consecutive_failures", () => {
    // The same run read step by step: the third occurrence is the one that
    // gives the sign, and the successes in between never reset the count.
    const signs = walk([
      [bash("npm run a", "Error: cannot find module 'x'", true)],
      [bash("npm test", "all good")],
      [bash("npm run c", "Error: cannot find module 'x'", true)],
      [bash("npm test", "all good")],
      [bash("npm run e", "Error: cannot find module 'x'", true)],
    ]);

    expect(signs).toEqual([null, null, null, null, "same_error"]);
  });

  it("same_error_counts_normalized_errors_across_different_calls", () => {
    // Three different calls failing with the same message wrapped differently:
    // one error, three times.
    const signs = walk([
      [{ tool: "Bash", input: { command: "npm run build" }, result: "Error:  cannot find module 'x'", failed: true }],
      [{ tool: "Bash", input: { command: "npx tsc" }, result: "Error: cannot find module 'x'\n", failed: true }],
      [{ tool: "Bash", input: { command: "npm run lint" }, result: "  Error: cannot find module 'x'", failed: true }],
    ]);

    expect(signs.at(-1)).toBe("same_error");
  });

  it("same_error_does_not_count_evicted_occurrences", () => {
    // The error at the first step has left the window by the ninth, so the
    // two that remain are not three.
    const failure = (name: string): CircleCall[] => [bash(`npm run ${name}`, "Error: cannot find module 'x'", true)];
    const fine = (name: string): CircleCall[] => [bash(`npm run ${name}`, "all good")];
    const signs = walk([
      failure("a"),
      fine("b"),
      fine("c"),
      fine("d"),
      failure("e"),
      fine("f"),
      fine("g"),
      fine("h"),
      failure("i"),
      fine("j"),
    ]);

    expect(signs).not.toContain("same_error");
  });

  it("same_error_preserves_digits_in_error_messages", () => {
    // Errors that differ only in a number are different errors: the run is
    // not failing the same way three times.
    const signs = walk([
      [bash("npm run a", "Error: attempt 1 failed", true)],
      [bash("npm run b", "Error: attempt 2 failed", true)],
      [bash("npm run c", "Error: attempt 3 failed", true)],
    ]);

    expect(signs).not.toContain("same_error");
  });

  it("expired_errors_do_not_contribute_to_same_error", () => {
    // The same error twice at the start, then eight steps it never appeared
    // in, then it once more: only one occurrence is left in the window.
    const failure = (name: string): CircleCall[] => [bash(`npm run ${name}`, "Error: cannot find module 'x'", true)];
    const fine = (name: string): CircleCall[] => [bash(`npm run ${name}`, "all good")];
    const signs = walk([
      failure("a"),
      failure("b"),
      fine("c"),
      fine("d"),
      fine("e"),
      fine("f"),
      fine("g"),
      fine("h"),
      fine("i"),
      failure("j"),
    ]);

    expect(signs).not.toContain("same_error");
  });

  it("expired_outcomes_do_not_contribute_to_nothing_new", () => {
    // The answer the run had four steps ago has fallen out of the window by
    // the time it comes back, so the run is seeing it fresh, not going back
    // over what it already had.
    const signs = walk([
      [bash("cat a", "A")],
      [bash("cat b", "B")],
      [bash("cat c", "C")],
      [bash("cat b", "B")],
      [bash("cat c", "C")],
      [bash("cat b", "B")],
      [bash("cat c", "C")],
      [bash("cat b", "B")],
      [bash("cat a", "A")],
    ]);

    // Five steps of going back over B and C is the loop the plan names...
    expect(signs[7]).toBe("nothing_new");
    // ...and the answer the run had six steps ago has left the window by the
    // time it comes back, so this step is not one of them.
    expect(signs.at(-1)).toBeNull();
  });

  it("repetition_at_the_window_boundary_is_classified_correctly", () => {
    const same = (): CircleCall[] => [bash("npm test", "FAIL")];
    const repeat = walk(Array.from({ length: 8 }, () => same()));

    // Eight steps of one call: the third gives the sign and the rest keep it.
    expect(repeat.at(-1)).toBe("same_call");
    expect(repeat.slice(0, 2)).toEqual([null, null]);

    // The ninth step is a different call with an answer of its own, so nothing
    // repeats any more even though the first steps are gone from the window.
    const after = walk([...Array.from({ length: 8 }, () => same()), [bash("npm run other", "PASS")]]);
    expect(after.at(-1)).toBeNull();
  });

  it("new_inputs_with_identical_results_never_trigger_nothing_new", () => {
    // Ten files edited, every one of them answering "Success": the call is
    // new each time, so the run is working through a list, not going back
    // over what it already had.
    const edits = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((file) => [
      { tool: "Edit", input: { file_path: `src/${file}.ts`, old_string: "x", new_string: "y" }, result: "Success" },
    ]);
    const signs = walk(edits);

    expect(signs).toEqual(Array.from({ length: edits.length }, () => null));
  });

  it("new_tools_with_identical_results_never_trigger_nothing_new", () => {
    const tools = ["Read", "Grep", "Glob", "Bash", "Edit", "Write"].map((tool) => [
      { tool, input: { target: "src" }, result: "Success" },
    ]);

    expect(walk(tools)).toEqual(Array.from({ length: tools.length }, () => null));
  });

  it("new_call_in_a_multi_tool_step_prevents_staleness", () => {
    // Every step repeats the first call and adds one that is new: the step is
    // not the run going back over what it had.
    const steps = ["a", "b", "c", "d", "e", "f"].map((file) => [
      { tool: "Read", input: { file_path: "src/total.ts" }, result: "export const total = 1;" },
      { tool: "Edit", input: { file_path: `src/${file}.ts` }, result: "Success" },
    ]);

    expect(walk(steps)).toEqual(Array.from({ length: steps.length }, () => null));
  });

  it("known_calls_with_known_results_still_trigger_nothing_new", () => {
    // Two known calls taking turns, each answering what it answered before:
    // the run is going back over what it already had.
    const first: CircleCall[] = [{ tool: "Read", input: { file_path: "src/total.ts" }, result: "export {}" }];
    const second: CircleCall[] = [{ tool: "Bash", input: { command: "npm test" }, result: "FAIL" }];
    const signs = walk([first, second, first, second, first, second, first]);

    expect(signs.at(-1)).toBe("nothing_new");
  });

  it("semantic_whitespace_differences_in_inputs_prevent_staleness", () => {
    // Inputs apart by their spacing are different calls, whatever their
    // answers say.
    const signs = walk([
      [bash("echo 'a b'", "Success")],
      [bash("echo 'a  b'", "Success")],
      [bash("echo 'a b'", "Success")],
      [bash("echo 'a   b'", "Success")],
      [bash("echo 'a b'", "Success")],
      [bash("echo 'a  b'", "Success")],
    ]);

    expect(signs).not.toContain("nothing_new");
  });

  it("names the sign and the call it repeated", () => {
    let state: CirclesState | undefined;
    let sign: CirclesSign | null = null;
    for (let step = 1; step <= 3; step += 1) {
      const noted = noteStep(state, step, [
        { tool: "Read", input: { file_path: "src/budget.ts" }, result: "export const budget = 1;" },
      ]);
      state = noted.state;
      sign = noted.sign ?? sign;
    }

    const last = state?.steps.at(-1);
    expect(sign).toBe("same_call");
    const said = circlesMessage(sign!, last!);
    expect(said).toContain("same_call");
    expect(said).toContain("Read(");
    expect(said).toContain("src/budget.ts");
  });
});

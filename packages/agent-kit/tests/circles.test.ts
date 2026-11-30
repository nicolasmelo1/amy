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

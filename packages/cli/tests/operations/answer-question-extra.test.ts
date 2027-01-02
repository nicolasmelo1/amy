import { defineOperation, fail, operationContext, type Operation, type OperationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { answer, type QuestionTerminal } from "../../src/operations/answer.js";

function spoken() {
  const said: string[] = [];
  const errors: string[] = [];
  return { said, errors, line: (text = "") => said.push(text), error: (text: string) => errors.push(text) };
}

function terminal(pick: string[]): QuestionTerminal & { said: string[] } {
  const said: string[] = [];
  return {
    interactive: true,
    choose: () => pick,
    say: (text) => said.push(text),
    said,
  };
}

let calls: unknown[] = [];
const asking: Operation = defineOperation({
  id: "demo.ask",
  domain: "demo",
  summary: "Ask or answer",
  description: "Asks a question until an answer is supplied.",
  input: z.object({ pick: z.string().optional(), all: z.boolean().optional() }),
  output: z.object({ ok: z.boolean(), picked: z.string().optional() }),
  errors: {
    "demo.question": {
      description: "the caller must say which",
      exit: 3,
      asks: { field: "pick", every: { choice: "all", field: "all", value: true }, withoutTerminal: "taking all" },
    },
  },
  writes: [],
  http: { method: "post", path: "/demo/ask" },
  cli: { words: ["demo-ask"] },
  examples: [{ summary: "a call", input: {}, output: { ok: true } }],
  async handler(input) {
    calls.push(input);
    if (input.all === true) return { ok: true, picked: "all" };
    if (input.pick === "bad") return fail("demo.question", "bad details", { choices: ["a", "b"] });
    if (input.pick === "nonstrings") return fail("demo.question", "odd choices", { question: "Q?", choices: ["a", 2] });
    if (input.pick !== undefined) return { ok: true, picked: input.pick };
    return fail("demo.question", "which one?", { question: "Which?", choices: ["all", "a", "b"] });
  },
});

const ctx = (): OperationContext => operationContext(asking, {}, undefined, {});

describe("the door's declared-question branches", () => {
  it("asks nothing in JSON mode and answers the envelope", async () => {
    calls = [];
    const out = spoken();
    const term = terminal(["a"]);
    const code = await answer(asking, {}, ctx(), { json: true, color: false }, out, term);
    expect({ code, calls: calls.length }).toEqual({ code: 3, calls: 1 });
    expect(JSON.parse(out.errors[0]!)).toMatchObject({ code: "demo.question", message: "which one?" });
  });

  it("leaves the error when a terminal picks nothing", async () => {
    calls = [];
    const out = spoken();
    const code = await answer(asking, {}, ctx(), { json: false, color: false }, out, terminal([]));
    expect({ code, calls: calls.length }).toEqual({ code: 3, calls: 1 });
    expect(out.errors.join(" ")).toContain("which one?");
  });

  it("re-invokes with all when the every choice is picked, and with the named field otherwise", async () => {
    calls = [];
    const out = spoken();
    const code = await answer(asking, {}, ctx(), { json: false, color: false }, out, terminal(["all"]));
    expect(code).toBe(0);
    expect(calls).toEqual([{}, { all: true }]);

    calls = [];
    const second = spoken();
    await answer(asking, {}, ctx(), { json: false, color: false }, second, terminal(["a"]));
    expect(calls).toEqual([{}, { pick: "a" }]);
  });

  it("re-invokes once for every choice a terminal picks", async () => {
    calls = [];
    const out = spoken();
    const code = await answer(asking, {}, ctx(), { json: false, color: false }, out, terminal(["a", "b"]));
    expect(code).toBe(0);
    expect(calls).toEqual([{}, { pick: "a" }, { pick: "b" }]);
  });

  it("without a terminal says what the contract says and takes every choice", async () => {
    calls = [];
    const out = spoken();
    const term = { interactive: false, choose: () => [], say: (text: string) => term.said.push(text), said: [] as string[] };
    const code = await answer(asking, {}, ctx(), { json: false, color: false }, out, term);
    expect(code).toBe(0);
    expect(calls).toEqual([{}, { all: true }]);
    expect(term.said).toEqual(["taking all"]);
  });

  it("does not ask when the error's details carry no question or non-string choices", async () => {
    for (const pick of ["bad", "nonstrings"]) {
      calls = [];
      const out = spoken();
      const code = await answer(asking, { pick }, ctx(), { json: false, color: false }, out, terminal(["a"]));
      expect({ pick, code, calls: calls.length }).toEqual({ pick, code: 3, calls: 1 });
    }
  });
});

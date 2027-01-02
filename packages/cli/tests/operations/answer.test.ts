import { defineOperation, fail, operationContext, type Operation, type OperationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { answer, EXIT, type Speaker } from "../../src/operations/answer.js";

function spoken(): Speaker & { said: string[]; errors: string[] } {
  const said: string[] = [];
  const errors: string[] = [];
  return {
    said,
    errors,
    line: (text = "") => said.push(text),
    error: (text) => errors.push(text),
  };
}

const ctx = (host?: unknown): OperationContext =>
  operationContext({ mount: false } as unknown as Operation, {}, undefined, host === undefined ? {} : { host });

const discovering = (output: { discovered: number; items: string[] }): Operation =>
  defineOperation({
    id: "demo.found",
    domain: "demo",
    summary: "Find work",
    description: "Answers what it found. Changes nothing.",
    input: z.object({}),
    output: z.object({
      discovered: z.number().describe("how many were found"),
      items: z.array(z.string()).describe("what was found"),
    }),
    errors: { "demo.no": { description: "there was nothing to look at", exit: 4 } },
    writes: [],
    http: { method: "post", path: "/demo/found" },
    cli: {
      words: ["demo-found"],
      presentation: "discover",
      exits: [{ field: "discovered", values: [0], exit: 3 }],
    },
    examples: [{ summary: "none", input: {}, output: { discovered: 0, items: [] } }],
    async handler() {
      return output;
    },
  });

describe("the answer's exit code comes from the declared rules, never from a branch", () => {
  it("prints through the named renderer and answers the exit its output declared", async () => {
    const out = spoken();
    const code = await answer(discovering({ discovered: 0, items: [] }), {}, ctx(), { json: false, color: false }, out);
    expect(out.said).toEqual(["nothing new to queue"]);
    expect(code).toBe(3);
  });

  it("keeps the same exit when the output is asked for as JSON", async () => {
    const out = spoken();
    const code = await answer(discovering({ discovered: 2, items: ["A", "B"] }), {}, ctx(), { json: true, color: false }, out);
    expect(out.said).toEqual([JSON.stringify({ discovered: 2, items: ["A", "B"] }, null, 2)]);
    expect(code).toBe(EXIT.output);
  });

  it("answers the exit declared beside a failure's code", async () => {
    const op = defineOperation({
      id: "demo.refused",
      domain: "demo",
      summary: "Refuse",
      description: "Refuses everything. Changes nothing.",
      input: z.object({}),
      output: z.object({}),
      errors: { "demo.no": { description: "refused on purpose", exit: 4 } },
      writes: [],
      http: { method: "post", path: "/demo/refused" },
      cli: { words: ["demo-refused"] },
      examples: [{ summary: "no", input: {}, output: {} }],
      async handler() {
        return fail("demo.no", "refused on purpose");
      },
    });
    const human = spoken();
    expect(await answer(op, {}, ctx(), { json: false, color: false }, human)).toBe(4);
    expect(human.errors).toEqual(["refused on purpose"]);
    const json = spoken();
    expect(await answer(op, {}, ctx(), { json: true, color: false }, json)).toBe(4);
    expect(json.errors).toEqual([JSON.stringify({ code: "demo.no", message: "refused on purpose" })]);
  });

  it("refuses an input the schema did not accept with the refused exit", async () => {
    const op = defineOperation({
      id: "demo.typed",
      domain: "demo",
      summary: "Take one string",
      description: "Answers the string it was given. Changes nothing.",
      input: z.object({ name: z.string().describe("the name") }),
      output: z.object({ name: z.string().describe("the name") }),
      writes: [],
      http: { method: "post", path: "/demo/typed" },
      cli: { words: ["demo-typed"], positional: ["name"] },
      examples: [{ summary: "one", input: { name: "ada" }, output: { name: "ada" } }],
      async handler({ name }) {
        return { name };
      },
    });
    const out = spoken();
    expect(await answer(op, { name: 7 }, ctx(), { json: false, color: false }, out)).toBe(EXIT.refused);
    expect(out.errors[0]).toMatch(/name/);
  });

  it("draws an operation that names no renderer from its output schema", async () => {
    const op = defineOperation({
      id: "demo.plain",
      domain: "demo",
      summary: "Plain",
      description: "Answers one field. Changes nothing.",
      input: z.object({}),
      output: z.object({ said: z.string().describe("said") }),
      writes: [],
      http: { method: "post", path: "/demo/plain" },
      cli: { words: ["demo-plain"] },
      examples: [{ summary: "one", input: {}, output: { said: "hello" } }],
      async handler() {
        return { said: "hello" };
      },
    });
    const out = spoken();
    expect(await answer(op, {}, ctx(), { json: false, color: false }, out)).toBe(0);
    expect(out.said).toEqual(["said  hello"]);
  });
});

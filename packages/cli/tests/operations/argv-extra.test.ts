import { defineOperation, type Operation } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { assembleInput } from "../../src/operations/argv.js";

const op: Operation = defineOperation({
  id: "demo.words",
  domain: "demo",
  summary: "Read words",
  description: "Reads a record and a selected mode.",
  input: z.object({
    settings: z.record(z.string(), z.string()).optional(),
    other: z.record(z.string(), z.string()).optional(),
    mode: z.enum(["walk", "compose"]).optional(),
  }),
  output: z.object({ ok: z.boolean() }),
  errors: {},
  writes: [],
  http: { method: "post", path: "/demo/words" },
  cli: {
    words: ["demo"],
    bareRecords: ["settings"],
    selects: { mode: { flag: "--compose", value: "compose" } },
  },
  examples: [{ summary: "a call", input: {}, output: { ok: true } }],
  async handler() {
    return { ok: true };
  },
});

describe("record spellings and selected switches in the generator", () => {
  it("reads bare dotted keys, equals forms, the generic spelling and leaves other records alone", () => {
    expect(assembleInput(op, [], {}, ["--slack.token", "abc"])).toEqual({
      ok: true,
      input: { settings: { "slack.token": "abc" } },
    });
    expect(assembleInput(op, [], {}, ["--slack.token=abc"])).toEqual({
      ok: true,
      input: { settings: { "slack.token": "abc" } },
    });
    expect(assembleInput(op, [], {}, ["--settings.slack.token=abc"])).toEqual({
      ok: true,
      input: { settings: { "slack.token": "abc" } },
    });
    expect(assembleInput(op, [], {}, ["--other.x", "y"])).toEqual({
      ok: true,
      input: { other: { x: "y" } },
    });
  });

  it("skips bare arguments that have no dotted key or no value beside them", () => {
    for (const raw of [["--slack", "x"], ["--slack.", "x"], ["--slack.token", "--next"], ["--slack.token"], ["-x"]]) {
      expect(assembleInput(op, [], {}, raw)).toEqual({ ok: true, input: {} });
    }
  });

  it("a true switch selects the enum value and a false or absent one does not", () => {
    expect(assembleInput(op, [], { compose: true }, ["--compose"])).toEqual({ ok: true, input: { mode: "compose" } });
    expect(assembleInput(op, [], { compose: false }, [])).toEqual({ ok: true, input: {} });
  });
});

import fc from "fast-check";
import { parse } from "pele";
import { describe, expect, it } from "vitest";
import { readDiagram, type OperationStepDefinition } from "../src/index.js";
import * as core from "../src/index.js";

/** One diagram: states in a fixed order, one unread line above the header, and arrows between them. */
const STATES = ["ALPHA", "BETA", "GAMMA", "DELTA", "EPSILON"] as const;

function diagramOf(size: number, arrows: readonly (readonly [number, number])[]): string {
  const states = STATES.slice(0, size);
  return [
    "%% written by hand, above the header",
    "stateDiagram-v2",
    `    [*] --> ${states[0]}`,
    ...arrows.map(([from, to]) => `    ${states[from]} --> ${states[to]}: the work moved`),
    `    ${states[states.length - 1]} --> [*]`,
    "",
  ].join("\n");
}

/** One binding set: a step per state index, each pinning a contract fingerprint the caller was handed. */
function bindingsOf(indexes: readonly number[]): Record<string, OperationStepDefinition> {
  const { operationStep } = core as unknown as {
    operationStep: (definition: {
      readonly operation: string;
      readonly contract: string;
      readonly input: Readonly<Record<string, { readonly from: "record"; readonly pointer: string }>>;
      readonly outcomes: readonly string[];
    }) => OperationStepDefinition;
  };
  return Object.fromEntries(indexes.map((index) => [
    STATES[index]!,
    operationStep({
      operation: "composition.proof",
      contract: `op1:${index.toString(16).padStart(16, "0")}`,
      input: { value: { from: "record", pointer: `/value${index}` } },
      outcomes: ["OK"],
    }),
  ]));
}

/** The composition surface this property proves, read off the package entry. */
const surface = core as unknown as {
  generateBindings?: (bindings: Readonly<Record<string, OperationStepDefinition>>) => string;
  revisionOf?: (files: { readonly diagram: string; readonly bindings: string | null }) => string;
  compositionPatch?: (input: {
    readonly current: { readonly diagram: string; readonly bindings: string | null };
    readonly request: unknown;
    readonly offered: ReadonlyMap<string, unknown>;
    readonly revision: string;
    readonly requireRevision: boolean;
  }) => { readonly ok: true; readonly files: { readonly diagram: string; readonly bindings: string } } | { readonly ok: false };
};

const spec = fc.record({
  size: fc.integer({ min: 2, max: 5 }),
  arrows: fc.array(fc.tuple(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 })), { maxLength: 4 }),
});

describe("a managed composition is a deterministic function of what is declared", () => {
  it("nondeterministic_bindings_generation", () => {
    const generate = surface.generateBindings;
    const patch = surface.compositionPatch;
    const revisionOf = surface.revisionOf;
    expect(typeof generate).toBe("function");
    expect(typeof patch).toBe("function");
    expect(typeof revisionOf).toBe("function");

    fc.assert(
      fc.property(spec, ({ size, arrows }) => {
        const inside = arrows.filter(([from, to]) => from < size && to < size && from !== to);
        const text = diagramOf(size, inside);

        // The same declared bindings write the same module, byte for byte, run after run.
        const bindings = bindingsOf([0, 1]);
        expect(generate!(bindings)).toBe(generate!(bindings));
        // The order the caller's object happened to hold them in is not part of the module.
        expect(generate!(Object.fromEntries(Object.entries(bindings).reverse()))).toBe(generate!(bindings));

        // A patch publishes the diagram it was handed: every line the reader could
        // not read survives it, and a stock Mermaid parser reads the same topology.
        const current = { diagram: text, bindings: null };
        const revision = revisionOf!(current);
        const outcome = patch!({ current, request: { revision, diagram: text, bindings: {} }, offered: new Map(), revision, requireRevision: true });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.files.diagram).toBe(text);
        expect(outcome.files.diagram).toContain("%% written by hand, above the header");
        const reread = readDiagram(outcome.files.diagram);
        expect(reread.states).toEqual(readDiagram(text).states);
        expect(reread.transitions).toEqual(readDiagram(text).transitions);
        const stock = parse(outcome.files.diagram) as unknown as { states: ReadonlyMap<string, { classes?: readonly string[] }> };
        expect([...stock.states.keys()]).toEqual(expect.arrayContaining([...reread.states]));
      }),
      { numRuns: 60 },
    );
  });
});

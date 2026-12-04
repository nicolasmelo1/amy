import fc from "fast-check";
import { parse } from "pele";
import { describe, expect, it } from "vitest";
import { Diagram, readDiagram, writeDiagram } from "../src/index.js";
import { ESCALATING, LANES, NOTE_TO_PLAN } from "./diagrams.js";

const LABEL_DROPPED = "a_label_is_dropped";
const UNREAD_LOST = "an_unread_line_is_lost";
const ORPHAN_KEPT = "an_orphaned_line_is_kept";
const planted = process.env.SF_FALSIFIER ?? "";

/** The mutation A1 must reject: the writer forgets every label on its way out. */
const written = (diagram: Diagram): string => {
  const text = writeDiagram(diagram);
  return planted === LABEL_DROPPED ? text.replace(/: [^\n]*/g, "") : text;
};

/** The mutation A2 must reject: a comment is dropped rather than carried. */
const carried = (text: string): string =>
  planted === UNREAD_LOST ? text.split("\n").filter((line) => !line.trim().startsWith("%%")).join("\n") : text;

/** The mutation A5 must reject: the class of a state the edit removed is kept. */
const afterRemoval = (text: string, removed: string): string =>
  planted === ORPHAN_KEPT ? `${text.trimEnd()}\n    class ${removed} waiting\n` : text;

/** Everything the reader holds about a diagram, but the text it came from. */
function shapeOf(diagram: Diagram) {
  return {
    states: diagram.states,
    initial: diagram.initial,
    terminal: diagram.terminal,
    waiting: diagram.waiting,
    attention: diagram.attention,
    anywhere: diagram.anywhere,
    returns: diagram.returns,
    calls: diagram.calls,
    verified: diagram.verified,
    sendsBack: diagram.sendsBack,
    step: diagram.step,
    forks: diagram.forks,
    labels: diagram.labels,
    transitions: diagram.transitions,
  };
}

/** The lines amy leaves to the renderer, in the order the text holds them, less the blank tail the writer normalizes. */
const leftToTheRenderer = (text: string): string[] => {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line === "" || /^(%%|classDef\s|style\s|direction\s|accTitle\s*:|accDescr\b|note\s)/.test(line));
  while (lines.at(-1) === "") lines.pop();
  return lines;
};

const NAMES = ["ALPHA", "BETA", "GAMMA", "DELTA", "EPSILON", "ZETA"];
const CLASSES = ["waiting", "attention", "anywhere", "returns", "call", "verified", "sendsBack", "step"] as const;
const LABELS = ["a change opens a pull request", "check is red", "no draft in the attempts allowed"] as const;
const DESCRIPTIONS = ["not a repository I write into", "waits on the reviewer"] as const;

interface Spec {
  readonly size: number;
  readonly extras: readonly (readonly [number, number])[];
  readonly labels: readonly number[];
  readonly classes: readonly (readonly [number, number])[];
  readonly described: readonly number[];
  readonly prose: { readonly lead: boolean; readonly middle: boolean; readonly note: boolean };
}

const spec = fc.record<Spec>({
  size: fc.integer({ min: 2, max: NAMES.length }),
  extras: fc.array(fc.tuple(fc.integer({ min: 0, max: NAMES.length - 1 }), fc.integer({ min: 0, max: NAMES.length - 1 })), { maxLength: 5 }),
  labels: fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 5 }),
  classes: fc.array(fc.tuple(fc.integer({ min: 0, max: NAMES.length - 1 }), fc.integer({ min: 0, max: CLASSES.length - 1 })), { maxLength: 6 }),
  described: fc.array(fc.integer({ min: 0, max: NAMES.length - 1 }), { maxLength: 3 }),
  prose: fc.record({ lead: fc.boolean(), middle: fc.boolean(), note: fc.boolean() }),
});

/** A diagram the reader accepts, drawn as a person might: a chain, some extra arrows, classes, prose. */
function drawnText(given: Spec): string {
  const names = NAMES.slice(0, given.size);
  const edges: { from: string; to: string; label?: string }[] = names.slice(1).map((name, at) => ({ from: names[at]!, to: name }));
  for (const [a, b] of given.extras) {
    const from = names[a % given.size]!;
    const to = names[b % given.size]!;
    if (from !== to && !edges.some((edge) => edge.from === from && edge.to === to)) edges.push({ from, to });
  }
  given.labels.forEach((index, at) => {
    const edge = edges[index % edges.length]!;
    edges[index % edges.length] = { ...edge, label: LABELS[at % LABELS.length] };
  });
  // A second end, so removing the state the property removes never leaves the
  // diagram with nowhere for the work to end.
  const terminal = given.size > 2 ? [names[1]!, names[names.length - 1]!] : [...names];
  const lines = ["stateDiagram-v2"];
  if (given.prose.lead) lines.push("    %% added by hand, beside the shape", "");
  lines.push("    direction LR", "    classDef waiting stroke-dasharray: 4 4", "", `    [*] --> ${names[0]}`);
  if (given.prose.middle) lines.push("    %% the arrows below are the workflow");
  for (const edge of edges) lines.push(`    ${edge.from} --> ${edge.to}${edge.label === undefined ? "" : `: ${edge.label}`}`);
  for (const state of terminal) lines.push(`    ${state} --> [*]`);
  given.described.forEach((at, index) => lines.push(`    state "${DESCRIPTIONS[index % DESCRIPTIONS.length]}" as ${names[at % given.size]}`));
  given.classes.forEach(([at, which]) => lines.push(`    class ${names[at % given.size]} ${CLASSES[which]}`));
  lines.push(`    note right of ${names[0]} : waits on the reviewer`);
  if (given.prose.note) lines.push("    note left of " + names[names.length - 1]!, "      a second thought, in two lines", "    end note");
  lines.push(`    style ${names[names.length - 1]} stroke-width:2px`, "");
  return `${lines.join("\n")}\n`;
}

/** Mermaid's own parser, read the way the oracle in `diagram-mermaid.test.ts` reads it. */
function mermaidTopology(text: string) {
  const model = parse(text) as unknown as {
    type: string;
    states: ReadonlyMap<string, unknown>;
    relations: readonly { readonly id1: string; readonly id2: string; readonly relationTitle?: string }[];
  };
  const pseudo = (id: string): string => (id === "root_start" || id === "root_end" ? "[*]" : id);
  return {
    type: model.type,
    states: [...model.states.keys()].map(pseudo).filter((id) => id !== "[*]").sort(),
    edges: model.relations
      .map((relation) => ({ from: pseudo(relation.id1), to: pseudo(relation.id2), label: relation.relationTitle ?? "" }))
      .sort((left, right) => `${left.from}>${left.to}>${left.label}`.localeCompare(`${right.from}>${right.to}>${right.label}`)),
  };
}

/** The same topology, read from amy's own reading of the written text. */
function amyTopology(diagram: Diagram) {
  return {
    states: [...diagram.states].sort(),
    edges: [
      { from: "[*]", to: diagram.initial, label: "" },
      ...diagram.transitions.map((edge) => ({ from: edge.from, to: edge.to, label: edge.label ?? "" })),
      ...diagram.terminal.map((state) => ({ from: state, to: "[*]", label: "" })),
    ].sort((left, right) => `${left.from}>${left.to}>${left.label}`.localeCompare(`${right.from}>${right.to}>${right.label}`)),
  };
}

describe("every diagram the reader accepts is written as it was read", () => {
  it("reads back the same states, classes, calls, forks, labels and transitions", () => {
    fc.assert(
      fc.property(spec, (given) => {
        const text = drawnText(given);
        const first = readDiagram(text);

        expect(shapeOf(readDiagram(written(first)))).toEqual(shapeOf(first));
      }),
    );
  });

  it("keeps every line amy does not read, in the place it stood", () => {
    fc.assert(
      fc.property(spec, (given) => {
        const text = drawnText(given);
        const first = readDiagram(text);

        expect(leftToTheRenderer(carried(written(first)))).toEqual(leftToTheRenderer(text));
      }),
    );
  });

  it("drops every kept line naming a state the edit removed, and reads back after the edit", () => {
    fc.assert(
      fc.property(spec, (given) => {
        const text = drawnText(given);
        const drawn = readDiagram(text);
        const removed = drawn.states[1]!;
        const edited: Diagram = {
          ...drawn,
          states: drawn.states.filter((state) => state !== removed),
          terminal: drawn.terminal.filter((state) => state !== removed),
          transitions: drawn.transitions.filter((edge) => edge.from !== removed && edge.to !== removed),
          waiting: drawn.waiting.filter((state) => state !== removed),
          attention: drawn.attention.filter((state) => state !== removed),
          anywhere: drawn.anywhere.filter((state) => state !== removed),
          returns: drawn.returns.filter((state) => state !== removed),
          calls: drawn.calls.filter((state) => state !== removed),
          verified: drawn.verified.filter((state) => state !== removed),
          sendsBack: drawn.sendsBack.filter((state) => state !== removed),
          step: drawn.step.filter((state) => state !== removed),
          labels: Object.fromEntries(Object.entries(drawn.labels).filter(([state]) => state !== removed)),
        };
        const output = afterRemoval(writeDiagram(edited), removed);

        expect(output).not.toContain(`class ${removed}`);
        expect(output).not.toContain(`style ${removed}`);
        expect(shapeOf(readDiagram(output))).toEqual(shapeOf({ ...edited, text: output }));
      }),
    );
  });

  it("writes a diagram Mermaid's own parser reads with the same topology", () => {
    fc.assert(
      fc.property(spec, (given) => {
        const first = readDiagram(drawnText(given));
        const output = written(first);

        expect(mermaidTopology(output)).toEqual({ type: "state", ...amyTopology(readDiagram(output)) });
      }),
    );
  });

  it.each([
    ["the plan's own diagram", NOTE_TO_PLAN],
    ["every class and every line left to the renderer", ESCALATING],
    ["a fork of three lanes that meet at a join", LANES],
  ])("%s: Mermaid and amy read the written text the same way", (_name, text) => {
    const output = written(readDiagram(text));

    expect(mermaidTopology(output)).toEqual({ type: "state", ...amyTopology(readDiagram(output)) });
  });
});

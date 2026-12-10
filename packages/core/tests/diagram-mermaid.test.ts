import { describe, expect, it } from "vitest";
import { parse } from "pele";
import { Diagram, readDiagram, writeDiagram } from "../src/index.js";
import { ESCALATING, LANES, NOTE_TO_PLAN, NOTE_WITH_PROSE } from "./diagrams.js";

/**
 * Mermaid publishes no grammar as a specification; its parser is the
 * reference. Pele's parsers are tested against Mermaid's own parser specs and
 * by differential fuzzing, and Pele runs in Node with no DOM, so it is the
 * oracle: every diagram amy's reader accepts must parse under it, as a state
 * diagram, with the same states, transitions and classes.
 */
interface PeleState {
  readonly classes?: readonly string[];
}
interface PeleModel {
  readonly type: string;
  readonly states: ReadonlyMap<string, PeleState>;
  readonly relations: readonly { readonly id1: string; readonly id2: string; readonly relationTitle?: string }[];
}

/** Every class amy reads, and the field it keeps the states that wear it in. */
const AMY_CLASSES = {
  waiting: (diagram: Diagram) => diagram.waiting,
  attention: (diagram: Diagram) => diagram.attention,
  anywhere: (diagram: Diagram) => diagram.anywhere,
  returns: (diagram: Diagram) => diagram.returns,
  call: (diagram: Diagram) => diagram.calls,
  verified: (diagram: Diagram) => diagram.verified,
  sendsBack: (diagram: Diagram) => diagram.sendsBack,
  step: (diagram: Diagram) => diagram.step,
} as const;

/** Pele names the start and end pseudo-states of the root document `root_start` and `root_end`. */
function pseudo(id: string): string {
  return id === "root_start" || id === "root_end" ? "[*]" : id;
}

function asPele(text: string) {
  const model = parse(text) as unknown as PeleModel;
  const states = [...model.states.keys()].filter((id) => pseudo(id) !== "[*]");
  const edges = model.relations.map((relation) => ({ from: pseudo(relation.id1), to: pseudo(relation.id2), label: relation.relationTitle ?? "" }));
  const classes = Object.fromEntries(Object.keys(AMY_CLASSES).map((name) => [
    name,
    states.filter((state) => model.states.get(state)?.classes?.includes(name)).sort(),
  ]));
  return { type: model.type, states: [...states].sort(), edges, classes };
}

function asAmy(diagram: Diagram) {
  const edges = [
    { from: "[*]", to: diagram.initial, label: "" },
    ...diagram.transitions.map((edge) => ({ from: edge.from, to: edge.to, label: edge.label ?? "" })),
    ...diagram.terminal.map((state) => ({ from: state, to: "[*]", label: "" })),
  ];
  const classes = Object.fromEntries(Object.entries(AMY_CLASSES).map(([name, of]) => [name, [...of(diagram)].sort()]));
  return { states: [...diagram.states].sort(), edges, classes };
}

/** Same edges, in any order. */
function sorted(edges: readonly { from: string; to: string; label: string }[]) {
  return [...edges].sort((a, b) => `${a.from}>${a.to}>${a.label}`.localeCompare(`${b.from}>${b.to}>${b.label}`));
}

/** A step's outcomes, a verified state, work that comes back and a call, drawn as they are read. */
const STEPPED = `stateDiagram-v2
    classDef step fill:#eef
    [*] --> PLANNED
    PLANNED --> IMPLEMENTING
    IMPLEMENTING --> CHECKS: the code is written
    CHECKS --> REVIEW: every check passed
    CHECKS --> IMPLEMENTING: a check failed
    REVIEW --> DONE
    DONE --> [*]
    state "the work is written" as IMPLEMENTING
    note right of IMPLEMENTING : one action, and each arrow out is an outcome it may report
    class IMPLEMENTING step
    class CHECKS verified
    class REVIEW sendsBack
    class REVIEW call
`;

/**
 * A label on the line out of `[*]` and one on the line into it.
 *
 * The diagram holds neither: they are prose the renderer shows and the reader
 * does not keep, so the shape cannot be the proof. Pele reads the original and
 * the written text, and both must carry the same relation titles.
 */
const LABELLED_ENDS = `stateDiagram-v2
    [*] --> WORKING: a ticket arrived
    WORKING --> DONE
    DONE --> [*]: successfully completed
`;

const ACCEPTED: readonly [string, string][] = [
  ["the plan's own diagram", NOTE_TO_PLAN],
  ["every class and every line left to the renderer", ESCALATING],
  ["a label carrying an arrow", "stateDiagram-v2\n[*] --> A\nA --> B: only when the moon is full --> C\nB --> [*]\n"],
  ["two arrows between the same states", "stateDiagram-v2\n[*] --> A\nA --> B: once\nA --> B: twice\nB --> A\nB --> [*]\n"],
  ["a state that is both started in and ended in", "stateDiagram-v2\n[*] --> ONLY\nONLY --> [*]\n"],
  ["a fork of three lanes that meet at a join", LANES],
  ["a step with labelled outcomes, a verified state and a call", STEPPED],
  ["a note whose body is prose", NOTE_WITH_PROSE],
];

describe("every diagram amy reads, Mermaid reads the same way", () => {
  it.each(ACCEPTED)("%s", (_name, text) => {
    const pele = asPele(text);
    const amy = asAmy(readDiagram(text));

    expect(pele.type).toBe("state");
    expect(pele.states).toEqual(amy.states);
    expect(sorted(pele.edges)).toEqual(sorted(amy.edges));
    expect(pele.classes).toEqual(amy.classes);
  });

  it.each(ACCEPTED)("%s: what the writer writes is the diagram Mermaid read", (_name, text) => {
    const amy = asAmy(readDiagram(text));
    const written = asPele(writeDiagram(readDiagram(text)));

    expect(written.states).toEqual(amy.states);
    expect(sorted(written.edges)).toEqual(sorted(amy.edges));
    expect(written.classes).toEqual(amy.classes);
  });

  it("keeps the label on the line into `[*]`, as it keeps the one out of it", () => {
    const written = writeDiagram(readDiagram(LABELLED_ENDS));

    expect(asPele(written).edges).toEqual(asPele(LABELLED_ENDS).edges);
    expect(written).toContain("[*] --> WORKING: a ticket arrived");
    expect(written).toContain("DONE --> [*]: successfully completed");
  });

  it.each(["default", "State", "NOTE", "class", "classDef", "style", "click", "href", "scale", "stateDiagram"])(
    "a state named `%s`, which Mermaid reads as a keyword, is refused by both, at the arrow that names it",
    (name) => {
      const text = `stateDiagram-v2\n[*] --> A\nA --> ${name}\n${name} --> [*]\n`;

      expect(() => parse(text)).toThrow();
      expect(() => readDiagram(text)).toThrow(`line 3: \`${name}\` is a word Mermaid reads as a keyword`);
    },
  );

  it("a state whose name only looks like a keyword is drawn by both", () => {
    const text = "stateDiagram-v2\n[*] --> hide\nhide --> end\nend --> direction\ndirection --> defaults\ndefaults --> [*]\n";

    expect(asPele(text).states).toEqual([...readDiagram(text).states].sort());
  });

  it("what amy refuses by name, Mermaid would still draw — so the refusal says why rather than calling it broken", () => {
    const drawable = [
      "stateDiagram-v2\n[*] --> A\nstate Busy {\n  A --> B\n}\nB --> [*]\n",
      "stateDiagram-v2\n[*] --> A\nstate pick <<choice>>\nA --> pick\npick --> B\nB --> [*]\n",
    ];
    for (const text of drawable) {
      expect(asPele(text).type).toBe("state");
      expect(() => readDiagram(text)).toThrow(/is not read/);
    }
  });
});

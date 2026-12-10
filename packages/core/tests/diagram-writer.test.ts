import { describe, expect, it } from "vitest";
import { Diagram, readDiagram, writeDiagram } from "../src/index.js";
import { ESCALATING, LANES, NOTE_TO_PLAN, NOTE_WITH_PROSE, proseAnchors, shapeOf, withoutState } from "./diagrams.js";

/** A diagram whose ends and arrows are drawn in an order no chain would give them. */
const INTERLEAVED = `stateDiagram-v2
    [*] --> A
    B --> [*]
    A --> C
    C --> [*]
`;

/** The same shape, with a comment standing between two of the lines that draw it. */
const COMMENTED = `stateDiagram-v2
    [*] --> A
    B --> [*]
    %% the arrow below arrives after B has ended
    A --> C
    C --> [*]
`;

describe("a diagram is written as it is read", () => {
  it.each([
    ["the plan's own diagram", NOTE_TO_PLAN],
    ["every class and every line left to the renderer", ESCALATING],
    ["a fork of three lanes that meet at a join", LANES],
    ["a note whose body is prose", NOTE_WITH_PROSE],
    ["ends and arrows drawn in another order than a chain", INTERLEAVED],
    ["a comment standing between the lines that draw the shape", COMMENTED],
  ])("%s reads back the same after a write", (_name, text) => {
    const first = readDiagram(text);

    expect(shapeOf(readDiagram(writeDiagram(first)))).toEqual(shapeOf(first));
  });

  it("keeps a state's place in the reading, whatever order its lines are drawn in", () => {
    const first = readDiagram(INTERLEAVED);

    // The reader orders the states by the line that names each one first, so
    // only a writer that keeps the drawn order reads back as it was read.
    expect(readDiagram(writeDiagram(first)).states).toEqual(["A", "B", "C"]);
    expect(readDiagram(writeDiagram(first)).terminal).toEqual(["B", "C"]);
  });

  it("keeps every line amy does not read, as it was written", () => {
    const written = writeDiagram(readDiagram(ESCALATING));

    expect(written.split("\n").map((line) => line.trim())).toEqual(expect.arrayContaining([
      "title: escalating",
      "direction LR",
      "%% the owner is asked from anywhere, and the work resumes where it stopped",
      "accTitle: escalating",
      "accDescr {",
      "a workflow that hands work to its owner",
      "classDef attention fill:#fdd",
      "style WORKING stroke-width:2px",
      "class WORKING decorative",
      "class WORKING,REVIEW decorative",
      "note right of ASKED : reached from any state, returns where it was",
      "waits on the reviewer",
      "end note",
    ]));
    // The blocks are carried as they stood, indentation included.
    expect(written).toContain("    note left of REVIEW\n      waits on the reviewer\n    end note\n");
    expect(written.startsWith("---\ntitle: escalating\n---\n")).toBe(true);
  });

  it("keeps every unread line after the line it stood after", () => {
    for (const text of [ESCALATING, NOTE_WITH_PROSE, COMMENTED]) {
      const written = writeDiagram(readDiagram(text));

      expect(proseAnchors(written)).toEqual(proseAnchors(text));
    }
  });

  it("keeps a comment that stands above the header", () => {
    expect(writeDiagram(readDiagram(NOTE_WITH_PROSE)).split("\n")[0]).toBe("%% drawn by hand, above the header");
  });

  it("drops the lines naming a state the edit removed, and writes a file the reader accepts", () => {
    const edited = withoutState(readDiagram(ESCALATING), "ASKED");

    const written = writeDiagram(edited);

    expect(written).not.toContain("ASKED -->");
    expect(written).not.toContain("--> ASKED");
    expect(written).not.toContain("note right of ASKED");
    expect(written).not.toContain("style ASKED");
    expect(written).not.toContain("class ASKED");
    expect(written).toContain("class REVIEW attention");
    expect(shapeOf(readDiagram(written))).toEqual(shapeOf({ ...edited, text: written }));
  });

  it("drops a note with the state it belongs to, and keeps one whose state survives", () => {
    const drawn = readDiagram(NOTE_WITH_PROSE);

    const written = writeDiagram(withoutState(drawn, "RETIRED"));

    // The note belongs to CLOSED, which the edit kept, so it stands whole —
    // body included, though the body quotes a class line and names RETIRED.
    expect(written).toContain("note right of CLOSED");
    expect(written).toContain("      class RETIRED decorative");
    // The note of the removed state, and the assignment naming it, are gone.
    expect(written).not.toContain("note right of RETIRED");
    expect(written).not.toMatch(/^ {4}class RETIRED/m);
    expect(shapeOf(readDiagram(written)).states).toEqual(["OPEN", "CLOSED"]);
  });

  it("writes the shape of a diagram whose text is gone, as the shape says", () => {
    const drawn = readDiagram("stateDiagram-v2\n[*] --> A\nA --> B\nB --> [*]\n");
    const edited: Diagram = { ...drawn, text: "" };

    expect(shapeOf(readDiagram(writeDiagram(edited)))).toEqual(shapeOf(edited));
  });

  it.each(["constructor", "toString", "hasOwnProperty"])(
    "writes and reads back a state named `%s`, inventing no description for it",
    (name) => {
      const drawn = readDiagram(`stateDiagram-v2\n[*] --> ${name}\n${name} --> DONE\nDONE --> [*]\n`);

      const written = writeDiagram(drawn);

      expect(shapeOf(readDiagram(written))).toEqual(shapeOf(drawn));
      expect(Object.keys(readDiagram(written).labels)).toEqual([]);
      expect(written).not.toContain("native code");
    },
  );

  it("writes a state no transition draws after the last transition", () => {
    const drawn = readDiagram(NOTE_TO_PLAN);
    const edited: Diagram = { ...drawn, states: [...drawn.states, "EXTRA"], terminal: [...drawn.terminal, "EXTRA"] };

    const lines = writeDiagram(edited).split("\n").map((line) => line.trim());
    const last = lines.map((line) => line.includes("-->") && !line.includes("[*]")).lastIndexOf(true);
    const added = lines.indexOf("EXTRA --> [*]");

    expect(added).toBeGreaterThan(last);
    expect(readDiagram(lines.join("\n")).terminal).toContain("EXTRA");
  });
});

describe("what the writer refuses, naming it", () => {
  const failureOf = (diagram: Diagram): string => {
    try {
      writeDiagram(diagram);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    throw new Error("it was written");
  };

  const refusal = (edited: (drawn: Diagram) => Diagram): string => failureOf(edited(readDiagram(NOTE_TO_PLAN)));

  it("refuses a state name the subset does not read", () => {
    expect(refusal((drawn) => ({ ...drawn, states: [...drawn.states, "a state"] }))).toMatch(/`a state` is not a state name/);
  });

  it("refuses a name Mermaid reads as a keyword, in any case", () => {
    expect(refusal((drawn) => ({ ...drawn, states: [...drawn.states, "Style"] }))).toMatch(/`Style` is a word Mermaid reads as a keyword/);
  });

  it("refuses a description that would close its own quotes", () => {
    const state = readDiagram(NOTE_TO_PLAN).states[1]!;
    expect(refusal((drawn) => ({ ...drawn, labels: { ...drawn.labels, [state]: 'a "quoted" description' } }))).toMatch(/no double quote/);
  });

  it("refuses a description on two lines", () => {
    const state = readDiagram(NOTE_TO_PLAN).states[1]!;
    expect(refusal((drawn) => ({ ...drawn, labels: { ...drawn.labels, [state]: "one\ntwo" } }))).toMatch(/one line/);
  });

  it("refuses a label with a space at either edge", () => {
    expect(refusal((drawn) => ({ ...drawn, transitions: drawn.transitions.map((edge, at) => (at === 0 ? { ...edge, label: " a label" } : edge)) })))
      .toMatch(/no space at either edge/);
  });

  it("refuses a label on two lines", () => {
    expect(refusal((drawn) => ({ ...drawn, transitions: drawn.transitions.map((edge, at) => (at === 0 ? { ...edge, label: "one\ntwo" } : edge)) })))
      .toMatch(/one line/);
  });

  it("refuses a diagram with nowhere for the work to end", () => {
    expect(refusal((drawn) => ({ ...drawn, terminal: [] }))).toMatch(/where the work ends/);
  });

  it("refuses a class naming a state no line draws", () => {
    expect(refusal((drawn) => ({ ...drawn, waiting: [...drawn.waiting, "GHOST"] }))).toMatch(/`GHOST` is in the `waiting` class/);
  });

  it("refuses a state the diagram draws twice", () => {
    const drawn = readDiagram(NOTE_TO_PLAN);
    const twice = drawn.states[0]!;

    expect(failureOf({ ...drawn, states: [...drawn.states, twice] })).toContain(`\`${twice}\` is drawn twice`);
  });

  it("refuses an empty label, which could not survive a round trip", () => {
    expect(refusal((drawn) => ({ ...drawn, transitions: drawn.transitions.map((edge, at) => (at === 0 ? { ...edge, label: "" } : edge)) })))
      .toMatch(/is labelled empty/);
  });

  it("refuses fork metadata that disagrees with the lanes it draws", () => {
    const drawn = readDiagram(LANES);
    const edited: Diagram = { ...drawn, forks: { split: { lanes: ["TASK_A", "TASK_B"], join: "merge" } } };

    expect(() => writeDiagram(edited)).toThrow(/fork `split`/);
  });

  it("refuses fork metadata whose join the lanes never reach", () => {
    const drawn = readDiagram(LANES);
    const edited: Diagram = { ...drawn, forks: { split: { lanes: ["TASK_A", "TASK_B", "TASK_C"], join: "INTEGRATED" } } };

    expect(() => writeDiagram(edited)).toThrow(/INTEGRATED/);
  });

  it("refuses a join the drawing reaches from outside its fork", () => {
    const drawn = readDiagram(LANES);
    const edited: Diagram = {
      ...drawn,
      transitions: [...drawn.transitions, { from: "PLANNED", to: "merge" }],
    };

    expect(() => writeDiagram(edited)).toThrow(/merge/);
  });
});

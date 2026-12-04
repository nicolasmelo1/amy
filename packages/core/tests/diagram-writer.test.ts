import { describe, expect, it } from "vitest";
import { Diagram, readDiagram, writeDiagram } from "../src/index.js";
import { ESCALATING, LANES, NOTE_TO_PLAN } from "./diagrams.js";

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

/** The lines amy leaves to the renderer, in the order the text holds them. */
function leftToTheRenderer(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line === "" || /^(%%|classDef\s|style\s|direction\s|accTitle\s*:|accDescr\b|note\s)/.test(line));
}

describe("a diagram is written as it is read", () => {
  it.each([
    ["the plan's own diagram", NOTE_TO_PLAN],
    ["every class and every line left to the renderer", ESCALATING],
    ["a fork of three lanes that meet at a join", LANES],
  ])("%s reads back the same after a write", (_name, text) => {
    const first = readDiagram(text);

    expect(shapeOf(readDiagram(writeDiagram(first)))).toEqual(shapeOf(first));
  });

  it("keeps every line amy does not read, in the place it stood", () => {
    const written = writeDiagram(readDiagram(ESCALATING));

    expect(leftToTheRenderer(written)).toEqual(leftToTheRenderer(ESCALATING));
  });

  it("drops the lines naming a state the edit removed, and writes a file the reader accepts", () => {
    const drawn = readDiagram(ESCALATING);
    const edited: Diagram = {
      ...drawn,
      states: drawn.states.filter((state) => state !== "ASKED"),
      anywhere: [],
      returns: [],
      attention: drawn.attention.filter((state) => state !== "ASKED"),
      transitions: drawn.transitions.filter((edge) => edge.from !== "ASKED" && edge.to !== "ASKED"),
    };

    const written = writeDiagram(edited);

    expect(written).not.toContain("ASKED");
    expect(written).toContain("note left of REVIEW");
    expect(shapeOf(readDiagram(written))).toEqual(shapeOf({ ...edited, text: written }));
  });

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
  const refusal = (edited: (drawn: Diagram) => Diagram): string => {
    try {
      writeDiagram(edited(readDiagram(NOTE_TO_PLAN)));
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    throw new Error("it was written");
  };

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
});

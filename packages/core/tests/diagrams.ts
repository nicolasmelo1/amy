// Diagrams the reader and the oracle are both held to.
import { DIAGRAM_CLASSES, Diagram } from "../src/index.js";

/** The diagram the plan draws: two ways out of the first state, a check that can send work back, two ends. */
export const NOTE_TO_PLAN = `stateDiagram-v2
    classDef waiting stroke-dasharray: 4 4

    [*] --> NOTED
    NOTED --> DECLINED: not a repository I write into
    NOTED --> DRAFTED
    DRAFTED --> CHECKED
    DRAFTED --> DECLINED: no draft in the attempts allowed
    CHECKED --> DRAFTED: check is red
    CHECKED --> PR_OPEN
    PR_OPEN --> DONE
    DONE --> [*]
    DECLINED --> [*]

    class NOTED waiting
`;

/** Every class amy reads, beside the prose a reader elsewhere sees. */
export const ESCALATING = `---
title: escalating
---
stateDiagram-v2
    direction LR
    %% the owner is asked from anywhere, and the work resumes where it stopped
    accTitle: escalating
    accDescr {
      a workflow that hands work to its owner
    }
    [*] --> WORKING
    WORKING --> REVIEW : a pull request exists
    REVIEW --> DONE
    ASKED --> REVIEW
    DONE --> [*]
    note right of ASKED : reached from any state, returns where it was
    note left of REVIEW
      waits on the reviewer
    end note
    classDef attention fill:#fdd
    style WORKING stroke-width:2px
    class REVIEW waiting
    class ASKED anywhere
    class ASKED,REVIEW attention
    class ASKED returns
    class WORKING decorative
    class WORKING,REVIEW decorative
    class ASKED decorative
`;

/**
 * A note is prose, whatever it quotes: the body names a state the edit below
 * removes, and a line drawn in Mermaid's own syntax, and the note is still
 * the surviving state's.
 */
export const NOTE_WITH_PROSE = `%% drawn by hand, above the header
stateDiagram-v2
    [*] --> OPEN
    OPEN --> CLOSED
    RETIRED --> CLOSED
    CLOSED --> [*]
    note right of CLOSED
      class RETIRED decorative
      the old drawing still says so
    end note
    note right of RETIRED
      reached from anywhere
      and never drawn again
    end note
    class RETIRED anywhere
    class RETIRED decorative
`;

/** The plan's own fork of three lanes, each a call, meeting at one join. */
export const LANES = `stateDiagram-v2
    state split <<fork>>
    state merge <<join>>
    [*] --> PLANNED
    PLANNED --> split
    split --> TASK_A
    split --> TASK_B
    split --> TASK_C
    TASK_A --> merge: DONE
    TASK_A --> merge: DECLINED
    TASK_B --> merge: DONE
    TASK_B --> merge: DECLINED
    TASK_C --> merge: DONE
    TASK_C --> merge: DECLINED
    merge --> INTEGRATED: every lane is done
    merge --> ESCALATED: a lane declined
    INTEGRATED --> [*]
    ESCALATED --> [*]
    class TASK_A, TASK_B, TASK_C call
`;

/** Everything the reader holds about a diagram, but the text it came from. */
export function shapeOf(diagram: Diagram) {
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

/**
 * What a diagram means, with the lists the reader orders by the lines that
 * name each state compared as the sets they are.
 *
 * A state stands where the line naming it first stands, so an edit that takes
 * that line moves the state later: the shape is the same, and only the text
 * that carries it moved. A round trip that changes nothing is held to the
 * stricter `shapeOf`.
 */
export function meaningOf(diagram: Diagram) {
  const sorted = (list: readonly string[]): string[] => [...list].sort();
  return {
    states: sorted(diagram.states),
    initial: diagram.initial,
    terminal: sorted(diagram.terminal),
    waiting: sorted(diagram.waiting),
    attention: sorted(diagram.attention),
    anywhere: sorted(diagram.anywhere),
    returns: sorted(diagram.returns),
    calls: sorted(diagram.calls),
    verified: sorted(diagram.verified),
    sendsBack: sorted(diagram.sendsBack),
    step: sorted(diagram.step),
    forks: diagram.forks,
    labels: diagram.labels,
    transitions: diagram.transitions,
  };
}

/** The same diagram with one state taken out of every field that names it, the edit a canvas makes. */
export function withoutState(drawn: Diagram, removed: string): Diagram {
  const kept = (list: readonly string[]): string[] => list.filter((state) => state !== removed);
  return {
    ...drawn,
    states: kept(drawn.states),
    terminal: kept(drawn.terminal),
    waiting: kept(drawn.waiting),
    attention: kept(drawn.attention),
    anywhere: kept(drawn.anywhere),
    returns: kept(drawn.returns),
    calls: kept(drawn.calls),
    verified: kept(drawn.verified),
    sendsBack: kept(drawn.sendsBack),
    step: kept(drawn.step),
    transitions: drawn.transitions.filter((edge) => edge.from !== removed && edge.to !== removed),
    labels: Object.fromEntries(Object.entries(drawn.labels).filter(([state]) => state !== removed)),
    forks: Object.fromEntries(Object.entries(drawn.forks).filter(([fork, met]) =>
      fork !== removed && met.join !== removed && !met.lanes.includes(removed))),
  };
}

/** A line a renderer reads and amy does not: a comment, styling, a note, an accessibility description. */
const RENDERER_LINE = /^(%%|classDef\s|style\s|direction\s|accTitle\s*:|accDescr\b|note\s)/;

/** Whether the line is prose amy carries: a comment, styling, a block, a blank, or a class of somebody else's. */
export function proseLine(line: string): boolean {
  if (line === "" || line === "end note") return true;
  if (RENDERER_LINE.test(line)) return true;
  const marked = /^class\s+.+?\s+(\S+)$/.exec(line.replace(/;$/, ""));
  return marked !== null && !(DIAGRAM_CLASSES as readonly string[]).includes(marked[1]!);
}

/** A read line without the spacing the writer is free to normalize. */
function structuralKey(line: string): string {
  const trimmed = line.replace(/;$/, "").trim();
  const at = trimmed.indexOf("-->");
  if (at >= 0) {
    const from = trimmed.slice(0, at).trim();
    const rest = trimmed.slice(at + 3);
    const colon = rest.indexOf(":");
    const to = (colon < 0 ? rest : rest.slice(0, colon)).trim();
    const label = colon < 0 ? "" : rest.slice(colon + 1).trim();
    return label === "" ? `${from} --> ${to}` : `${from} --> ${to}: ${label}`;
  }
  const marked = /^class\s+(.+?)\s+(\S+)$/.exec(trimmed);
  if (marked !== null) return `class ${marked[1]!.split(",").map((state) => state.trim()).join(",")} ${marked[2]}`;
  return trimmed;
}

/** One line of the body, and whether amy carries it rather than reading it. */
interface BodyLine {
  readonly text: string;
  readonly prose: boolean;
}

/** The body of one text, from its header on, each line marked as prose or as a line amy reads. */
function bodyLines(text: string): readonly BodyLine[] {
  const lines = text.split("\n");
  let block = "";
  const body: BodyLine[] = [];
  for (const raw of lines.slice(lines.findIndex((line) => line.trim() === "stateDiagram-v2") + 1)) {
    const line = raw.trim();
    if (block !== "") {
      if ((block === "note" && line === "end note") || (block === "accDescr" && line.endsWith("}"))) block = "";
      body.push({ text: line, prose: true });
      continue;
    }
    if (/^note\s+(left|right)\s+of\s+\S+\s*$/.test(line)) block = "note";
    else if (/^accDescr\s*\{/.test(line) && !line.endsWith("}")) block = "accDescr";
    body.push({ text: line, prose: block !== "" || proseLine(line) });
  }
  return body;
}

/**
 * Every run of prose the body holds, keyed by the read line in front of it.
 *
 * Two texts with the same anchors keep the same unread lines standing in the
 * same places: the shape may be regenerated around them, and nothing amy does
 * not read may move across a line amy does.
 */
export function proseAnchors(text: string): readonly (readonly [string, string])[] {
  const anchors: [string, string][] = [];
  let structural = "";
  let run: string[] = [];
  const flush = (): void => {
    if (run.length > 0) anchors.push([structural, run.join("\n")]);
    run = [];
  };
  for (const line of bodyLines(text)) {
    if (line.prose) {
      run.push(line.text);
      continue;
    }
    flush();
    structural = structuralKey(line.text);
  }
  flush();
  // The writer normalizes the blank tail of a file, and nothing else: the
  // blank lines closing the text are not lines it dropped.
  const last = anchors.at(-1);
  if (last !== undefined) {
    const trimmed = last[1].replace(/\n+$/, "");
    if (trimmed === "") anchors.pop();
    else anchors[anchors.length - 1] = [last[0], trimmed];
  }
  return anchors;
}

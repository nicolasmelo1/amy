/**
 * A workflow's shape, read from the Mermaid `stateDiagram-v2` beside it.
 *
 * amy reads a subset of Mermaid, and every line of it is ordinary Mermaid, so
 * the file renders on GitHub and in Obsidian with nothing installed. The
 * reader is amy's own: the subset is a handful of line forms, smaller than
 * the dependency that would replace it, and the core has none.
 */

import { DiagramError } from "./errors.js";

/** The file a workflow's directory holds beside its entry. */
export const DIAGRAM_FILE = "workflow.mmd";

/** One arrow the diagram draws. A label is prose for a reader; amy does not interpret it. */
export interface DrawnTransition {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
}

export interface Diagram {
  /** Every state the diagram draws, the initial one first, then in the order they appear. */
  readonly states: readonly string[];
  readonly initial: string;
  readonly terminal: readonly string[];
  /** Nothing moves until the world does. */
  readonly waiting: readonly string[];
  /** It waits on the person whose work it is. */
  readonly attention: readonly string[];
  /** Any state that is not terminal may move to it. */
  readonly anywhere: readonly string[];
  /** It leaves to the state the record came from. */
  readonly returns: readonly string[];
  /** It calls another workflow, and its edges out are named for where that one ends. */
  readonly calls: readonly string[];
  /** Its step declares a verify, so a reply that completed can still climb. */
  readonly verified: readonly string[];
  /** Work that comes back from here is counted against its own origins. */
  readonly sendsBack: readonly string[];
  /** Its state runs one action, and each of its edges is labelled with an outcome that action may report. */
  readonly step: readonly string[];
  /**
   * Every `<<fork>>`, with the lanes drawn out of it and the `<<join>>` they
   * all lead to. A record waits in the fork while its lanes run, each lane a
   * call of its own, and moves to the join when every one has ended.
   */
  readonly forks: Readonly<Record<string, Fork>>;
  /** A state's description, from `state "…" as NAME`: prose for a reader, never read as a binding. */
  readonly labels: Readonly<Record<string, string>>;
  readonly transitions: readonly DrawnTransition[];
  /** The file as it was read, so every view draws the same text. */
  readonly text: string;
}

/** One `<<fork>>`: the lanes it starts, in the order they are drawn, and the join they meet at. */
export interface Fork {
  readonly lanes: readonly string[];
  readonly join: string;
}

/** The classes amy reads. Any other class is left for whoever renders the file. */
export const DIAGRAM_CLASSES = ["waiting", "attention", "anywhere", "returns", "call", "verified", "sendsBack", "step"] as const;
type DiagramClass = (typeof DIAGRAM_CLASSES)[number];

const START = "[*]";
/** A state is a name of letters, digits and underscores; `[*]` is where work starts and ends. */
const END = /^(?:[A-Za-z_]\w*|\[\*\])$/;
const NAME = /^[A-Za-z_]\w*$/;
/** `state "a description" as NAME`, which names a state and draws nothing. */
const DESCRIBED = /^state\s+"([^"]*)"\s+as\s+([A-Za-z_]\w*)\s*$/;
/** `state NAME <<fork>>` or `state NAME <<join>>`: where lanes split, and where they meet again. */
const PSEUDO = /^state\s+([A-Za-z_]\w*)\s+<<(fork|join)>>\s*$/;
/**
 * Names Mermaid's state grammar takes as keywords, compared without case: a
 * state called one of them would mount and never render.
 */
const RESERVED = new Set(["class", "classdef", "click", "default", "href", "note", "scale", "state", "statediagram", "style"]);

/**
 * Constructs a record in one flat state cannot be in, refused by name rather
 * than drawn as something the machine does not do.
 */
const REFUSED: readonly [RegExp, string][] = [
  [/^state\s+.*\{\s*$/, "a composite state is not read: a record is in one flat state"],
  [/^\}\s*$/, "a composite state is not read: a record is in one flat state"],
  [/<<choice>>/, "`<<choice>>` is not read: the decision is code, and the diagram draws where it can lead"],
  [/<<fork>>/, "`<<fork>>` is read only as `state NAME <<fork>>`, on a line of its own"],
  [/<<join>>/, "`<<join>>` is read only as `state NAME <<join>>`, on a line of its own"],
  [/^--\s*$/, "a concurrent region is not read: a record is in one state at a time"],
  [/:::/, "the `:::` class shorthand is not read; write `class STATE name` on a line of its own"],
];

/** Lines that are for whoever renders the file, and say nothing about where work can go. */
const LEFT_FOR_THE_RENDERER: readonly RegExp[] = [
  /^%%/,
  /^classDef\s/,
  /^style\s/,
  /^direction\s+(TB|BT|LR|RL)\s*$/,
  /^accTitle\s*:/,
  /^accDescr\s*:/,
  /^note\s+(left|right)\s+of\s+[^\s:]+\s*:/,
];

interface Reading {
  readonly states: string[];
  readonly initial: string[];
  readonly terminal: Set<string>;
  readonly classes: Map<DiagramClass, Set<string>>;
  /** Every state a line names outside an arrow — a class, a style, a note — and the first line naming it. */
  readonly named: Map<string, number>;
  readonly labels: Record<string, string>;
  readonly transitions: DrawnTransition[];
  readonly forks: Set<string>;
  readonly joins: Set<string>;
}

/**
 * Reads the subset, or refuses with the line that is outside it.
 *
 * `source` names the file in a refusal, for a caller that knows where it
 * came from.
 */
export function readDiagram(text: string, source = DIAGRAM_FILE): Diagram {
  const reading: Reading = {
    states: [],
    initial: [],
    terminal: new Set(),
    classes: new Map(DIAGRAM_CLASSES.map((name) => [name, new Set<string>()])),
    named: new Map(),
    // A state is a name Mermaid allows, and `constructor` is one: a record
    // with no prototype keeps such a name from answering with an inherited
    // member instead of the description it has, or has none.
    labels: Object.create(null) as Record<string, string>,
    transitions: [],
    forks: new Set(),
    joins: new Set(),
  };
  for (const unit of unitsOf(text, source).units) {
    for (const state of namedIn(unit)) if (!reading.named.has(state)) reading.named.set(state, unit.at);
    fold(unit, reading);
  }

  return settle(reading, text, source);
}

/** A Mermaid front-matter block (`---` … `---`) ahead of the header is configuration for the renderer. */
function frontMatterEnd(lines: readonly string[]): number {
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first < 0 || lines[first]!.trim() !== "---") return 0;
  const close = lines.findIndex((line, at) => at > first && line.trim() === "---");
  return close < 0 ? lines.length : close + 1;
}

function header(lines: readonly string[], from: number, source: string): number {
  for (let index = from; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (line === "" || line.startsWith("%%")) continue;
    if (line === "stateDiagram-v2") return index + 1;
    throw new DiagramError(index + 1, `the first line is \`${line}\`, and amy reads a \`stateDiagram-v2\``, source);
  }
  throw new DiagramError(0, "it is empty, and amy reads a `stateDiagram-v2`", source);
}

/** A multi-line `note … end note` or `accDescr { … }` is prose, skipped whole. Returns the index of its last line. */
function blockEnd(lines: readonly string[], index: number, line: string, source: string): number | undefined {
  if (/^note\s+(left|right)\s+of\s+[^\s:]+\s*$/.test(line)) {
    return closingLine(lines, index, (next) => next === "end note", "a `note` is never closed with `end note`", source);
  }
  if (!/^accDescr\s*\{/.test(line)) return undefined;
  return /\}\s*$/.test(line) ? index : closingLine(lines, index, (next) => /\}\s*$/.test(next), "an `accDescr {` is never closed with `}`", source);
}

/**
 * The line a block closes on. One left open is refused at the line that
 * opened it: Mermaid would not draw it, and what follows would be read as
 * prose rather than as states.
 */
function closingLine(lines: readonly string[], index: number, closes: (line: string) => boolean, unclosed: string, source: string): number {
  for (let at = index + 1; at < lines.length; at += 1) {
    if (closes(lines[at]!.trim())) return at;
  }
  throw new DiagramError(index + 1, unclosed, source);
}

/**
 * One unit of the file: a line amy reads, or the lines it leaves to whoever
 * renders it — a comment, a style, a note and its body — carried as they
 * stood.
 *
 * `at` is the line the unit starts on, so a refusal names the file's own line.
 */
type Unit =
  | { readonly kind: "prose"; readonly at: number; readonly lines: readonly string[]; readonly names: readonly string[] }
  | { readonly kind: "start"; readonly at: number; readonly to: string; readonly label?: string }
  | { readonly kind: "end"; readonly at: number; readonly state: string; readonly label?: string }
  | { readonly kind: "edge"; readonly at: number; readonly from: string; readonly to: string; readonly label?: string }
  | { readonly kind: "described"; readonly at: number; readonly state: string; readonly label: string }
  | { readonly kind: "pseudo"; readonly at: number; readonly state: string; readonly which: "fork" | "join" }
  | { readonly kind: "class"; readonly at: number; readonly states: readonly string[]; readonly name: string };

interface Text {
  /** A front-matter block, which is configuration for the renderer. */
  readonly front: readonly string[];
  /** What stands ahead of the header: a comment, a blank. */
  readonly before: readonly string[];
  readonly units: readonly Unit[];
}

/** The text split into the units the reader folds and the writer puts back. */
function unitsOf(text: string, source: string): Text {
  const lines = text.split(/\r?\n/);
  const start = frontMatterEnd(lines);
  const index = header(lines, start, source);
  const units: Unit[] = [];
  for (let at = index; at < lines.length; at += 1) {
    const line = lines[at]!.trim();
    const number = at + 1;
    if (line === "") {
      units.push({ kind: "prose", at: number, lines: [lines[at]!], names: [] });
      continue;
    }
    // A block is prose whole: a note's body says nothing about where work can
    // go, whatever Mermaid syntax it quotes.
    const end = blockEnd(lines, at, line, source);
    if (end !== undefined) {
      units.push({ kind: "prose", at: number, lines: lines.slice(at, end + 1), names: namedBy(line) });
      at = end;
      continue;
    }
    units.push(unitOf(line, lines[at]!, number, source));
  }
  return { front: lines.slice(0, start), before: lines.slice(start, index - 1), units };
}

/** One line, read as what it draws or as prose, or the refusal of a line outside the subset. */
function unitOf(line: string, raw: string, at: number, source: string): Unit {
  // Prose first: a comment, a note or a label may mention `<<choice>>` or
  // `:::` without drawing either.
  if (LEFT_FOR_THE_RENDERER.some((pattern) => pattern.test(line))) {
    return { kind: "prose", at, lines: [raw], names: namedBy(line) };
  }
  // A description is prose too, whatever it mentions.
  const described = DESCRIBED.exec(line);
  if (described) return { kind: "described", at, state: described[2]!, label: described[1]! };
  const pseudo = PSEUDO.exec(line);
  if (pseudo) return { kind: "pseudo", at, state: pseudo[1]!, which: pseudo[2] as "fork" | "join" };
  const drawn = withoutLabel(line);
  for (const [pattern, reason] of REFUSED) {
    if (pattern.test(drawn)) throw new DiagramError(at, reason, source);
  }

  const arrow = arrowIn(line);
  if (arrow) return arrowUnit(arrow, at, source);

  const marked = classIn(line);
  if (marked) {
    // A class amy does not read is somebody else's: kept as it stood, naming
    // the states it decorates so a state the edit removed takes it with it.
    return (DIAGRAM_CLASSES as readonly string[]).includes(marked.name)
      ? { kind: "class", at, states: marked.states, name: marked.name }
      : { kind: "prose", at, lines: [raw], names: marked.states };
  }

  throw new DiagramError(at, `\`${line}\` is not a line amy reads; it reads \`A --> B\`, \`[*] --> A\`, \`A --> [*]\`, \`class A name\` and \`state "description" as A\``, source);
}

/** An arrow, as the one line form it is: where work starts, where it ends, or a step between two states. */
function arrowUnit(arrow: { readonly from: string; readonly to: string; readonly label?: string }, at: number, source: string): Unit {
  if (arrow.from === START && arrow.to === START) throw new DiagramError(at, "`[*] --> [*]` draws no state", source);
  for (const end of [arrow.from, arrow.to]) {
    if (RESERVED.has(end.toLowerCase())) {
      throw new DiagramError(at, `\`${end}\` is a word Mermaid reads as a keyword, in any case, not as a state; name the state something else`, source);
    }
  }
  if (arrow.from === START) return { kind: "start", at, to: arrow.to, ...(arrow.label === undefined ? {} : { label: arrow.label }) };
  if (arrow.to === START) return { kind: "end", at, state: arrow.from, ...(arrow.label === undefined ? {} : { label: arrow.label }) };
  return { kind: "edge", at, from: arrow.from, to: arrow.to, ...(arrow.label === undefined ? {} : { label: arrow.label }) };
}

/** Every state a unit names outside an arrow: what has to be a state the diagram draws. */
function namedIn(unit: Unit): readonly string[] {
  switch (unit.kind) {
    case "prose": return unit.names;
    case "described": return [unit.state];
    case "pseudo": return [unit.state];
    case "class": return unit.states;
    default: return [];
  }
}

/** What one unit says about where work can go. */
function fold(unit: Unit, reading: Reading): void {
  switch (unit.kind) {
    case "prose": return;
    case "described":
      reading.labels[unit.state] = unit.label;
      return;
    case "pseudo":
      (unit.which === "fork" ? reading.forks : reading.joins).add(unit.state);
      return;
    case "class":
      readClass(unit.states, unit.name, reading);
      return;
    case "start":
      reading.initial.push(unit.to);
      see(reading, unit.to);
      return;
    case "end":
      see(reading, unit.state);
      reading.terminal.add(unit.state);
      return;
    case "edge": {
      see(reading, unit.from);
      see(reading, unit.to);
      const said = unit.label?.trim();
      reading.transitions.push(said ? { from: unit.from, to: unit.to, label: said } : { from: unit.from, to: unit.to });
      return;
    }
  }
}

/** An arrow's line up to its label: the label's first colon is one with no colon beside it. */
function withoutLabel(line: string): string {
  const at = line.indexOf("-->");
  if (at < 0) return line;
  const label = line.slice(at + 3).search(/(?<!:):(?!:)/);
  return label < 0 ? line : line.slice(0, at + 3 + label);
}

/**
 * The states a line names without drawing them: a `class` of any name, a
 * `style`, a `note`. Each has to be a state an arrow draws, or the diagram
 * renders a state the workflow does not have.
 */
function namedBy(line: string): string[] {
  const marked = classIn(line);
  if (marked) return marked.states;
  const styled = /^style\s+(\S+)\s/.exec(line);
  if (styled) return styled[1]!.split(",").map((state) => state.trim());
  const described = DESCRIBED.exec(line);
  if (described) return [described[2]!];
  const pseudo = PSEUDO.exec(line);
  if (pseudo) return [pseudo[1]!];
  const noted = /^note\s+(?:left|right)\s+of\s+([^\s:]+)/.exec(line);
  return noted ? [noted[1]!] : [];
}

/** `A --> B`, or `A --> B: label`. Everything after the first colon is the label, arrows included. */
function arrowIn(line: string): { from: string; to: string; label?: string } | undefined {
  const at = line.indexOf("-->");
  if (at < 0) return undefined;
  const rest = line.slice(at + 3);
  const colon = rest.indexOf(":");
  const from = line.slice(0, at).trim();
  const to = (colon < 0 ? rest : rest.slice(0, colon)).trim();
  if (!END.test(from) || !END.test(to)) return undefined;
  return colon < 0 ? { from, to } : { from, to, label: rest.slice(colon + 1) };
}

/** `class A,B name`. */
function classIn(line: string): { states: string[]; name: string } | undefined {
  const words = /^class\s+(.+)\s+(\S+)$/.exec(line.replace(/;$/, "").trim());
  if (!words) return undefined;
  const states = words[1]!.split(",").map((state) => state.trim());
  const name = words[2]!;
  return states.every((state) => NAME.test(state)) && NAME.test(name) ? { states, name } : undefined;
}

function readClass(states: readonly string[], name: string, reading: Reading): void {
  if (!(DIAGRAM_CLASSES as readonly string[]).includes(name)) return;
  for (const state of states) {
    reading.classes.get(name as DiagramClass)!.add(state);
  }
}

function see(reading: Reading, state: string): void {
  if (!reading.states.includes(state)) reading.states.push(state);
}

function settle(reading: Reading, text: string, source: string): Diagram {
  if (reading.initial.length === 0) throw new DiagramError(0, "no `[*] --> STATE` names the initial state", source);
  if (reading.initial.length > 1) {
    throw new DiagramError(0, `\`[*]\` leads to ${reading.initial.map((state) => `\`${state}\``).join(" and ")}; a workflow starts in one state`, source);
  }
  for (const [state, line] of reading.named) {
    if (!reading.states.includes(state)) throw new DiagramError(line, `\`${state}\` is named here, and no transition draws it`, source);
  }
  if (reading.terminal.size === 0) throw new DiagramError(0, "no `STATE --> [*]` names a state where the work ends", source);

  const initial = reading.initial[0]!;
  // The states in one order — where work starts, then where each is first
  // named — and every list the reader keeps in that order, so a diagram's
  // fields agree with each other.
  const states = [initial, ...reading.states.filter((state) => state !== initial)];
  const of = (name: DiagramClass) => states.filter((state) => reading.classes.get(name)!.has(state));
  return {
    states,
    initial,
    terminal: states.filter((state) => reading.terminal.has(state)),
    waiting: of("waiting"),
    attention: of("attention"),
    anywhere: of("anywhere"),
    returns: of("returns"),
    calls: of("call"),
    verified: of("verified"),
    sendsBack: of("sendsBack"),
    step: of("step"),
    forks: forksOf(reading, source),
    labels: reading.labels,
    transitions: reading.transitions,
    text,
  };
}

/**
 * Every fork with its lanes and the join they meet at, or the refusal that
 * names what is drawn wrong.
 *
 * A record is in one state at a time, and that stays true: the record waits
 * in the fork, and every lane is a call, so each one is a record of its own.
 * A lane that is not a call, a lane whose edges lead anywhere but the join,
 * and a join some lane never reaches would each be a drawing of something the
 * machine does not do.
 */
function forksOf(reading: Reading, source: string): Record<string, Fork> {
  const refuse = (why: string): never => {
    throw new DiagramError(0, why, source);
  };
  for (const state of [...reading.forks, ...reading.joins]) pseudoFits(reading, state, refuse);
  const forks: Record<string, Fork> = {};
  const laned = new Set<string>();
  for (const fork of reading.forks) forks[fork] = forkOf(reading, fork, laned, refuse);
  for (const join of reading.joins) joinFits(reading, join, forks, refuse);
  return forks;
}

type Refuse = (why: string) => never;

const out = (reading: Reading, state: string) => reading.transitions.filter((edge) => edge.from === state);
const into = (reading: Reading, state: string) => reading.transitions.filter((edge) => edge.to === state);

/** A fork or a join is one or the other, never where work starts or ends, and never a call. */
function pseudoFits(reading: Reading, state: string, refuse: Refuse): void {
  if (reading.forks.has(state) && reading.joins.has(state)) refuse(`\`${state}\` is drawn as a fork and as a join; a state is one or the other`);
  if (reading.initial.includes(state) || reading.terminal.has(state)) refuse(`\`${state}\` is a fork or a join, and work neither starts nor ends in one`);
  if (reading.classes.get("call")!.has(state)) refuse(`\`${state}\` is a fork or a join and a call; the lanes are the calls`);
  if (reading.classes.get("step")!.has(state)) refuse(`\`${state}\` is a fork or a join and a step; a step is a state of its own`);
}

/** One fork's lanes, each a call started only there, and the join every one of them leads to. */
function forkOf(reading: Reading, fork: string, laned: Set<string>, refuse: Refuse): Fork {
  const lanes = out(reading, fork).map((edge) => edge.to);
  if (lanes.length < 2) refuse(`the fork \`${fork}\` draws ${lanes.length} lane(s); a fork splits work into two or more, and one is a call`);
  for (const lane of lanes) laneFits(reading, fork, lane, laned, refuse);
  const join = [...new Set(lanes.flatMap((lane) => out(reading, lane).map((edge) => edge.to)))].find((state) => reading.joins.has(state));
  if (!join) return refuse(`the lanes of \`${fork}\` lead to no \`<<join>>\`; draw where they meet again`);
  for (const lane of lanes) meetsAt(reading, fork, lane, join, refuse);
  return { lanes, join };
}

function laneFits(reading: Reading, fork: string, lane: string, laned: Set<string>, refuse: Refuse): void {
  if (!reading.classes.get("call")!.has(lane)) refuse(`\`${lane}\` is a lane of the fork \`${fork}\` and not a call: every lane is a record of its own — add \`class ${lane} call\``);
  if (laned.has(lane)) refuse(`\`${lane}\` is drawn twice out of a fork; each lane is drawn once`);
  laned.add(lane);
  const from = into(reading, lane).map((edge) => edge.from).filter((state) => state !== fork);
  if (from.length > 0) refuse(`\`${lane}\` is a lane of \`${fork}\` and is also reached from \`${from[0]}\`; a lane starts only at its fork`);
}

/** Every end of a lane leads to its join, and nowhere else. */
function meetsAt(reading: Reading, fork: string, lane: string, join: string, refuse: Refuse): void {
  const edges = out(reading, lane);
  if (edges.length === 0) refuse(`\`${lane}\` is a lane of \`${fork}\` and never reaches the join \`${join}\``);
  const elsewhere = edges.find((edge) => edge.to !== join);
  if (elsewhere) refuse(`\`${lane} --> ${elsewhere.to}\` leaves a lane of \`${fork}\` for somewhere other than its join \`${join}\`; every end of a lane leads to the join`);
}

/** A join is where one fork's lanes meet, only they lead into it, and it leads somewhere. */
function joinFits(reading: Reading, join: string, forks: Record<string, Fork>, refuse: Refuse): void {
  const met = Object.values(forks).filter((fork) => fork.join === join);
  if (met.length !== 1) refuse(`the join \`${join}\` is ${met.length === 0 ? "reached by no fork's lanes" : "where two forks meet"}; a join is where one fork's lanes meet again`);
  const strays = into(reading, join).filter((edge) => !met[0]!.lanes.includes(edge.from));
  if (strays.length > 0) refuse(`\`${strays[0]!.from} --> ${join}\` reaches the join from outside its fork; only the lanes lead into a join`);
  if (out(reading, join).length === 0) refuse(`the join \`${join}\` leads nowhere; draw where the work goes once its lanes have met`);
}

/**
 * Whether the diagram connects one state to another.
 *
 * Drawn, or reached through a class: any state that is not terminal may
 * move to an `anywhere` state, and a `returns` state may leave to the state
 * the record came from, which `cameFrom` names.
 */
export function connects(diagram: Diagram, from: string, to: string, cameFrom?: string): boolean {
  if (diagram.transitions.some((edge) => edge.from === from && edge.to === to)) return true;
  // A record waits in the fork while its lanes run, and moves to the join
  // once they have met: the lines between are the lanes'.
  if (diagram.forks[from]?.join === to) return true;
  if (diagram.anywhere.includes(to) && !diagram.terminal.includes(from)) return true;
  return diagram.returns.includes(from) && cameFrom === to;
}

/** The state a record was in before it last entered `state`, read from its history. */
export function cameFrom(history: readonly { readonly from: string; readonly to: string }[], state: string): string | undefined {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]!.to === state) return history[index]!.from;
  }
  return undefined;
}

/**
 * The diagram with one state marked as where a piece of work is.
 *
 * Two ordinary Mermaid lines at the end, so the result renders wherever the
 * file does and a pull request comment shows where the work stands.
 */
export function markState(diagram: Diagram, state: string): string {
  if (!diagram.states.includes(state)) throw new Error(`the diagram draws no \`${state}\``);
  const text = diagram.text.replace(/\s*$/, "");
  return `${text}\n\n    classDef current stroke-width:3px,font-weight:bold\n    class ${state} current\n`;
}

/** What the writer has drawn so far, so what it has not is written after the last transition. */
interface Drawing {
  readonly lines: string[];
  /** The transitions it has drawn, by their place in the diagram. */
  readonly edges: Set<number>;
  /** The states whose `--> [*]` it has drawn. */
  readonly ends: Set<string>;
  readonly described: Set<string>;
  /** Every fork and join it has drawn. */
  readonly pseudo: Set<string>;
  /** The class memberships it has drawn, by class. */
  readonly classes: Map<string, Set<string>>;
  /** Every state a read line it drew names, so a state nothing draws gets a line of its own. */
  readonly drawn: Set<string>;
}

function newDrawing(): Drawing {
  return { lines: [], edges: new Set(), ends: new Set(), described: new Set(), pseudo: new Set(), classes: new Map(), drawn: new Set() };
}

/**
 * Writes a diagram back as Mermaid, or refuses one the reader could not have
 * produced.
 *
 * The shape is the structured fields and the text is the order. Every unit the
 * reader took from `diagram.text` is drawn where it stood, so a state keeps
 * the place the first line naming it gave it, and a comment stays between the
 * two arrows it was written between. A line amy does not read is carried as it
 * was — a note whole, body and all, and a class of somebody else's — unless it
 * names a state the edit removed, which drops it. Whatever the shape holds and
 * the text never drew — a new state, an arrow the edit added — is written
 * after the last transition, and what comes out is read back: a diagram the
 * reader would read differently is refused rather than silently changed.
 * Nothing here writes a file: a refused diagram is an error, and the caller's
 * file is its own business.
 */
export function writeDiagram(diagram: Diagram): string {
  refuseIllDrawn(diagram);
  const text = carried(diagram.text);
  const drawing = newDrawing();
  // A Diagram built by hand carries no text, and then no line says where work
  // starts: the shape does, and nothing else can.
  if (!text.units.some((unit) => unit.kind === "start")) {
    drawing.lines.push(`    [*] --> ${diagram.initial}`);
    drawing.drawn.add(diagram.initial);
  }
  for (const unit of text.units) place(unit, diagram, drawing);
  append(diagram, drawing);
  const written = `${[...text.front, ...text.before, "stateDiagram-v2", ...drawing.lines].join("\n").trimEnd()}\n`;
  refuseWhatItWouldReadBack(diagram, written);
  return written;
}

/** The text the diagram was read from, split into units; nothing when it is a text no reader knows. */
function carried(text: string): Text {
  try {
    return unitsOf(text, DIAGRAM_FILE);
  } catch {
    // A Diagram built by hand may carry no text, or a text from nobody's
    // file. There is then nothing to carry, and what is drawn is judged on
    // its own.
    return { front: [], before: [], units: [] };
  }
}

/** Draws one unit where it stood, or drops it because the edit took what it drew. */
function place(unit: Unit, diagram: Diagram, drawing: Drawing): void {
  switch (unit.kind) {
    case "prose": return keepProse(unit, diagram, drawing);
    case "start": return placeStart(unit, diagram, drawing);
    case "end": return placeEnd(unit, diagram, drawing);
    case "edge": return placeEdge(unit, diagram, drawing);
    case "described": return placeDescribed(unit, diagram, drawing);
    case "pseudo": return placePseudo(unit, diagram, drawing);
    case "class": return placeClass(unit, diagram, drawing);
  }
}

/** Carries a line amy does not read, unless it names a state the edit removed (S14). */
function keepProse(unit: Extract<Unit, { kind: "prose" }>, diagram: Diagram, drawing: Drawing): void {
  if (unit.names.some((state) => !diagram.states.includes(state))) return;
  drawing.lines.push(...unit.lines);
}

/** Where work starts, which a start line draws once, with the label the line carried. */
function placeStart(unit: Extract<Unit, { kind: "start" }>, diagram: Diagram, drawing: Drawing): void {
  const said = unit.to === diagram.initial ? unit.label?.trim() : undefined;
  drawing.lines.push(`    [*] --> ${diagram.initial}${said === undefined || said === "" ? "" : `: ${said}`}`);
  drawing.drawn.add(diagram.initial);
}

/**
 * Where work ends, unless the edit took that end or the state.
 *
 * The label on the line is prose the renderer shows and the diagram does not
 * hold, so it is carried with the line it was written on, as a start line's
 * is: the shape cannot say it back.
 */
function placeEnd(unit: Extract<Unit, { kind: "end" }>, diagram: Diagram, drawing: Drawing): void {
  if (!diagram.terminal.includes(unit.state) || !diagram.states.includes(unit.state)) return;
  const said = unit.label?.trim();
  drawing.lines.push(`    ${unit.state} --> [*]${said === undefined || said === "" ? "" : `: ${said}`}`);
  drawing.ends.add(unit.state);
  drawing.drawn.add(unit.state);
}

/** One arrow, drawn from the shape's own transition so an edited label is the one written. */
function placeEdge(unit: Extract<Unit, { kind: "edge" }>, diagram: Diagram, drawing: Drawing): void {
  const at = edgeIn(diagram, unit, drawing.edges);
  if (at === undefined) return;
  const edge = diagram.transitions[at]!;
  drawing.lines.push(`    ${edgeLine(edge)}`);
  drawing.edges.add(at);
  drawing.drawn.add(edge.from);
  drawing.drawn.add(edge.to);
}

/** A description, from the shape, which holds one per state. */
function placeDescribed(unit: Extract<Unit, { kind: "described" }>, diagram: Diagram, drawing: Drawing): void {
  const label = describedOf(diagram, unit.state);
  if (label === undefined || !diagram.states.includes(unit.state)) return;
  drawing.lines.push(`    state "${label}" as ${unit.state}`);
  drawing.described.add(unit.state);
}

/** A fork or a join, while the shape still draws it as the one it was. */
function placePseudo(unit: Extract<Unit, { kind: "pseudo" }>, diagram: Diagram, drawing: Drawing): void {
  if (pseudoOf(diagram).get(unit.state) !== unit.which) return;
  drawing.lines.push(`    state ${unit.state} <<${unit.which}>>`);
  drawing.pseudo.add(unit.state);
  drawing.drawn.add(unit.state);
}

/** A class line, naming the states of it that still wear it. */
function placeClass(unit: Extract<Unit, { kind: "class" }>, diagram: Diagram, drawing: Drawing): void {
  // A line naming a state that still wears the class is carried as it stood,
  // even where another line already gave it the same class.
  const worn = statesOfClass(diagram, unit.name as DiagramClass);
  const members = unit.states.filter((state) => worn.includes(state));
  if (members.length === 0) return;
  for (const state of members) wear(drawing, unit.name, state);
  drawing.lines.push(`    class ${members.join(",")} ${unit.name}`);
}

/** The transition a drawn arrow stands for, or nothing when the edit took it, preferring the one with the same label. */
function edgeIn(diagram: Diagram, unit: { readonly from: string; readonly to: string; readonly label?: string }, drawn: ReadonlySet<number>): number | undefined {
  const free = diagram.transitions
    .map((edge, at) => ({ edge, at }))
    .filter(({ at }) => !drawn.has(at))
    .filter(({ edge }) => edge.from === unit.from && edge.to === unit.to);
  const said = unit.label?.trim() ?? "";
  return (free.find(({ edge }) => (edge.label ?? "") === said) ?? free[0])?.at;
}

/** Everything the shape holds that the text did not draw: a new state, an arrow the edit added. */
function append(diagram: Diagram, drawing: Drawing): void {
  appendEdges(diagram, drawing);
  appendPseudo(diagram, drawing);
  appendUndrawn(diagram, drawing);
  appendEnds(diagram, drawing);
  appendDescriptions(diagram, drawing);
  appendClasses(diagram, drawing);
}

/** The transitions the text never drew, in the order the shape keeps them. */
function appendEdges(diagram: Diagram, drawing: Drawing): void {
  diagram.transitions.forEach((edge, at) => {
    if (drawing.edges.has(at)) return;
    draw(drawing, edgeLine(edge), edge.from, edge.to);
    drawing.edges.add(at);
  });
}

/** The forks and joins the text never drew. */
function appendPseudo(diagram: Diagram, drawing: Drawing): void {
  for (const [state, kind] of pseudoOf(diagram)) {
    if (drawing.pseudo.has(state)) continue;
    draw(drawing, `state ${state} <<${kind}>>`, state);
    drawing.pseudo.add(state);
  }
}

/** A state no transition draws is written after the last transition. */
function appendUndrawn(diagram: Diagram, drawing: Drawing): void {
  for (const state of diagram.states) {
    if (drawing.drawn.has(state)) continue;
    draw(drawing, endLine(diagram, state), state);
    drawing.ends.add(state);
  }
}

/** The ends the text never drew. */
function appendEnds(diagram: Diagram, drawing: Drawing): void {
  for (const state of diagram.terminal) {
    if (drawing.ends.has(state)) continue;
    draw(drawing, `${state} --> [*]`, state);
    drawing.ends.add(state);
  }
}

/** The descriptions the text never drew. */
function appendDescriptions(diagram: Diagram, drawing: Drawing): void {
  for (const state of diagram.states) {
    const label = describedOf(diagram, state);
    if (label === undefined || drawing.described.has(state)) continue;
    draw(drawing, `state "${label}" as ${state}`);
    drawing.described.add(state);
  }
}

/** The class memberships the text never drew, one line per class. */
function appendClasses(diagram: Diagram, drawing: Drawing): void {
  for (const [name, states] of classesOf(diagram)) {
    const missing = states.filter((state) => !wears(drawing, name, state));
    if (missing.length === 0) continue;
    for (const state of missing) wear(drawing, name, state);
    draw(drawing, `class ${missing.join(",")} ${name}`);
  }
}

function draw(drawing: Drawing, line: string, ...states: string[]): void {
  drawing.lines.push(`    ${line}`);
  for (const state of states) drawing.drawn.add(state);
}

/** Marks one state as wearing a class, so a second line naming it writes nothing. */
function wear(drawing: Drawing, name: string, state: string): void {
  const worn = drawing.classes.get(name) ?? new Set<string>();
  worn.add(state);
  drawing.classes.set(name, worn);
}

function wears(drawing: Drawing, name: string, state: string): boolean {
  return drawing.classes.get(name)?.has(state) ?? false;
}

const edgeLine = (edge: DrawnTransition): string => `${edge.from} --> ${edge.to}${edge.label === undefined ? "" : `: ${edge.label}`}`;

/** The line that draws a state no transition reaches, or the refusal of one nothing can draw. */
function endLine(diagram: Diagram, state: string): string {
  if (!diagram.terminal.includes(state)) {
    refuse(`nothing draws the state \`${state}\`: the subset names one on a transition, a fork, a join or a description`);
  }
  return `${state} --> [*]`;
}

/** Every fork and join the diagram draws, by the name it is drawn under. */
function pseudoOf(diagram: Diagram): Map<string, "fork" | "join"> {
  const pseudo = new Map<string, "fork" | "join">();
  for (const [fork, drawn] of Object.entries(diagram.forks)) {
    pseudo.set(fork, "fork");
    pseudo.set(drawn.join, "join");
  }
  return pseudo;
}

/** The classes in the order the reader keeps them, each with the states it names. */
function classesOf(diagram: Diagram): readonly (readonly [DiagramClass, readonly string[]])[] {
  return [
    ["waiting", diagram.waiting],
    ["attention", diagram.attention],
    ["anywhere", diagram.anywhere],
    ["returns", diagram.returns],
    ["call", diagram.calls],
    ["verified", diagram.verified],
    ["sendsBack", diagram.sendsBack],
    ["step", diagram.step],
  ];
}

/** The states one class names, in the order the reader keeps them. */
function statesOfClass(diagram: Diagram, name: DiagramClass): readonly string[] {
  return classesOf(diagram).find(([worn]) => worn === name)?.[1] ?? [];
}

/** Refuses a Diagram holding a name, a description, a label or a fork the reader could not have produced. */
function refuseIllDrawn(diagram: Diagram): void {
  refuseNames(diagram);
  refuseEdges(diagram);
  refuseDescriptions(diagram);
}

/** A state name the subset writes, drawn once, in a class it can wear, or the reason Mermaid would not read it. */
function refuseNames(diagram: Diagram): void {
  const seen = new Set<string>();
  for (const state of diagram.states) {
    if (seen.has(state)) refuse(`\`${state}\` is drawn twice; a diagram draws each state once`);
    seen.add(state);
    if (!NAME.test(state)) refuse(`\`${state}\` is not a state name the subset writes: letters, digits and underscores`);
    if (RESERVED.has(state.toLowerCase())) refuse(`\`${state}\` is a word Mermaid reads as a keyword; name the state something else`);
  }
  if (!diagram.states.includes(diagram.initial)) refuse(`it starts at \`${diagram.initial}\`, which it does not draw`);
  if (diagram.terminal.length === 0) refuse("no `STATE --> [*]` names a state where the work ends, and the reader refuses a diagram without one");
  for (const state of diagram.terminal) {
    if (!diagram.states.includes(state)) refuse(`\`${state}\` is drawn as where work ends, and no line draws it`);
  }
  for (const [name, states] of classesOf(diagram)) {
    for (const state of states) {
      if (!diagram.states.includes(state)) refuse(`\`${state}\` is in the \`${name}\` class, and no line draws it`);
    }
  }
}

/** Every edge between the states it draws, labelled on one line with something on it and no space at either edge. */
function refuseEdges(diagram: Diagram): void {
  for (const edge of diagram.transitions) {
    if (!diagram.states.includes(edge.from) || !diagram.states.includes(edge.to)) {
      refuse(`the transition \`${edge.from} --> ${edge.to}\` names a state no line draws`);
    }
    if (edge.label === undefined) continue;
    if (edge.label.trim() === "") {
      refuse(`the transition \`${edge.from} --> ${edge.to}\` is labelled empty; the reader keeps no label it cannot read, so the arrow would come back unlabelled`);
    }
    if (edge.label.trim() !== edge.label || /[\r\n]/.test(edge.label)) {
      refuse(`the transition \`${edge.from} --> ${edge.to}\` is labelled \`${edge.label}\`; the subset keeps a label on one line, with no space at either edge`);
    }
  }
}

/** A description of a state the diagram draws, on one line and without a double quote. */
function refuseDescriptions(diagram: Diagram): void {
  for (const [state, label] of Object.entries(diagram.labels)) {
    if (!diagram.states.includes(state)) refuse(`\`${state}\` has a description, and no line draws it`);
    if (label.includes("\"") || /[\r\n]/.test(label)) {
      refuse(`the description of \`${state}\` is \`${label}\`; the subset keeps one line, with no double quote`);
    }
  }
}

/**
 * Reads back what it drew, and refuses a Diagram that would come back as a
 * different one.
 *
 * The reader is the only judge of what a text means, so the writer holds its
 * own output to it instead of keeping a second set of rules: forks, order and
 * every list are the reader's answer, and a difference is named by the state,
 * the transition or the fork that differs.
 *
 * The reader orders a state by the line that names it first, so an edit that
 * takes the line a state was first named on moves it later. What it drew is
 * held to the states themselves, not to an order only the text can carry.
 */
function refuseWhatItWouldReadBack(diagram: Diagram, text: string): void {
  const read = readBack(text);
  refuseStatesReadBack(read, diagram);
  refuseInitialReadBack(read, diagram);
  refuseEndsReadBack(read, diagram);
  refuseTransitionsReadBack(read, diagram);
  refuseClassesReadBack(read, diagram);
  refuseDescriptionsReadBack(read, diagram);
  refuseForksReadBack(read, diagram);
}

/** What the writer drew, read back as the diagram it is. */
function readBack(text: string): Diagram {
  try {
    return readDiagram(text);
  } catch (error) {
    return refuse(`what it drew is not a diagram amy reads — ${error instanceof Error ? error.message : String(error)}`);
  }
}

function refuseStatesReadBack(read: Diagram, diagram: Diagram): void {
  if (same(sorted(read.states), sorted(diagram.states))) return;
  const missing = diagram.states.find((state) => !read.states.includes(state));
  if (missing !== undefined) refuse(`the state \`${missing}\` is drawn, and no line of what the writer drew names it`);
  const extra = read.states.find((state) => !diagram.states.includes(state));
  refuse(`what the writer drew names \`${extra}\`, which the diagram does not draw`);
}

function refuseInitialReadBack(read: Diagram, diagram: Diagram): void {
  if (read.initial === diagram.initial) return;
  refuse(`it starts at \`${diagram.initial}\`, and what the writer drew reads back starting at \`${read.initial}\``);
}

function refuseEndsReadBack(read: Diagram, diagram: Diagram): void {
  if (same(sorted(read.terminal), sorted(diagram.terminal))) return;
  const missing = diagram.terminal.find((state) => !read.terminal.includes(state));
  if (missing !== undefined) refuse(`\`${missing}\` is where work ends, and what the writer drew does not end it there`);
  const extra = read.terminal.find((state) => !diagram.terminal.includes(state));
  refuse(`what the writer drew ends the work at \`${extra}\`, and the diagram does not`);
}

function refuseTransitionsReadBack(read: Diagram, diagram: Diagram): void {
  if (same(read.transitions.map(edgeLine), diagram.transitions.map(edgeLine))) return;
  const missing = diagram.transitions.find((edge) => !read.transitions.some((other) => edgeLine(other) === edgeLine(edge)));
  if (missing !== undefined) refuse(`the transition \`${edgeLine(missing)}\` is not drawn in what the writer drew`);
  const extra = read.transitions.find((edge) => !diagram.transitions.some((other) => edgeLine(other) === edgeLine(edge)));
  if (extra !== undefined) refuse(`what the writer drew makes the transition \`${edgeLine(extra)}\`, and the diagram does not`);
  refuse("the transitions would be read back in another order; a transition keeps the place its line had");
}

function refuseClassesReadBack(read: Diagram, diagram: Diagram): void {
  for (const [name, states] of classesOf(diagram)) {
    const readStates = statesOfClass(read, name);
    if (same(sorted(readStates), sorted(states))) continue;
    const missing = states.find((state) => !readStates.includes(state));
    if (missing !== undefined) refuse(`\`${missing}\` wears the \`${name}\` class, and what the writer drew does not give it one`);
    const extra = readStates.find((state) => !states.includes(state));
    refuse(`what the writer drew gives \`${extra}\` the \`${name}\` class, and the diagram does not`);
  }
}

function refuseDescriptionsReadBack(read: Diagram, diagram: Diagram): void {
  if (same(described(read), described(diagram))) return;
  const changed = Object.entries(diagram.labels).find(([state, label]) => read.labels[state] !== label);
  if (changed !== undefined) refuse(`the description of \`${changed[0]}\` would read back as \`${describedOf(read, changed[0]) ?? ""}\`, not \`${changed[1]}\``);
  refuse("what the writer drew describes a state the diagram does not");
}

function refuseForksReadBack(read: Diagram, diagram: Diagram): void {
  if (same(forks(read), forks(diagram))) return;
  const fork = Object.keys(diagram.forks).find((name) => !same(read.forks[name], diagram.forks[name]));
  if (fork !== undefined) {
    const drawnFork = read.forks[fork];
    if (drawnFork === undefined) refuse(`\`${fork}\` is drawn as a fork, and what the writer drew does not make it one`);
    refuse(`the fork \`${fork}\` is drawn with lanes ${listed(diagram.forks[fork]!.lanes)} meeting at \`${diagram.forks[fork]!.join}\`, and what the writer drew reads back as lanes ${listed(drawnFork.lanes)} meeting at \`${drawnFork.join}\``);
  }
  const extra = Object.keys(read.forks).find((name) => diagram.forks[name] === undefined);
  refuse(`what the writer drew makes \`${extra}\` a fork, and the diagram does not`);
}

/**
 * A state's description, only when the diagram holds one of its own.
 *
 * A state may be called `hasOwnProperty`: reading the record by key would
 * answer with the member it inherits, and the writer would draw a description
 * nobody wrote.
 */
function describedOf(diagram: Diagram, state: string): string | undefined {
  return Object.hasOwn(diagram.labels, state) ? diagram.labels[state] : undefined;
}

/** A state's description, by state, in one order, so two drawings compare as one. */
function described(diagram: Diagram): readonly (readonly [string, string])[] {
  return Object.entries(diagram.labels).sort(([left], [right]) => left.localeCompare(right));
}

const sorted = (states: readonly string[]): readonly string[] => [...states].sort();

/** Every fork, by name, in one order, so two drawings compare as one. */
function forks(diagram: Diagram): readonly (readonly [string, Fork])[] {
  return Object.entries(diagram.forks).sort(([left], [right]) => left.localeCompare(right));
}

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

/** A list of names as a refusal says it. */
function listed(states: readonly string[]): string {
  return states.length === 0 ? "none" : states.map((state) => `\`${state}\``).join(", ");
}

function refuse(reason: string): never {
  throw new Error(`cannot write the diagram: ${reason}`);
}
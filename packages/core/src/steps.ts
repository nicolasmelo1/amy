/**
 * A state marked `step` runs one action, remembers the finite outcome it
 * reported, and leaves on the edge the diagram labels with that outcome.
 *
 * The result is saved with the look that produced it, so the next look decides
 * from the record alone. A result belongs to the visit that made it.
 */

import { Diagram } from "./diagram.js";
import { Moved, Plan, WorkRecord } from "./work.js";

/** One action a step runs, and the finite outcomes it may report. */
export interface StepDefinition {
  readonly action: string;
  readonly outcomes: readonly string[];
}

/** A step as its mount resolved it: each outcome to the state its drawn edge names. */
export interface ResolvedStep {
  readonly action: string;
  readonly outcomes: Readonly<Record<string, string>>;
}

/**
 * What a step's action said, saved beside the record.
 *
 * `v` versions the shape: a record written by a later version is read as a
 * result of no visit this one knows, never guessed at.
 */
export interface StepResult {
  readonly v: 1;
  readonly state: string;
  readonly visit: number;
  readonly outcome: string;
}

export function step(definition: StepDefinition): StepDefinition {
  return Object.freeze({ action: definition.action, outcomes: Object.freeze([...definition.outcomes]) });
}

/** The outcome an action left for the look: a name, or a value carrying one. */
function outcomeIn(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return undefined;
  const said = (value as Record<string, unknown>).outcome;
  return typeof said === "string" ? said : undefined;
}

/** The saved result, when it was made in the state the record is in. */
function stepResultOf(record: WorkRecord, state: string): StepResult | undefined {
  const held = record.step;
  return held && held.v === 1 && held.state === state ? held : undefined;
}

/**
 * Whether a saved result was made by this visit, or by one the record has left.
 *
 * The visit is the number of moves the record had made when the step answered,
 * not how many times it was looked at: a wait is a look that stays where it is,
 * and it must not retire an answer the state is still holding.
 */
function belongsHere(result: StepResult, record: WorkRecord): boolean {
  return result.visit === record.history.length;
}

/**
 * The plan a step state makes: run the action on the first look of a visit,
 * then leave on the edge the saved outcome names. The action is not asked
 * again once its fold is saved.
 */
export function stepPlan(resolved: ResolvedStep, record: WorkRecord): Plan {
  const held = stepResultOf(record, record.state);
  if (held && belongsHere(held, record)) {
    const to = resolved.outcomes[held.outcome];
    if (to === undefined) {
      throw new Error(
        `${record.id} is held at \`${held.outcome}\` by its ${record.state} step, and the diagram draws no such edge`,
      );
    }
    return { kind: "advance", to, effects: [], why: `${resolved.action} said ${held.outcome}` };
  }
  return { kind: "act", effects: [{ type: resolved.action }], why: `${resolved.action} runs in ${record.state}` };
}

/**
 * Writes the outcome a step's action reported, and forgets it when the work
 * leaves the state. Called after the record has been folded, so the visit it
 * keys to is the one the look spent.
 */
export function foldStep<R extends WorkRecord>(
  record: R,
  steps: Readonly<Record<string, ResolvedStep>>,
  plan: Plan,
  moved: Moved | null,
  outcomes: object,
): R {
  if (plan.kind === "act") {
    // A hook may act in the step's state for reasons of its own. Only the look
    // that ran the action the step binds owes an outcome; the others leave the
    // saved result exactly as it is.
    const resolved = steps[record.state];
    if (!resolved || !plan.effects.some((effect) => effect.type === resolved.action)) return record;
    return recordTheOutcome(record, resolved, outcomes);
  }
  if (plan.kind === "advance" && moved && steps[moved.from] && record.step?.state === moved.from) {
    const { step: _left, ...rest } = record;
    return rest as R;
  }
  return record;
}

function recordTheOutcome<R extends WorkRecord>(
  record: R,
  resolved: ResolvedStep | undefined,
  outcomes: object,
): R {
  if (!resolved) return record;
  const said = outcomeIn((outcomes as Record<string, unknown>)[resolved.action]);
  if (said === undefined) {
    throw new Error(
      `${record.id}: the ${record.state} step ran \`${resolved.action}\`, which reported no outcome; ` +
        "a step action answers with a string or `{ outcome }` naming one of the outcomes it declares",
    );
  }
  if (!Object.hasOwn(resolved.outcomes, said)) {
    const declared = Object.keys(resolved.outcomes).map((name) => `\`${name}\``).join(", ");
    throw new Error(
      `${record.id}: the ${record.state} step reported \`${said}\`, which it does not declare; it declares ${declared}`,
    );
  }
  return { ...record, step: { v: 1, state: record.state, visit: record.history.length, outcome: said } };
}

/**
 * The steps a mount resolved, every one checked against the diagram.
 *
 * The diagram is the only place a destination is written: an outcome without
 * one edge, two edges for one outcome, and an edge no outcome names are each
 * refused by name before anything runs.
 */
export function stepsFit(
  name: string,
  diagram: Diagram | undefined,
  declared: Readonly<Record<string, StepDefinition>> | undefined,
  decide: Readonly<Record<string, unknown>>,
  calls: readonly string[],
  forks: readonly string[],
): Readonly<Record<string, ResolvedStep>> {
  const listed = Object.entries(declared ?? {});
  if (!diagram) {
    if (listed.length > 0) throw new Error(`${name}: it declares steps, and has no diagram to name their outcomes in`);
    return {};
  }
  const drawn = diagram.step;
  for (const state of drawn) {
    if (!Object.hasOwn(declared ?? {}, state)) {
      throw new Error(`${name}: its diagram marks \`${state}\` as a step, and it declares none — add \`steps.${state}\``);
    }
  }
  for (const [state] of listed) {
    if (!drawn.includes(state)) {
      throw new Error(`${name}: it declares \`steps.${state}\`, and its diagram does not mark \`${state}\` as a step — add \`class ${state} step\``);
    }
  }
  const resolved: Record<string, ResolvedStep> = {};
  for (const [state, definition] of listed) resolved[state] = resolveStep(name, diagram, state, definition, decide, calls, forks);
  return resolved;
}

function resolveStep(
  name: string,
  diagram: Diagram,
  state: string,
  definition: StepDefinition,
  decide: Readonly<Record<string, unknown>>,
  calls: readonly string[],
  forks: readonly string[],
): ResolvedStep {
  if (Object.hasOwn(decide, state)) {
    throw new Error(`${name}: \`${state}\` is a step and has a custom decision; a step decides from the outcome its action reported`);
  }
  if (calls.includes(state) || forks.includes(state)) {
    throw new Error(`${name}: \`${state}\` is a step and ${calls.includes(state) ? "a call state" : "a fork"}; a step runs its own action`);
  }
  if (diagram.terminal.includes(state)) {
    throw new Error(`${name}: \`${state}\` is a step and terminal; a step leaves on an outcome, and where it ends is a state that settles`);
  }
  if (!definition.action) throw new Error(`${name}: \`${state}\` is a step with no action; name the action it runs`);
  const seen = new Set<string>();
  for (const outcome of definition.outcomes) {
    if (seen.has(outcome)) throw new Error(`${name}: \`${state}\` declares the outcome \`${outcome}\` twice`);
    if (outcome === "") throw new Error(`${name}: \`${state}\` declares an outcome with no name; every edge is labelled`);
    seen.add(outcome);
  }
  if (seen.size === 0) throw new Error(`${name}: \`${state}\` is a step with no outcome; declare the finite outcomes its action may report`);
  return { action: definition.action, outcomes: destinationsOf(name, diagram, state, definition.outcomes) };
}

function destinationsOf(
  name: string,
  diagram: Diagram,
  state: string,
  outcomes: readonly string[],
): Readonly<Record<string, string>> {
  const edges = diagram.transitions.filter((edge) => edge.from === state);
  const to: Record<string, string> = {};
  for (const outcome of outcomes) {
    const named = edges.filter((edge) => edge.label === outcome);
    if (named.length === 0) {
      throw new Error(`${name}: \`${state}\` declares the outcome \`${outcome}\`, and its diagram draws no \`${outcome}\` edge out of it`);
    }
    if (named.length > 1) {
      throw new Error(`${name}: its diagram draws ${named.length} \`${outcome}\` edges out of \`${state}\`; an outcome names one edge`);
    }
    const destination = named[0]!.to;
    if (!diagram.states.includes(destination)) {
      throw new Error(`${name}: \`${outcome}\` leaves \`${state}\` for \`${destination}\`, which is not a state; a step moves the work to one`);
    }
    to[outcome] = destination;
  }
  for (const edge of edges) {
    if (edge.label === undefined) {
      throw new Error(`${name}: its diagram draws \`${state} --> ${edge.to}\` with no outcome label; a step leaves on an outcome`);
    }
    if (!outcomes.includes(edge.label)) {
      throw new Error(`${name}: its diagram draws \`${state} --> ${edge.to}\` labelled \`${edge.label}\`, which its step declares no outcome for`);
    }
  }
  return to;
}

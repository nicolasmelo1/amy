/**
 * A state marked `step` runs one action, remembers the finite outcome it
 * reported, and leaves on the edge the diagram labels with that outcome.
 *
 * The result is saved with the look that produced it, so the next look decides
 * from the record alone. A result belongs to the visit that made it.
 */

import { Diagram } from "./diagram.js";
import { SUCCESS, classifyOutput } from "./operation-steps.js";
import type { Classifier, InputBinding, OperationStepDefinition, Predicate } from "./operation-steps.js";
import { Moved, Plan, WorkRecord, notATryIn } from "./work.js";

/** One action a step runs, and the finite outcomes it may report. */
export interface ActionStepDefinition {
  readonly action: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly outcomes: readonly string[];
}

/**
 * What a step declares: the action it runs, or the mounted operation it
 * binds. Either way the diagram's labelled edges own where each outcome goes.
 */
export type StepDefinition = ActionStepDefinition | OperationStepDefinition;

/** A step as its mount resolved it: each outcome to the state its drawn edge names. */
export interface ResolvedStep {
  readonly action: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly outcomes: Readonly<Record<string, string>>;
  /** The operation this step binds, when it is not a hand-written action. */
  readonly operation?: OperationStepDefinition & { readonly id: string };
}

/**
 * What a step's action said, saved beside the record.
 *
 * `v` versions the shape: a record written by a later version is read as a
 * result of no visit this one knows, never guessed at. `output` is the value
 * a bound operation returned, kept for the classifier the next look runs.
 */
export interface StepResult {
  readonly v: 1;
  readonly state: string;
  readonly visit: number;
  readonly outcome: string;
  readonly output?: unknown;
}

export function step(definition: ActionStepDefinition): ActionStepDefinition {
  const input = definition.input === undefined ? undefined : Object.freeze({ ...definition.input });
  return Object.freeze({
    action: definition.action,
    ...(input === undefined ? {} : { input }),
    outcomes: Object.freeze([...definition.outcomes]),
  });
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
    const outcome = classified(resolved, held);
    const to = resolved.outcomes[outcome];
    if (to === undefined) {
      throw new Error(
        `${record.id} is held at \`${held.outcome}\` by its ${record.state} step, and the diagram draws no such edge`,
      );
    }
    return { kind: "advance", to, effects: [], why: `${resolved.action} said ${outcome}` };
  }
  return {
    kind: "act",
    effects: [{ ...(resolved.input ?? {}), type: resolved.action }],
    why: `${resolved.action} runs in ${record.state}`,
  };
}

/**
 * The outcome a saved result names: the operation's classifier runs over the
 * value it returned, so the decision is made from the record alone on the
 * look after the effect, never inside it.
 */
function classified(resolved: ResolvedStep, held: StepResult): string {
  if (held.outcome !== SUCCESS || resolved.operation?.classify === undefined) return held.outcome;
  return classifyOutput(resolved.operation.classify, held.output);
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
    // A NotATry deferral (e.g. rate-limited) did not complete an attempt, so no outcome is owed yet.
    if (notATryIn(outcomes)) return record;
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
  const output = outputIn((outcomes as Record<string, unknown>)[resolved.action]);
  // A classified step saves `OK` as the marker its classifier reads the value
  // for; the outcome it leaves on is named on the next look, not here.
  if (resolved.operation?.classify === undefined && !Object.hasOwn(resolved.outcomes, said)) {
    const declared = Object.keys(resolved.outcomes).map((name) => `\`${name}\``).join(", ");
    throw new Error(
      `${record.id}: the ${record.state} step reported \`${said}\`, which it does not declare; it declares ${declared}`,
    );
  }
  return {
    ...record,
    step: { v: 1, state: record.state, visit: record.history.length, outcome: said, ...(output === undefined ? {} : { output }) },
  };
}

/** The value a bound operation returned beside its outcome, when it carried one. */
function outputIn(value: unknown): unknown {
  if (!value || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>).output;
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
  stepStateFits(name, state, diagram, definition, decide, calls, forks);
  const bound = "operation" in definition ? definition : undefined;
  if (bound) operationBindingFits(name, state, bound);
  outcomesFit(name, state, definition.outcomes);
  const outcomes = destinationsOf(name, diagram, state, definition.outcomes);
  if (bound) return { action: `step:${state}`, outcomes, operation: { ...bound, id: bound.operation } };
  const actionStep = definition as ActionStepDefinition;
  if (actionStep.input && Object.hasOwn(actionStep.input, "type")) {
    throw new Error(`${name}: \`${state}\` passes \`type\` in step input; \`type\` is reserved for the action name`);
  }
  return {
    action: actionStep.action,
    ...(actionStep.input === undefined ? {} : { input: actionStep.input }),
    outcomes,
  };
}

/** What a state may not also be: decided by hand, a call, a fork, or where the work ends. */
function stepStateFits(
  name: string,
  state: string,
  diagram: Diagram,
  definition: StepDefinition,
  decide: Readonly<Record<string, unknown>>,
  calls: readonly string[],
  forks: readonly string[],
): void {
  if (Object.hasOwn(decide, state)) {
    throw new Error(`${name}: \`${state}\` is a step and has a custom decision; a step decides from the outcome its action reported`);
  }
  if (calls.includes(state) || forks.includes(state)) {
    throw new Error(`${name}: \`${state}\` is a step and ${calls.includes(state) ? "a call state" : "a fork"}; a step runs its own action`);
  }
  if (diagram.terminal.includes(state)) {
    throw new Error(`${name}: \`${state}\` is a step and terminal; a step leaves on an outcome, and where it ends is a state that settles`);
  }
  if (!("operation" in definition) && !definition.action) {
    throw new Error(`${name}: \`${state}\` is a step with no action; name the action it runs`);
  }
}

/** Every outcome is named once, and a step that names none could never leave. */
function outcomesFit(name: string, state: string, outcomes: readonly string[]): void {
  const seen = new Set<string>();
  for (const outcome of outcomes) {
    if (seen.has(outcome)) throw new Error(`${name}: \`${state}\` declares the outcome \`${outcome}\` twice`);
    if (outcome === "") throw new Error(`${name}: \`${state}\` declares an outcome with no name; every edge is labelled`);
    seen.add(outcome);
  }
  if (seen.size === 0) throw new Error(`${name}: \`${state}\` is a step with no outcome; declare the finite outcomes its action may report`);
}

const PREDICATES = ["equals", "atLeast", "atMost", "present"] as const;

/**
 * A binding the diagram cannot route, or a classifier that would have to
 * guess: every check here is about the declaration alone, because the
 * operation it names is only there once something mounts it.
 */
function operationBindingFits(name: string, state: string, definition: OperationStepDefinition): void {
  if (typeof definition.operation !== "string" || definition.operation === "") {
    throw new Error(`${name}: \`${state}\` is a step bound to no operation; name the one it runs`);
  }
  if (definition.classify) {
    if (definition.outcomes.includes(SUCCESS)) {
      throw new Error(`${name}: \`${state}\` declares \`${SUCCESS}\` beside a classifier; a classified value leaves on an outcome the classifier names, and \`${SUCCESS}\` is reserved`);
    }
  } else if (!definition.outcomes.includes(SUCCESS)) {
    throw new Error(`${name}: \`${state}\` binds an operation and declares no \`${SUCCESS}\` outcome; a successful value leaves on one`);
  }
  for (const [field, binding] of Object.entries(definition.input ?? {})) inputBindingFits(name, state, field, binding);
  if (definition.classify) classifierFits(name, state, definition);
}

function inputBindingFits(name: string, state: string, field: string, binding: InputBinding): void {
  if (binding === null || typeof binding !== "object") {
    throw new Error(`${name}: \`${state}\` maps \`${field}\` to neither a value nor a pointer`);
  }
  const keys = Object.keys(binding).sort().join(",");
  if (keys === "value") return;
  if (keys !== "from,pointer") {
    throw new Error(`${name}: \`${state}\` maps \`${field}\` to something a binding does not carry; give a \`value\`, or a \`from\` and a \`pointer\``);
  }
  const { from, pointer } = binding as { readonly from: string; readonly pointer: string };
  if (!["record", "config", "observation"].includes(from)) {
    throw new Error(`${name}: \`${state}\` maps \`${field}\` from \`${from}\`; a binding reads the record, the config or the observation`);
  }
  pointerFits(name, state, field, pointer);
}

function pointerFits(name: string, state: string, field: string, pointer: unknown): void {
  if (typeof pointer !== "string" || (pointer !== "" && !pointer.startsWith("/"))) {
    throw new Error(`${name}: \`${state}\` maps \`${field}\` with \`${String(pointer)}\`, which is not a JSON pointer; one starts with \`/\``);
  }
}

function classifierFits(name: string, state: string, definition: OperationStepDefinition): void {
  const classifier = definition.classify!;
  if (typeof classifier.otherwise !== "string" || classifier.otherwise === "") {
    throw new Error(`${name}: \`${state}\`'s classifier declares no default outcome; every one of its rules may miss`);
  }
  const seen = classifierRulesFit(name, state, classifier);
  classifierOutcomesFit(name, state, definition, classifier, seen);
}

/** The rules, in order, each naming a finite outcome for its predicates to pick. */
function classifierRulesFit(
  name: string,
  state: string,
  classifier: Classifier,
): Set<string> {
  const seen = new Set<string>();
  const rules = Array.isArray(classifier.rules) ? classifier.rules : [];
  for (const rule of rules) {
    if (!Array.isArray(rule.when) || rule.when.length === 0) {
      throw new Error(`${name}: \`${state}\`'s classifier has a rule with no predicate; one that always matches is a default`);
    }
    for (const predicate of rule.when) predicateFits(name, state, predicate);
    if (rule.outcome === SUCCESS) throw new Error(`${name}: \`${state}\`'s classifier names \`${SUCCESS}\`, which is reserved for a successful value the classifier leaves alone`);
    if (seen.has(rule.outcome)) throw new Error(`${name}: \`${state}\`'s classifier names \`${rule.outcome}\` twice; one rule is the first match`);
    seen.add(rule.outcome);
  }
  return seen;
}

/** Every outcome the classifier names, the default included, is one the step's diagram routes. */
function classifierOutcomesFit(
  name: string,
  state: string,
  definition: OperationStepDefinition,
  classifier: Classifier,
  seen: ReadonlySet<string>,
): void {
  if (seen.has(classifier.otherwise)) throw new Error(`${name}: \`${state}\`'s classifier names \`${classifier.otherwise}\` twice; one outcome is the default`);
  for (const outcome of [...seen, classifier.otherwise]) {
    if (!definition.outcomes.includes(outcome)) {
      throw new Error(`${name}: \`${state}\`'s classifier names \`${outcome}\`, which its step declares no outcome for`);
    }
  }
}

function predicateFits(name: string, state: string, predicate: Predicate): void {
  if (predicate === null || typeof predicate !== "object") {
    throw new Error(`${name}: \`${state}\`'s classifier has a predicate that is not an object`);
  }
  const operands = Object.keys(predicate).filter((key) => key !== "pointer");
  if (operands.length !== 1 || !(PREDICATES as readonly string[]).includes(operands[0]!)) {
    throw new Error(`${name}: \`${state}\`'s classifier uses ${operands.map((key) => `\`${key}\``).join(", ") || "no predicate"}; it supports ${PREDICATES.map((key) => `\`${key}\``).join(", ")}`);
  }
  pointerFits(name, state, "the output", predicate.pointer);
  const operand = operands[0]!;
  if (operand === "atLeast" || operand === "atMost") {
    if (typeof (predicate as Record<string, unknown>)[operand] !== "number") {
      throw new Error(`${name}: \`${state}\`'s classifier compares with \`${operand}\`, which a number compares`);
    }
    return;
  }
  if (operand === "present" && typeof (predicate as Record<string, unknown>).present !== "boolean") {
    throw new Error(`${name}: \`${state}\`'s classifier asks \`present\` as something other than true or false`);
  }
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
    // An edge to an `anywhere` state is a workflow-level interrupt (e.g. from `before()`),
    // not an outcome the step's action is required to produce.
    if (diagram.anywhere.includes(edge.to)) continue;
    if (edge.label === undefined) {
      throw new Error(`${name}: its diagram draws \`${state} --> ${edge.to}\` with no outcome label; a step leaves on an outcome`);
    }
    if (!outcomes.includes(edge.label)) {
      throw new Error(`${name}: its diagram draws \`${state} --> ${edge.to}\` labelled \`${edge.label}\`, which its step declares no outcome for`);
    }
  }
  return to;
}

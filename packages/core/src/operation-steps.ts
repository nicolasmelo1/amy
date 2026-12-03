/**
 * A step may bind a mounted operation instead of a hand-written action: the
 * binding maps the record into the operation's input, the operation validates
 * what it returns, and a declarative classifier turns that value into the
 * outcome the diagram routes on. Every part of the binding is data; no
 * expression language runs here.
 */

import type { MountedOperation, Operation } from "./operation.js";
import { isStream } from "./operation.js";
import type { OperationSchema } from "./standard-schema.js";
import type { StepDefinition } from "./steps.js";

/** The outcome a successful value operation leaves when no classifier is declared. */
export const SUCCESS = "OK";

/** One JSON value, as a binding file writes it. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** Where one input field comes from: a literal, or a pointer into the record, the config or the observation. */
export type InputBinding =
  | { readonly value: JsonValue }
  | { readonly from: "record" | "config" | "observation"; readonly pointer: string };

/** One closed predicate over the operation's validated output. */
export type Predicate =
  | { readonly pointer: string; readonly equals: JsonValue }
  | { readonly pointer: string; readonly atLeast: number }
  | { readonly pointer: string; readonly atMost: number }
  | { readonly pointer: string; readonly present: boolean };

/** One rule of a classifier: every predicate holds, the outcome is the first match's. */
export interface ClassifierRule {
  readonly when: readonly Predicate[];
  readonly outcome: string;
}

/** Ordered first-match rules and the one outcome nothing matched. */
export interface Classifier {
  readonly rules: readonly ClassifierRule[];
  readonly otherwise: string;
}

/** A step bound to a mounted value operation, as the workflow declares it. */
export interface OperationStepDefinition {
  /** The id a mounted plugin offers, e.g. `numbers.double`. */
  readonly operation: string;
  /** The contract fingerprint the binding was written against; a mount refuses another one. */
  readonly contract?: string;
  readonly input?: Readonly<Record<string, InputBinding>>;
  /** Every edge the step may leave on: `OK`, each declared error code, each classified outcome. */
  readonly outcomes: readonly string[];
  readonly classify?: Classifier;
  /** The ports the operation writes through; a mount refuses a binding that does not name them. */
  readonly writes?: readonly string[];
}

/** The binding a mount resolved against the operation it names. */
export interface ResolvedOperation {
  /** The action this step registers, and the key its outcome is written under. */
  readonly action: string;
  readonly id: string;
  readonly input: Readonly<Record<string, InputBinding>>;
  readonly required: readonly string[];
  readonly errorCodes: readonly string[];
  readonly classify?: Classifier;
}

/** Declares a step that runs a mounted value operation; nothing is checked until the mount. */
export function operationStep(definition: OperationStepDefinition): OperationStepDefinition {
  return Object.freeze({ ...definition, outcomes: Object.freeze([...definition.outcomes]) });
}

/**
 * A workflow's steps, read from an explicitly imported JSON bindings file.
 *
 * The file is data, not a second graph: each state names an operation, the
 * arguments it maps and the outcomes the diagram already labels. A state the
 * workflow also writes by hand is refused here rather than silently replaced.
 */
export function operationSteps(
  bindings: unknown,
  beside: Readonly<Record<string, StepDefinition>> = {},
): Readonly<Record<string, StepDefinition>> {
  const read = readBindings(bindings);
  const merged: Record<string, StepDefinition> = { ...read };
  for (const state of Object.keys(beside)) {
    if (Object.hasOwn(read, state)) throw new Error(`the state \`${state}\` is bound twice: the bindings file and the workflow both own it`);
    merged[state] = beside[state]!;
  }
  return merged;
}

/** One JSON pointer read: `found` is false for a path, or a parent, that is not there. */
export interface PointerRead {
  readonly found: boolean;
  readonly value?: unknown;
}

/** Reads `a/b/0` out of a document; a missing path is not a value, and nothing is coerced. */
export function readPointer(document: unknown, pointer: string): PointerRead {
  if (pointer === "") return { found: true, value: document };
  if (!pointer.startsWith("/")) throw new Error(`\`${pointer}\` is not a JSON pointer; one starts with \`/\``);
  let here: unknown = document;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(here)) {
      const index = /^(0|[1-9]\d*)$/.test(key) ? Number(key) : -1;
      if (index < 0 || index >= here.length) return { found: false };
      here = here[index];
      continue;
    }
    if (here === null || typeof here !== "object" || !Object.hasOwn(here, key)) return { found: false };
    here = (here as Record<string, unknown>)[key];
  }
  return { found: true, value: here };
}

/** The outcome a classifier names for one validated output: the first rule whose predicates all hold, or the default. */
export function classifyOutput(classifier: Classifier, output: unknown): string {
  for (const rule of classifier.rules) {
    if (rule.when.every((predicate) => holds(predicate, output))) return rule.outcome;
  }
  return classifier.otherwise;
}

/**
 * The fingerprint of the operation as this mount offers it, over its id and
 * both schemas: a binding written against another input or output is refused
 * rather than guessed at.
 */
export function operationFingerprint(operation: { readonly id: string }): string {
  const declared = operation as Operation;
  const input = schemaOf(declared.input, "input");
  const shape = isStream(declared)
    ? { id: declared.id, input, events: Object.fromEntries(Object.entries(declared.events).map(([name, schema]) => [name, schemaOf(schema, "output")])) }
    : { id: declared.id, input, output: schemaOf(declared.output, "output") };
  return `op1:${digest(stable(shape))}`;
}

/** Checks a binding against the operation a mount offers and the edges the diagram draws, or refuses it by state. */
export function operationStepFits(
  workflow: string,
  state: string,
  definition: OperationStepDefinition,
  offered: MountedOperation | undefined,
  destinations: Readonly<Record<string, string>>,
  action: string,
): ResolvedOperation {
  const operation = offeredOperation(workflow, state, definition, offered);
  contractFits(workflow, state, definition, operation);
  writesFit(workflow, state, definition, operation);
  const schema = objectSchema(workflow, state, operation);
  const required = requiredFields(schema);
  const input = inputFits(workflow, state, definition, operation, schema, required);
  errorsFit(workflow, state, definition, operation, destinations);
  successFits(workflow, state, definition, operation);
  const errorCodes = Object.keys(operation.errors ?? {});
  return { action, id: operation.id, input, required, errorCodes, ...(definition.classify ? { classify: definition.classify } : {}) };
}

function offeredOperation(
  workflow: string,
  state: string,
  definition: OperationStepDefinition,
  offered: MountedOperation | undefined,
): Operation {
  if (!offered) {
    throw new Error(`${workflow}: \`${state}\` binds the operation \`${definition.operation}\`, and no plugin this profile mounts offers it`);
  }
  return offered.operation as unknown as Operation;
}

/** The binding was written against one schema; another one is a refusal, not a guess. */
function contractFits(workflow: string, state: string, definition: OperationStepDefinition, operation: Operation): void {
  if (definition.contract === undefined || definition.contract === operationFingerprint(operation)) return;
  throw new Error(
    `${workflow}: \`${state}\` was written against \`${definition.contract}\`, and \`${operation.id}\` now has \`${operationFingerprint(operation)}\`; the binding and the operation disagree`,
  );
}

/** A binding names what the operation writes through, and nothing else. */
function writesFit(workflow: string, state: string, definition: OperationStepDefinition, operation: Operation): void {
  const writes = new Set(operation.writes);
  const claimed = new Set(definition.writes ?? []);
  const unclaimed = [...writes].filter((port) => !claimed.has(port));
  const extra = [...claimed].filter((port) => !writes.has(port));
  if (unclaimed.length === 0 && extra.length === 0) return;
  const said = unclaimed.length > 0
    ? `writes ${unclaimed.map((port) => `\`${port}\``).join(", ")}, and the binding claims none of it`
    : `claims ${extra.map((port) => `\`${port}\``).join(", ")}, and the operation writes through no such port`;
  throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, which ${said}`);
}

function requiredFields(schema: Record<string, unknown>): readonly string[] {
  if (!Array.isArray(schema.required)) return [];
  return (schema.required as unknown[]).filter((name): name is string => typeof name === "string");
}

/** Every required field is mapped, and every mapped field is one the operation takes. */
function inputFits(
  workflow: string,
  state: string,
  definition: OperationStepDefinition,
  operation: Operation,
  schema: Record<string, unknown>,
  required: readonly string[],
): Readonly<Record<string, InputBinding>> {
  const fields = Object.keys(schema.properties as Record<string, unknown>);
  const input = definition.input ?? {};
  for (const name of required) {
    if (!Object.hasOwn(input, name)) {
      throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, whose \`${name}\` is required, and the binding maps no value for it`);
    }
  }
  for (const name of Object.keys(input)) {
    if (!fields.includes(name)) {
      throw new Error(`${workflow}: \`${state}\` maps \`${name}\`, which \`${operation.id}\` does not take; it takes ${fields.map((field) => `\`${field}\``).join(", ")}`);
    }
  }
  return input;
}

/** Every business error the operation declares leaves on an edge labelled with its exact code. */
function errorsFit(
  workflow: string,
  state: string,
  definition: OperationStepDefinition,
  operation: Operation,
  destinations: Readonly<Record<string, string>>,
): void {
  for (const code of Object.keys(operation.errors ?? {})) {
    if (!definition.outcomes.includes(code)) {
      throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, which declares the error \`${code}\`, and the step leaves on no such outcome`);
    }
    if (destinations[code] === undefined) {
      throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, whose error \`${code}\` has no edge; draw \`${state} --> <state>: ${code}\``);
    }
  }
}

/** Without a classifier, a successful value leaves on `OK` and the step must draw that edge. */
function successFits(workflow: string, state: string, definition: OperationStepDefinition, operation: Operation): void {
  if (definition.classify !== undefined || definition.outcomes.includes(SUCCESS)) return;
  throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, and its step declares no \`${SUCCESS}\` outcome; a successful value leaves on one`);
}

/** The action one operation step registers: reads the bound input, runs the operation, reports the outcome. */
export function operationStepRuns(
  workflow: string,
  state: string,
  resolved: ResolvedOperation,
): (scope: { readonly operate: (id: string, input: unknown) => Promise<Operated>; readonly config: unknown }, work: RunContext) => Promise<void> {
  return async (scope, work) => {
    const input = boundInput(workflow, state, resolved, work, scope.config);
    const ran = await answering(workflow, state, resolved, () => scope.operate(resolved.id, input));
    if (!ran.ok) {
      if (ran.error.code === "amy.input") {
        throw new Error(`${workflow}: \`${state}\` binds \`${resolved.id}\` and its input was refused at ${refusalAt(ran.error.details)}: ${ran.error.message}`);
      }
      if (resolved.errorCodes.includes(ran.error.code)) {
        work.outcomes[resolved.action] = { outcome: ran.error.code };
        return;
      }
      throw new Error(`${workflow}: \`${state}\` binds \`${resolved.id}\`, which answered \`${ran.error.code}\` and the step declares no such outcome: ${ran.error.message}`);
    }
    work.outcomes[resolved.action] = resolved.classify === undefined
      ? { outcome: SUCCESS }
      : { outcome: SUCCESS, output: ran.output };
  };
}

/** What an operation answers, or the failure the step reports instead of a business edge. */
type Operated =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly details?: unknown } };

/** The part of an action's context this runner reads. */
interface RunContext {
  readonly record: unknown;
  readonly observation: unknown;
  readonly outcomes: Record<string, unknown>;
}

async function answering(
  workflow: string,
  state: string,
  resolved: ResolvedOperation,
  call: () => Promise<Operated>,
): Promise<Operated> {
  try {
    return await call();
  } catch (error) {
    throw new Error(
      `${workflow}: \`${state}\` binds \`${resolved.id}\`, and running it failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function boundInput(
  workflow: string,
  state: string,
  resolved: ResolvedOperation,
  work: RunContext,
  config: unknown,
): Record<string, unknown> {
  const bound: Record<string, unknown> = {};
  for (const [field, binding] of Object.entries(resolved.input)) {
    if ("value" in binding) {
      bound[field] = binding.value;
      continue;
    }
    const source = binding.from === "record" ? work.record : binding.from === "config" ? config : work.observation;
    const read = readPointer(source, binding.pointer);
    if (read.found) bound[field] = read.value;
    else if (resolved.required.includes(field)) {
      throw new Error(`${workflow}: \`${state}\` binds \`${resolved.id}\`, whose \`${field}\` is required, and \`${binding.pointer}\` in the ${binding.from} holds nothing`);
    }
  }
  return bound;
}

/** The field paths an input refusal named, as a reader can find them in the record. */
function refusalAt(details: unknown): string {
  if (!Array.isArray(details)) return "its schema";
  const paths = details.flatMap((issue) => {
    const path = (issue as { path?: unknown }).path;
    return Array.isArray(path) ? [path.map((segment) => String(segment)).join(".")] : [];
  }).filter((path) => path !== "");
  return paths.length > 0 ? paths.map((path) => `\`${path}\``).join(", ") : "its schema";
}

function holds(predicate: Predicate, output: unknown): boolean {
  const read = readPointer(output, predicate.pointer);
  if ("present" in predicate) return read.found === predicate.present;
  if (!read.found) return false;
  if ("equals" in predicate) return stable(read.value) === stable(predicate.equals);
  const value = read.value;
  if (typeof value !== "number") return false;
  return "atLeast" in predicate ? value >= predicate.atLeast : value <= predicate.atMost;
}

/** The operation's input as a named-field object, or the construct a binding cannot address. */
function objectSchema(workflow: string, state: string, operation: Operation): Record<string, unknown> {
  const schema = schemaOf(operation.input, "input");
  const unsupported = ["$ref", "allOf", "oneOf", "anyOf", "not"].filter((key) => key in schema);
  if (unsupported.length > 0) {
    throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, whose input uses ${unsupported.map((key) => `\`${key}\``).join(", ")}; a binding maps named fields of one object`);
  }
  if (schema.type !== "object" || typeof schema.properties !== "object" || schema.properties === null) {
    throw new Error(`${workflow}: \`${state}\` binds \`${operation.id}\`, whose input is not an object schema with named fields; a binding maps named fields`);
  }
  return schema;
}

function schemaOf(schema: OperationSchema, side: "input" | "output"): Record<string, unknown> {
  return schema["~standard"].jsonSchema[side]({ target: "draft-2020-12" });
}

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const character of text) {
    hash ^= BigInt(character.codePointAt(0)!);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const fields = Object.keys(value as Record<string, unknown>).sort();
    return `{${fields.map((field) => `${JSON.stringify(field)}:${stable((value as Record<string, unknown>)[field])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const BINDING_KEYS = ["operation", "contract", "input", "outcomes", "classify", "writes"] as const;

function readBindings(bindings: unknown): Readonly<Record<string, OperationStepDefinition>> {
  if (bindings === null || typeof bindings !== "object" || Array.isArray(bindings)) {
    throw new Error("an operation bindings file is an object keyed by state; this one is not");
  }
  const read: Record<string, OperationStepDefinition> = {};
  for (const [state, entry] of Object.entries(bindings as Record<string, unknown>)) {
    read[state] = readBinding(state, entry);
  }
  return read;
}

function readBinding(state: string, entry: unknown): OperationStepDefinition {
  const binding = bindingObject(state, entry);
  bindingKeysFit(state, binding);
  return {
    operation: operationIn(state, binding.operation),
    outcomes: outcomesIn(state, binding.outcomes),
    ...optionalBinding(binding),
  };
}

function bindingObject(state: string, entry: unknown): Record<string, unknown> {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`\`${state}\` is bound to something that is not a binding object`);
  }
  return entry as Record<string, unknown>;
}

/** A binding carries no destination: where an outcome goes is the diagram's. */
function bindingKeysFit(state: string, binding: Record<string, unknown>): void {
  for (const key of Object.keys(binding)) {
    if (!(BINDING_KEYS as readonly string[]).includes(key)) {
      throw new Error(`\`${state}\` carries \`${key}\`, which a binding does not; destinations belong to the diagram`);
    }
  }
}

function operationIn(state: string, value: unknown): string {
  if (typeof value !== "string" || value === "") throw new Error(`\`${state}\` names no operation to bind`);
  return value;
}

function outcomesIn(state: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.some((one) => typeof one !== "string" || one === "")) {
    throw new Error(`\`${state}\` declares no finite outcomes; a step leaves on one`);
  }
  return [...value] as string[];
}

function optionalBinding(binding: Record<string, unknown>): Partial<OperationStepDefinition> {
  return {
    ...(typeof binding.contract === "string" ? { contract: binding.contract } : {}),
    ...(binding.input === undefined ? {} : { input: binding.input as Readonly<Record<string, InputBinding>> }),
    ...(binding.classify === undefined ? {} : { classify: binding.classify as Classifier }),
    ...(Array.isArray(binding.writes) ? { writes: binding.writes as string[] } : {}),
  };
}

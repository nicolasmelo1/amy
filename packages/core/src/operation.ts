/**
 * One operation, declared once: what it takes, what it returns, what it can
 * fail with and how it is documented. Every door — the command line, the
 * server, the SDK, a workflow — reads this declaration and runs it through
 * `invoke`, so whichever door calls, the same code runs
 * (docs/design/amy-speaks-in-domains.md).
 */
import type { InferInput, InferOutput, OperationSchema, StandardIssue, StandardResult } from "./standard-schema.js";
import type { StopSwitch } from "./ports/StopSwitch.js";

/**
 * Whether the proof gate planted a mutation of the contract's marks: the
 * fingerprint the projection adds and the usability it declares. The marks
 * themselves belong to the services' contract projection; the switch lives
 * beside the operation declarations so a contract reader finds it with them.
 */
export function contractMarkFalsified(name: "omit_operation_fingerprint" | "mark_unmounted_operation_usable"): boolean {
  return process.env.SF_FALSIFIER === name;
}

/** What every failure looks like at every door. */
export interface ErrorEnvelope {
  /** `<domain>.<reason>` for a declared error; `amy.input`, `amy.output` or `amy.internal` otherwise. */
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

/** One error an operation says it can return, documented like the rest of it. */
export interface DeclaredError {
  readonly description: string;
  /**
   * What reaches this error: its summary, and an input the operation answers
   * with it. `amy workflow check --json` reads its presence as the proof of
   * the error's outcome.
   */
  readonly example?: { readonly summary: string; readonly input: unknown };
  /**
   * The exit code a command line that ends in this error returns; 1 when
   * unsaid. Declared beside the error so the door maps codes without knowing
   * which operation it is running (the update's 1, 2 and 3 are the first use).
   */
  readonly exit?: number;
  /**
   * When this error is a question a terminal can answer: the input field the
   * answered choice is written to, the choice that means every option and the
   * field it sets instead, and what a door without a terminal says before it
   * takes every option as the old command did. A door with a terminal asks and
   * re-invokes; the API, the SDK and --json see the error itself (S26, S36).
   */
  readonly asks?: {
    readonly field: string;
    readonly every?: { readonly choice: string; readonly field: string; readonly value: unknown };
    readonly withoutTerminal?: string;
  };
}

/** An input with the output it produces, for the documentation and the tests. */
export interface OperationExample<Input, Output> {
  readonly summary: string;
  readonly input: Input;
  /** The output, or for a stream the events in the order they arrive. */
  readonly output: Output;
}

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

/** Where the operation is reached over HTTP. */
export interface HttpBinding {
  readonly method: HttpMethod;
  /** An OpenAPI path, `{field}` naming an input field. */
  readonly path: string;
  /** The status of a successful answer; 200 when unsaid. */
  readonly status?: number;
}

/** How the operation is spelled on the command line, when it has a command at all. */
export interface CliBinding {
  readonly words: readonly string[];
  /** Input fields taken by position, in order; every other field is a flag. */
  readonly positional?: readonly string[];
  /**
   * What the words before the last one mean on their own: `amy roster` is
   * `amy roster show` when the operation spelled `roster show` says so. One
   * per group of words, or the command line would have to guess.
   */
  readonly default?: boolean;
  /** Internal: reachable by name, absent from the help a person reads. */
  readonly hidden?: boolean;
  /** What a value flag's placeholder reads in the help, when it is not the default for its type. */
  readonly placeholders?: Readonly<Record<string, string>>;
  /**
   * Which specialized human renderer draws this command's output, by name.
   * The renderer is a pure projection over the validated output; the generic
   * field renderer is used when unsaid. Selection is declarative, so no
   * renderer branches on the operation it is drawing.
   */
  readonly presentation?: string;
  /**
   * Exit codes a successful output declares: when the named top-level field
   * holds one of the listed values, the command ends with that code. It is how
   * `work run` keeps exiting 1 for a failed move while still answering its
   * structured result, and no door has to know which field means what.
   */
  readonly exits?: readonly CliExitRule[];
  /**
   * Record fields whose dotted flags may also be spelled without the field
   * name, as they were before the generator: for a field named here,
   * `--<key> <value>` (or `--<key>=<value>`) is read as `--<field>.<key>`, the
   * generic spelling the record's schema declares. Setup's settings record
   * uses it to keep `--slack.token` beside `--settings.slack.token` (S9, S22).
   */
  readonly bareRecords?: readonly string[];
  /**
   * Boolean flags that choose one value of an enum input field: `--compose`
   * sets `mode` to `compose` (S23). The field stays the contract's enum; the
   * generator draws the named switch instead of a value option, and absent it
   * the schema's default (or nothing) applies.
   */
  readonly selects?: Readonly<Record<string, { readonly flag: string; readonly value: string }>>;
}

/** One declared exit: an output field, the values that trigger it, and the code. */
interface CliExitRule {
  readonly field: string;
  readonly values: readonly unknown[];
  readonly exit: number;
}

/**
 * What a plugin's operation is handed beside the ports: the directory the
 * profile running it owns, the machine's state root, and the plugin's own
 * settings slice, validated the way a mount's are.
 */
export interface OperationScope<Settings extends Record<string, unknown> = Record<string, unknown>> {
  /** The profile's state directory: everything a plugin owns lives under it. */
  readonly state: string;
  /** The machine's state root, for the one file that is nobody's profile. */
  readonly home: string;
  readonly settings: Settings;
}

/** What a handler is handed besides its input: the mounted ports, by name. */
export interface OperationContext {
  /**
   * The mounted port, by name. An operation that does not declare `mount: true`
   * runs before anything mounts, and asking for a port there is refused by name.
   */
  port(name: string): unknown;
  /**
   * The machine's handbrake, handed in by the host that invokes.
   *
   * An operation pauses through this, never by naming the file that holds the
   * request: `pid` and the signal stay the host's, and a loop elsewhere pauses
   * by the same switch once its own adapter is handed here (S14).
   */
  readonly stopSwitch?: StopSwitch;
  /**
   * The host's own capabilities, for an operation of amy's services that
   * reads the install before anything mounts (S25, S35). A plugin's operation
   * reaches the machine through its ports; this is the host's door for its own.
   */
  readonly host?: unknown;
  /** Present when the operation is a plugin's: where it runs and with what settings. */
  readonly plugin?: OperationScope;
}

/**
 * The scope a plugin's operation runs in, typed by the settings it declared;
 * refused, naming the operation, when the caller handed none.
 */
export function scopeOf<Settings extends Record<string, unknown>>(context: OperationContext, id: string): OperationScope<Settings> {
  if (!context.plugin) throw new Error(`\`${id}\` is a plugin's operation, and its caller handed it no profile to run in`);
  return context.plugin as OperationScope<Settings>;
}

/** One event a streaming operation yields. */
export interface StreamEvent<Name extends string = string, Data = unknown> {
  readonly event: Name;
  readonly data: Data;
}

// Registered, not local: a plugin answers with the core its own package
// resolves, and the host checks the answer with its copy. A local symbol would
// read a declared failure from another copy as an output.
const FAILURE: unique symbol = Symbol.for("@amykit/core/operation-failure");

/** A declared error, as a handler returns it. Made with `fail`. */
export interface Failure {
  readonly [FAILURE]: true;
  readonly error: ErrorEnvelope;
}

/** Extra capabilities handed to `operationContext` beside the mounted ports and handbrake. */
export interface OperationContextOptions {
  readonly plugin?: OperationScope;
  readonly host?: unknown;
}

/**
 * The context an operation is handed, and the rule for a machine that does not
 * assemble (S25, S35): an operation that does not declare `mount: true` runs
 * before anything mounts, and asking it for a port is refused by name. The rule
 * lives here, in core, so every door that runs an operation states it once —
 * setup, doctor and update read the install through repositories instead.
 */
export function operationContext(
  operation: { readonly id: string; readonly mount?: boolean },
  ports: Readonly<Record<string, unknown>> | ReadonlyMap<string, unknown> = {},
  stopSwitch?: StopSwitch,
  options?: OperationContextOptions,
): OperationContext {
  const mounted = operation.mount === true;
  const hasPort = (name: string): boolean => (ports instanceof Map ? ports.has(name) : Object.hasOwn(ports, name));
  const getPort = (name: string): unknown => (ports instanceof Map ? ports.get(name) : (ports as Readonly<Record<string, unknown>>)[name]);
  return {
    stopSwitch,
    ...(options?.plugin !== undefined ? { plugin: options.plugin } : {}),
    ...(options?.host !== undefined ? { host: options.host } : {}),
    port(name: string): unknown {
      if (!mounted) {
        throw new Error(`\`${operation.id}\` runs before anything mounts, so it cannot reach the \`${name}\` port`);
      }
      if (!hasPort(name)) {
        throw new Error(`\`${operation.id}\` asks for the \`${name}\` port, which this machine does not mount`);
      }
      return getPort(name);
    },
  };
}

export function fail(code: string, message: string, details?: unknown): Failure {
  return { [FAILURE]: true, error: details === undefined ? { code, message } : { code, message, details } };
}

/**
 * A declared failure thrown from a service instead of returned: a domain
 * method that has to unwind through an adapter keeps the code, message and
 * details the contract declared. An operation that declares the code answers
 * it as its declared error; one that does not still gets an internal error.
 */
export class DeclaredFailure extends Error {
  constructor(readonly code: string, message: string, readonly details?: unknown) {
    super(message);
    this.name = "DeclaredFailure";
  }
}

function isFailure(value: unknown): value is Failure {
  return typeof value === "object" && value !== null && FAILURE in value;
}

type EventSchemas = Readonly<Record<string, OperationSchema>>;
/** An event as its schema returns it, which is what a client reads and an example shows. */
type EventOf<E extends EventSchemas> = { [K in keyof E & string]: StreamEvent<K, InferOutput<E[K]>> }[keyof E & string];
/** An event as a handler yields it, before its schema validates it. */
type EventIn<E extends EventSchemas> = { [K in keyof E & string]: StreamEvent<K, InferInput<E[K]>> }[keyof E & string];

interface Declaration<I extends OperationSchema> {
  /** `<domain>.<verb-noun>`, unique in the contract. */
  readonly id: string;
  readonly domain: string;
  /** One line, what `--help` prints beside the command. */
  readonly summary: string;
  /** What it does and what it never does. */
  readonly description: string;
  readonly input: I;
  readonly errors?: Readonly<Record<string, DeclaredError>>;
  /** Callable only from this machine unless it says `false`. */
  readonly localOnly?: boolean;
  /** The ports it writes through; empty for a read. */
  readonly writes: readonly string[];
  /** Needs the machine assembled; read before mount otherwise. */
  readonly mount?: boolean;
  readonly http: HttpBinding;
  readonly cli?: CliBinding;
}

/** An operation that answers with one value. */
export interface ValueOperation<I extends OperationSchema = OperationSchema, O extends OperationSchema = OperationSchema> extends Declaration<I> {
  readonly output: O;
  /** Each input as a caller sends it, with the output as the caller reads it. */
  readonly examples: readonly OperationExample<InferInput<I>, InferOutput<O>>[];
  handler(input: InferOutput<I>, context: OperationContext): Promise<InferInput<O> | Failure>;
}

/** An operation that answers with named events, in order. */
export interface StreamOperation<I extends OperationSchema = OperationSchema, E extends EventSchemas = EventSchemas> extends Declaration<I> {
  readonly events: E;
  readonly examples: readonly OperationExample<InferInput<I>, readonly EventOf<E>[]>[];
  handler(input: InferOutput<I>, context: OperationContext): AsyncIterable<EventIn<E> | Failure>;
}

export type Operation = ValueOperation | StreamOperation;

/**
 * Declares one operation. The identity function, there for the types: input
 * and output are inferred from the schemas, never written by hand.
 */
export function defineOperation<I extends OperationSchema, O extends OperationSchema>(operation: ValueOperation<I, O>): ValueOperation<I, O>;
export function defineOperation<I extends OperationSchema, E extends EventSchemas>(operation: StreamOperation<I, E>): StreamOperation<I, E>;
export function defineOperation(operation: Operation): Operation {
  return operation;
}

export function isStream(operation: Operation): operation is StreamOperation {
  return "events" in operation;
}

/**
 * The collection the mount puts every mounted plugin's operations in, keyed
 * by id: what an action reaches by `operate`, and nothing a profile did not
 * mount.
 */
export const OPERATIONS_COLLECTION = "amy.operations";

/** One mounted plugin's operation, with the scope it runs in on this mount. */
export interface MountedOperation {
  readonly owner: string;
  readonly operation: DeclaredOperation;
  readonly scope: OperationScope;
}

/** Every operation a door can reach, by id. */
export interface Contract {
  readonly operations: ReadonlyMap<string, Operation>;
}

/**
 * Anything `defineOperation` returned. Its own schemas are erased here: a
 * contract holds operations of every shape, and `invoke` checks each one.
 */
export type DeclaredOperation = Pick<Operation, "id" | "domain" | "http">;

/** Joins operations into one contract, refusing an id declared twice. */
export function defineContract(operations: readonly DeclaredOperation[]): Contract {
  const byId = new Map<string, Operation>();
  for (const operation of operations) {
    if (byId.has(operation.id)) throw new Error(`the operation \`${operation.id}\` is declared twice`);
    byId.set(operation.id, operation as unknown as Operation);
  }
  return { operations: byId };
}

/** One item of a stream as `invoke` hands it on: an event, or the error that ended it. */
export type StreamItem =
  | { readonly kind: "event"; readonly event: string; readonly data: unknown }
  | { readonly kind: "error" | "internal"; readonly error: ErrorEnvelope };

/**
 * How an invocation ended: an output, a stream, a declared error, an input
 * the schema refused, or something the operation never declared.
 */
export type Invocation =
  | { readonly kind: "output"; readonly output: unknown }
  | { readonly kind: "stream"; readonly events: AsyncIterable<StreamItem> }
  | { readonly kind: "error" | "refused" | "internal"; readonly error: ErrorEnvelope };

/**
 * Runs one operation in process, validating the input before the handler and
 * the output after it against the operation's own schemas: the one road every
 * door takes. A code the operation never declared, a throw, or an output its
 * schema refuses comes back as internal, naming the operation.
 */
export async function invoke(contract: Contract, id: string, input: unknown, context: OperationContext): Promise<Invocation> {
  const operation = contract.operations.get(id);
  if (!operation) return { kind: "refused", error: { code: "amy.unknown_operation", message: `no operation \`${id}\` is in the contract` } };

  let accepted: StandardResult<unknown>;
  try {
    accepted = await validate(operation.input, input);
  } catch (error) {
    return { kind: "internal", error: thrown(id, error) };
  }
  if (accepted.issues) {
    return { kind: "refused", error: { code: "amy.input", message: `\`${id}\` refused its input: ${describe(accepted.issues)}`, details: plain(accepted.issues) } };
  }
  if (isStream(operation)) return { kind: "stream", events: streamed(operation, accepted.value, context) };

  let answered: unknown;
  try {
    answered = await operation.handler(accepted.value, context);
  } catch (error) {
    return thrownBy(operation, id, error);
  }
  if (isFailure(answered)) return declaredOrInternal(operation, answered.error);

  let output: StandardResult<unknown>;
  try {
    output = await validate(operation.output, answered);
  } catch (error) {
    return { kind: "internal", error: thrown(id, error) };
  }
  if (output.issues) {
    return { kind: "internal", error: { code: "amy.output", message: `\`${id}\` answered an output its schema refuses: ${describe(output.issues)}`, details: plain(output.issues) } };
  }
  return { kind: "output", output: output.value };
}

async function* streamed(operation: StreamOperation, input: unknown, context: OperationContext): AsyncGenerator<StreamItem> {
  try {
    for await (const item of operation.handler(input, context)) {
      if (isFailure(item)) {
        const ended = declaredOrInternal(operation, item.error);
        yield { kind: ended.kind === "error" ? "error" : "internal", error: ended.error };
        return;
      }
      const checked = await checkEvent(operation, item);
      yield checked;
      if (checked.kind !== "event") return;
    }
  } catch (error) {
    yield { kind: "internal", error: thrown(operation.id, error) };
  }
}

async function checkEvent(operation: StreamOperation, item: StreamEvent): Promise<StreamItem> {
  const schema = Object.hasOwn(operation.events, item.event) ? operation.events[item.event] : undefined;
  if (!schema) {
    return { kind: "internal", error: { code: "amy.output", message: `\`${operation.id}\` yielded \`${item.event}\`, an event it does not declare` } };
  }
  const data = await validate(schema, item.data);
  if (data.issues) {
    return { kind: "internal", error: { code: "amy.output", message: `\`${operation.id}\` yielded a \`${item.event}\` its schema refuses: ${describe(data.issues)}`, details: plain(data.issues) } };
  }
  return { kind: "event", event: item.event, data: data.value };
}

/** A throw from a handler: a declared code it declared answers as that error, anything else is internal. */
function thrownBy(operation: Operation, id: string, error: unknown): { kind: "error" | "internal"; error: ErrorEnvelope } {
  if (error instanceof DeclaredFailure) {
    const envelope: ErrorEnvelope = {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
    return declaredOrInternal(operation, envelope);
  }
  return { kind: "internal", error: thrown(id, error) };
}

function declaredOrInternal(operation: Operation, error: ErrorEnvelope): { kind: "error" | "internal"; error: ErrorEnvelope } {
  if (operation.errors && Object.hasOwn(operation.errors, error.code)) return { kind: "error", error };
  // A code under `amy.` is the contract's own: an adapter refused before the
  // operation could answer, and the reason is the message it carries.
  if (error.code.startsWith("amy.")) return { kind: "error", error };
  return {
    kind: "internal",
    error: { code: "amy.internal", message: `\`${operation.id}\` failed with \`${error.code}\`, which it does not declare: ${error.message}`, details: error },
  };
}

function thrown(id: string, error: unknown): ErrorEnvelope {
  if (error instanceof Error) {
    const details: Record<string, unknown> = {};
    if (error.name && error.name !== "Error") details.name = error.name;
    if (error.cause !== undefined) details.cause = error.cause instanceof Error ? error.cause.message : String(error.cause);
    if ("code" in error && typeof (error as { code?: unknown }).code === "string") details.code = (error as { code: string }).code;
    if ("details" in error && (error as { details?: unknown }).details !== undefined) details.details = (error as { details: unknown }).details;
    return {
      code: "amy.internal",
      message: `\`${id}\` threw: ${error.message}`,
      ...(Object.keys(details).length > 0 ? { details } : {}),
    };
  }
  return { code: "amy.internal", message: `\`${id}\` threw: ${String(error)}` };
}

async function validate(schema: OperationSchema, value: unknown): Promise<StandardResult<unknown>> {
  return schema["~standard"].validate(value);
}

/** Issues as plain data: a library's own issue objects may carry cycles no door can serialise. */
function plain(issues: readonly StandardIssue[]): { message: string; path: string[] }[] {
  return [...issues].map((issue) => ({
    message: issue.message,
    path: (issue.path ?? []).map((segment) => String(typeof segment === "object" ? segment.key : segment)),
  }));
}

function describe(issues: readonly StandardIssue[]): string {
  return plain(issues)
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

/** What the document says about the contract as a whole. */
export interface DocumentInfo {
  readonly title: string;
  /** Its major is the contract's: raised on purpose, the only way a breaking change gets through. */
  readonly version: string;
  readonly description: string;
}

const TARGET = { target: "draft-2020-12" } as const;
const ERROR_SCHEMA = {
  type: "object",
  description: "Every failure, at every door.",
  required: ["code", "message"],
  properties: {
    code: { type: "string", description: "`<domain>.<reason>` for a declared error, `amy.<reason>` for one the contract raised." },
    message: { type: "string", description: "What went wrong, for a person." },
    details: { description: "What the error carries beyond its message, when it carries anything." },
  },
} as const;

type Json = Record<string, unknown>;

/**
 * The contract as an OpenAPI 3.1 document: each operation one path and
 * method, its schemas in JSON Schema 2020-12 straight from the library that
 * declared them, `x-amy-local-only` and `x-amy-writes` on every operation.
 */
export function contractDocument(contract: Contract, info: DocumentInfo): Json {
  const paths: Record<string, Record<string, Json>> = {};
  const ordered = [...contract.operations.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const operation of ordered) {
    const at = (paths[operation.http.path] ??= {});
    if (at[operation.http.method]) throw new Error(`\`${operation.id}\` takes ${operation.http.method} ${operation.http.path}, which another operation already took`);
    at[operation.http.method] = describeOperation(operation);
  }
  return {
    openapi: "3.1.0",
    info: { title: info.title, version: info.version, description: info.description },
    paths,
    components: { schemas: { Error: ERROR_SCHEMA } },
  };
}

function describeOperation(operation: Operation): Json {
  const input = jsonSchema(operation.input, "input", `${operation.id}/input`);
  const takesBody = operation.http.method !== "get" && operation.http.method !== "delete";
  return {
    operationId: operation.id,
    summary: operation.summary,
    description: operation.description,
    tags: [operation.domain],
    "x-amy-domain": operation.domain,
    "x-amy-local-only": operation.localOnly ?? true,
    "x-amy-writes": [...operation.writes],
    "x-amy-examples": operation.examples.map((one) => ({ summary: one.summary, input: one.input, output: one.output })),
    ...errorsProperty(operation.errors),
    ...(operation.cli ? { "x-amy-cli": cliDocument(operation.cli) } : {}),
    ...(takesBody ? bodyOf(operation, input) : { parameters: parametersOf(operation, input, () => true) }),
    responses: {
      [String(operation.http.status ?? 200)]: answerOf(operation),
      default: {
        description: "A declared error, an input the schema refused, or an internal error.",
        content: { "application/json": { schema: errorsOf(operation) } },
      },
    },
  };
}

/** The declared errors as the document spells them, when there are any. */
function errorsProperty(errors: Operation["errors"]): Json {
  const declared = Object.entries(errors ?? {});
  if (declared.length === 0) return {};
  return {
    "x-amy-errors": Object.fromEntries(
      declared.map(([code, error]) => [
        code,
        {
          description: error.description,
          ...(error.example === undefined ? {} : { example: error.example }),
          ...(error.exit === undefined ? {} : { exit: error.exit }),
          ...(error.asks === undefined ? {} : { asks: error.asks }),
        },
      ]),
    ),
  };
}

/** The command a binding spells: its words, positional, flags and exit rules. */
function cliDocument(cli: NonNullable<Operation["cli"]>): Json {
  return {
    words: [...cli.words],
    positional: [...(cli.positional ?? [])],
    ...(cli.default ? { default: true } : {}),
    ...(cli.hidden ? { hidden: true } : {}),
    ...(cli.placeholders ? { placeholders: { ...cli.placeholders } } : {}),
    ...(cli.presentation ? { presentation: cli.presentation } : {}),
    ...(cli.exits ? { exits: cli.exits.map((rule) => ({ field: rule.field, values: [...rule.values], exit: rule.exit })) } : {}),
    ...(cli.bareRecords ? { bareRecords: [...cli.bareRecords] } : {}),
    ...(cli.selects ? { selects: cli.selects } : {}),
  };
}

function answerOf(operation: Operation): Json {
  const example = operation.examples[0];
  if (isStream(operation)) {
    const events = Object.fromEntries(Object.entries(operation.events).map(([name, schema]) => [name, jsonSchema(schema, "output", `${operation.id}/events/${name}`)]));
    return {
      description: `A stream of ${Object.keys(events).map((name) => `\`${name}\``).join(", ")} events.`,
      content: {
        "text/event-stream": {
          schema: { type: "string", description: "Server-sent events, one per event the operation yields." },
          "x-amy-events": events,
          ...(example ? { example: example.output } : {}),
        },
      },
    };
  }
  return {
    description: operation.summary,
    content: { "application/json": { schema: jsonSchema(operation.output, "output", `${operation.id}/output`), ...(example ? { example: example.output } : {}) } },
  };
}

function errorsOf(operation: Operation): Json {
  return {
    allOf: [{ $ref: "#/components/schemas/Error" }],
    ...errorsProperty(operation.errors),
  };
}

/** The input fields as parameters: those `taken` says, in the path when the path names them, in the query otherwise. */
function parametersOf(operation: Operation, input: Json, taken: (name: string) => boolean): Json[] {
  const properties = (input.properties ?? {}) as Record<string, Json>;
  const required = new Set((input.required ?? []) as string[]);
  return Object.entries(properties)
    .filter(([name]) => taken(name))
    .map(([name, schema]) => {
      const inPath = inPathOf(operation, name);
      return {
        name,
        in: inPath ? "path" : "query",
        required: inPath || required.has(name),
        description: typeof schema.description === "string" ? schema.description : "",
        schema: withDefinitions(input, name, schema),
      };
    });
}

/**
 * A field lifted out of its input into a parameter keeps the definitions its
 * references point at, as a resource of its own, or `#/$defs/...` would
 * resolve against the root of the document.
 */
function withDefinitions(input: Json, name: string, schema: Json): Json {
  if (!input.$defs || !JSON.stringify(schema).includes('"#/$defs/')) return schema;
  return { $id: `${String(input.$id)}/parameters/${name}`, $defs: input.$defs, ...schema };
}

function inPathOf(operation: Operation, name: string): boolean {
  return operation.http.path.includes(`{${name}}`);
}

/**
 * A method with a body: the fields its path names are path parameters, and
 * every other field is the body, so a URL can be built and the body holds
 * no field twice.
 */
function bodyOf(operation: Operation, input: Json): Json {
  const inPath = (name: string): boolean => inPathOf(operation, name);
  const parameters = parametersOf(operation, input, inPath);
  const schema = bodySchemaOf(input, inPath);
  const example = operation.examples[0];
  const emptied = schema.properties !== undefined && Object.keys(schema.properties as Json).length === 0;
  return {
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(parameters.length > 0 && emptied
      ? {}
      : { requestBody: { required: true, content: { "application/json": { schema, ...(example ? { example: exampleBodyOf(example.input, inPath) } : {}) } } } }),
  };
}

/** The input schema without the fields the path carries; a schema with no properties (an array, a scalar) is left as it is. */
function bodySchemaOf(input: Json, inPath: (name: string) => boolean): Json {
  if (input.properties === undefined) return input;
  const properties = Object.fromEntries(Object.entries(input.properties as Record<string, Json>).filter(([name]) => !inPath(name)));
  const required = ((input.required ?? []) as string[]).filter((name) => !inPath(name));
  return { ...input, properties, ...(required.length > 0 || input.required ? { required } : {}) };
}

/** An example's input without the fields the path carries; anything but a plain object is left as it is. */
function exampleBodyOf(input: unknown, inPath: (name: string) => boolean): unknown {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([name]) => !inPath(name)));
}

/**
 * A schema as the library wrote it, without its dialect line. One carrying
 * `$defs` gets an `$id`, so its `#/$defs/...` references resolve inside it
 * rather than against the root of the OpenAPI document.
 */
function jsonSchema(schema: OperationSchema, side: "input" | "output", at: string): Json {
  const { $schema: _dialect, ...rest } = schema["~standard"].jsonSchema[side](TARGET);
  return rest.$defs && rest.$id === undefined ? { $id: `urn:amy:operation:${at}`, ...rest } : rest;
}

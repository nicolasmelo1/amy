/**
 * A workflow's start, derived from what the workflow declares (S21, S34).
 *
 * A workflow that says what a caller must pass — its `input` — and the word a
 * person types gets the same thing a plugin gets: an operation in the contract,
 * with its input spelled by the same accepted set and its command drawn by the
 * same generator. setup is the first, and nothing about it is setup's.
 */
import type { ConfigField, ConfigFieldType, ConfigSchema } from "./config-schema.js";
import { type OperationContext, type ValueOperation, defineOperation } from "./operation.js";
import type { InferOutput, OperationSchema, StandardIssue, StandardResult } from "./standard-schema.js";

/** One field's JSON schema, in the five types the accepted set names. */
function fieldJson(field: ConfigField): Record<string, unknown> {
  const description = field.description;
  switch (field.type) {
    case "string":
    case "number":
    case "boolean":
    case "oneOf":
      return { description, type: field.type === "oneOf" ? "string" : field.type };
    case "string[]":
      return { description, type: "array", items: { type: "string" } };
    case "record":
      // One record field, and only one: the accepted set admits it for a
      // workflow's start, and the generator spells it `--<field>.<key> <value>`
      // (S22). Nothing else is a record.
      return {
        description,
        type: "object",
        propertyNames: { type: "string" },
        additionalProperties: { type: "string" },
      };
  }
}

/** What is wrong with one value for its field, in words a person can read. */
const CHECKS: Record<ConfigFieldType, (value: unknown) => string | undefined> = {
  string: (value) => (typeof value === "string" ? undefined : "expected a string"),
  oneOf: (value) => (typeof value === "string" ? undefined : "expected a string"),
  number: (value) => (typeof value === "number" && Number.isFinite(value) ? undefined : "expected a number"),
  boolean: (value) => (typeof value === "boolean" ? undefined : "expected a boolean"),
  "string[]": (value) =>
    Array.isArray(value) && value.every((one) => typeof one === "string") ? undefined : "expected a list of strings",
  record: (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      && Object.values(value as Record<string, unknown>).every((one) => typeof one === "string")
      ? undefined
      : "expected an object of strings",
};

function fieldIssue(value: unknown, field: ConfigField): string | undefined {
  return CHECKS[field.type](value);
}

/** A minimal Standard schema over a workflow start's declared input: no runtime library in core. */
function schemaOf(json: Record<string, unknown>, input: ConfigSchema): OperationSchema {
  const validate = (value: unknown): StandardResult<unknown> => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { issues: [{ message: "expected an object" }] };
    }
    const source = value as Record<string, unknown>;
    const accepted: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(input)) {
      const given = source[key];
      if (given === undefined) continue;
      const issue = fieldIssue(given, field as ConfigField);
      if (issue !== undefined) {
        const entry: StandardIssue = { message: `${key}: ${issue}`, path: [key] };
        return { issues: [entry] };
      }
      accepted[key] = given;
    }
    return { value: accepted };
  };
  const written = (): Record<string, unknown> => ({ $schema: "https://json-schema.org/draft/2020-12/schema", ...json });
  return {
    "~standard": {
      version: 1,
      vendor: "amy",
      validate,
      jsonSchema: { input: written, output: written },
    },
  };
}

/** The accepted set a workflow's start declares, as the operation input it is. */
export function startInputOf<In extends ConfigSchema>(input: In): OperationSchema {
  const properties: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(input)) properties[key] = fieldJson(field as ConfigField);
  const records = Object.entries(input).filter(([, field]) => (field as ConfigField).type === "record");
  if (records.length > 1) {
    throw new Error(`a workflow's start declares ${records.length} record fields; the accepted set admits one`);
  }
  return schemaOf({ type: "object", properties }, input);
}

/** What a workflow declares for its start, beside the word. */
export interface WorkflowStartDeclaration<In extends ConfigSchema, O extends OperationSchema> {
  /** The word a person types: `["setup"]` or `["workflow", "new"]`. */
  readonly words: readonly string[];
  /** `<domain>.start`, unique in the contract. */
  readonly id: string;
  readonly domain: string;
  readonly summary: string;
  readonly description: string;
  /** What a caller must pass, exactly what the workflow declares as its input. */
  readonly input: In;
  readonly output: O;
  /** Local-only by default: a start runs the machine, so it is never routed (S11). */
  readonly localOnly?: boolean;
  /** Fields taken by position, in the order a person types them. */
  readonly positional?: readonly string[];
  /** What a value flag's placeholder reads, when it is not the default for its type. */
  readonly placeholders?: Readonly<Record<string, string>>;
  /** Which named human renderer draws this start's output, when one is specialized. */
  readonly presentation?: string;
  /** Record fields whose dotted flags may also be spelled bare: `--<key>` for `--<field>.<key>`. */
  readonly bareRecords?: readonly string[];
  readonly errors?: Readonly<Record<string, { readonly description: string }>>;
  handler(input: Record<string, unknown>, context: OperationContext): Promise<InferOutput<O>>;
}

/**
 * The operation a workflow's declared start becomes.
 *
 * `mount: false`: a start reads the install before anything mounts, and its
 * ports are refused by name by the context core hands every operation (S35).
 */
export function defineWorkflowStart<In extends ConfigSchema, O extends OperationSchema>(
  declaration: WorkflowStartDeclaration<In, O>,
): ValueOperation<OperationSchema, O> {
  return defineOperation<OperationSchema, O>({
    id: declaration.id,
    domain: declaration.domain,
    summary: declaration.summary,
    description: declaration.description,
    input: startInputOf(declaration.input),
    output: declaration.output,
    errors: declaration.errors ?? {},
    writes: [],
    mount: false,
    localOnly: declaration.localOnly ?? true,
    http: { method: "post", path: `/${declaration.domain}/start` },
    cli: {
      words: [...declaration.words],
      ...(declaration.positional ? { positional: [...declaration.positional] } : {}),
      ...(declaration.placeholders ? { placeholders: { ...declaration.placeholders } } : {}),
      ...(declaration.presentation ? { presentation: declaration.presentation } : {}),
      ...(declaration.bareRecords ? { bareRecords: [...declaration.bareRecords] } : {}),
    },
    examples: [],
    handler: declaration.handler as never,
  });
}

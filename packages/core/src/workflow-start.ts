/**
 * A workflow's start, derived from what the workflow declares (S21, S34).
 *
 * A workflow that says what a caller must pass — its `input` — and the word a
 * person types gets the same thing a plugin gets: an operation in the contract,
 * with its input spelled by the same accepted set and its command drawn by the
 * same generator. setup is the first, and nothing about it is setup's.
 */
import { z } from "zod";
import type { ConfigField, ConfigSchema } from "./config-schema.js";
import { type OperationContext, type ValueOperation, defineOperation } from "./operation.js";
import type { OperationSchema } from "./standard-schema.js";

/** One config field as an operation's input field: the same five types, none added. */
function fieldSchema(field: ConfigField): z.ZodTypeAny {
  switch (field.type) {
    case "string":
      return z.string().optional().describe(field.description);
    case "number":
      return z.number().optional().describe(field.description);
    case "boolean":
      return z.boolean().optional().describe(field.description);
    case "string[]":
      return z.array(z.string()).optional().describe(field.description);
    case "oneOf":
      return z.string().optional().describe(field.description);
    case "record":
      // One record field, and only one: the accepted set admits it for a
      // workflow's start, and the generator spells it `--<field>.<key> <value>`
      // (S22). Nothing else is a record.
      return z.record(z.string(), z.string()).optional().describe(field.description);
  }
}

/** The accepted set a workflow's start declares, as the operation input it is. */
export function startInputOf<In extends ConfigSchema>(input: In): OperationSchema {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(input)) shape[key] = fieldSchema(field as ConfigField);
  const records = Object.entries(input).filter(([, field]) => (field as ConfigField).type === "record");
  if (records.length > 1) {
    throw new Error(`a workflow's start declares ${records.length} record fields; the accepted set admits one`);
  }
  return z.object(shape);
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
  readonly errors?: Readonly<Record<string, { readonly description: string }>>;
  handler(input: Record<string, unknown>, context: OperationContext): Promise<z.output<O>>;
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
    },
    examples: [],
    handler: declaration.handler as never,
  });
}

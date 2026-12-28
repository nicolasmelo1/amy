/**
 * The one rule every door reads about an operation's input and output
 * (docs/design/every-endpoint-is-named-before-it-is-built.md, S88-S91).
 *
 * Both input and output are a flat root object whose fields are `string`,
 * `number`, `integer`, `boolean`, a `string` enum, or an array of those,
 * optional or defaulted. A `#/$defs/x` reference is followed once, and its
 * target must be one of those too. Everything else — including unreadable
 * schemas and open maps (`additionalProperties`) — is refused at mount,
 * naming the plugin and the field, in one list.
 */
import type { OperationSchema } from "./standard-schema.js";

type Json = Record<string, unknown>;
type Side = "input" | "output";

/** One reason a schema is not one a door can spell, at the root or at a field. */
interface SchemaFinding {
  readonly where: string;
  readonly why: string;
}

/** What a plugin declares of an operation: the input, the output, and the name a refusal quotes. */
export interface DeclaredSchemaSide {
  readonly id: string;
  readonly input?: OperationSchema;
  readonly output?: OperationSchema;
}

/** The field types a door can spell as a flag, a parameter or a body member. */
const PLAIN = new Set(["string", "number", "integer", "boolean"]);

/** The words each door keeps for itself. */
const DOORS = new Set(["json", "help", "invoke"]);

/** The three words a door cannot read in one flat field list. */
const UNSPELLABLE = ["allOf", "anyOf", "oneOf"] as const;

/** A `$ref` this rule follows: a definition of the same document, and nothing else. */
const REF = /^#\/\$defs\/([^/]+)$/;

const TARGET = { target: "draft-2020-12" } as const;

const NESTING = "is an object, which no door can spell as one flat field";

/**
 * Every refusal one plugin's operation schema draws, each naming the plugin,
 * the operation and the field at fault.
 */
export function operationSchemaRefusals(plugin: string, operation: DeclaredSchemaSide): string[] {
  const refusals: string[] = [];
  for (const side of ["input", "output"] as const) {
    const declared = operation[side];
    if (!declared) continue;
    const read = jsonOf(declared, side);
    if (!read.ok) {
      refusals.push(`${plugin}: operation \`${operation.id}\` ${side} could not be read as JSON Schema: ${read.error}`);
      continue;
    }
    for (const finding of schemaFindings(read.json, side)) {
      refusals.push(`${plugin}: operation \`${operation.id}\` ${side}${finding.where} ${finding.why}`);
    }
  }
  return refusals;
}

/** The JSON Schema an operation's side declares, without its dialect line. */
function jsonOf(schema: OperationSchema, side: Side): { ok: true; json: Json } | { ok: false; error: string } {
  try {
    const written = schema["~standard"].jsonSchema[side](TARGET) as Json;
    const { $schema: _dialect, ...rest } = written;
    return { ok: true, json: rest };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** What is wrong with one side's schema: the root first, then each of its fields. */
function schemaFindings(root: Json, side: Side): SchemaFinding[] {
  const defs = (root.$defs ?? {}) as Record<string, Json>;
  const findings: SchemaFinding[] = [];
  const followed = objectRoot(root, defs, findings);
  if (followed !== undefined) fieldsOf(followed, defs, findings, side);
  return findings;
}

/** The schema a root names, followed once when it is a reference; undefined when it is refused. */
function objectRoot(root: Json, defs: Record<string, Json>, findings: SchemaFinding[]): Json | undefined {
  const node = followRef(root, defs, "", findings);
  if (node === undefined) return undefined;
  for (const word of UNSPELLABLE) {
    if (!(word in node)) continue;
    findings.push({ where: "", why: `uses \`${word}\`, which no door can spell in one flat field list` });
    return undefined;
  }
  if (node.type !== "object") {
    findings.push({ where: "", why: "is not a flat root object: a schema is an object whose fields are plain values" });
    return undefined;
  }
  if (node.additionalProperties !== undefined && node.additionalProperties !== false) {
    findings.push({ where: "", why: "allows arbitrary keys (`additionalProperties`), which no door can spell as a fixed field list" });
    return undefined;
  }
  return node;
}

/** One `$ref`, followed once to its definition; a chain, a missing target or a foreign ref is refused. */
function followRef(node: Json, defs: Record<string, Json>, where: string, findings: SchemaFinding[]): Json | undefined {
  const ref = node.$ref;
  if (ref === undefined) return node;
  const name = typeof ref === "string" ? REF.exec(ref)?.[1] : undefined;
  if (name === undefined) {
    findings.push({ where, why: `refers to \`${String(ref)}\`, which is not a definition of this document` });
    return undefined;
  }
  const target = defs[name];
  if (target === undefined) {
    findings.push({ where, why: `refers to #/$defs/${name}, which this document does not define` });
    return undefined;
  }
  if (target.$ref !== undefined) {
    findings.push({ where, why: `refers to #/$defs/${name}, which is itself a reference; a ref is followed once` });
    return undefined;
  }
  return target;
}

/** Each field of a flat root object: its name, its uniqueness and its type. */
function fieldsOf(object: Json, defs: Record<string, Json>, findings: SchemaFinding[], side: Side): void {
  const held = new Map<string, string>();
  const seen = { records: 0 };
  for (const [name, field] of Object.entries((object.properties ?? {}) as Record<string, Json>)) {
    const where = ` field \`${name}\``;
    const normal = name.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
    const prior = held.get(normal);
    if (prior !== undefined) findings.push({ where, why: `normalises to \`${normal}\`, which field \`${prior}\` already holds` });
    else held.set(normal, name);
    if (DOORS.has(normal)) findings.push({ where, why: `is a door's own name (\`${normal}\`), which no field may take` });
    if (/^no-/i.test(name)) findings.push({ where, why: "is a `no-` name, which a door reads as the negation of another field" });
    findings.push(...fieldFindings(field, defs, where, side, seen));
  }
}

/** What one field declares, followed once when it is a reference. */
function fieldFindings(raw: Json, defs: Record<string, Json>, where: string, side: Side, seen: { records: number }): SchemaFinding[] {
  const findings: SchemaFinding[] = [];
  const node = followRef(raw, defs, where, findings);
  if (node === undefined) return findings;
  if (isRecordField(node, side)) {
    if (seen.records === 0) {
      seen.records = 1;
      return findings;
    }
    findings.push({ where, why: "is a second record field; the accepted set admits one, a workflow's start (S22)" });
    return findings;
  }
  const word = UNSPELLABLE.find((one) => one in node);
  if (word !== undefined) {
    findings.push({ where, why: `uses \`${word}\`, which no door can spell in one flat field list` });
    return findings;
  }
  if (node.type === "array") return arrayFindings(node, defs, where, findings);
  if (!plain(node)) {
    findings.push({ where, why: node.type === "object" ? NESTING : `has type \`${String(node.type)}\`, which is no plain value` });
  }
  return findings;
}

/** The one record field the accepted set admits, for a workflow's input start: keys to plain values. */
function isRecordField(node: Json, side: Side): boolean {
  if (side !== "input" || node.type !== "object") return false;
  return recordField(node);
}

/** What an array field's items must be: a plain value, never another object. */
function arrayFindings(node: Json, defs: Record<string, Json>, where: string, findings: SchemaFinding[]): SchemaFinding[] {
  const items = (node.items ?? {}) as Json;
  const item = followRef(items, defs, where, findings);
  if (item !== undefined && !plain(item)) {
    const reason = item.type === "object"
      ? `${NESTING}; an array of \`object\` is no field`
      : `is an array of \`${String(item.type)}\`, which is no plain value`;
    findings.push({ where, why: reason });
  }
  return findings;
}

/** The one record field the accepted set admits, for a workflow's start: keys to plain values. */
function recordField(node: Json): boolean {
  if (node.properties !== undefined) return false;
  const values = node.additionalProperties as unknown;
  return typeof values === "object" && values !== null && plain(values as Json);
}

/** Whether a field's type is one a door can spell: a plain value, or a string enum. */
function plain(node: Json): boolean {
  if (node.type === "string" && Array.isArray(node.enum)) return node.enum.every((one) => typeof one === "string");
  return typeof node.type === "string" && PLAIN.has(node.type) && node.properties === undefined;
}
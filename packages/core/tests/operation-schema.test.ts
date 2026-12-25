import { describe, expect, it } from "vitest";
import { contractDocument, defineContract, type DeclaredOperation, type OperationSchema } from "../src/index.js";
import { type HostServices, mount } from "../src/mount.js";
import type { Plugin } from "../src/plugin.js";

/** The schema rule's module, or {} while the work has not built it yet. */
async function operationSchemaModule(): Promise<Record<string, unknown>> {
  const specifier = "../src/operation-schema.js";
  try {
    return (await import(specifier)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-24T12:00:00.000Z"),
  paths: { state: "/w/.amy" },
};

function schemaOf(json: Record<string, unknown>): OperationSchema {
  return { "~standard": { jsonSchema: { input: () => json, output: () => json } } } as unknown as OperationSchema;
}

/** The accepted set S88 and S89 name: plain fields, a default, an array, and one $defs ref followed once. */
const INPUT = {
  type: "object",
  properties: {
    id: { type: "string" },
    limit: { type: "integer" },
    ratio: { type: "number" },
    force: { type: "boolean", default: false },
    when: { $ref: "#/$defs/When" },
    tags: { type: "array", items: { type: "string" } },
  },
  required: ["id"],
  $defs: { When: { type: "string", enum: ["now", "later"] } },
};

function operationOf(input: Record<string, unknown>): DeclaredOperation {
  const operation = {
    id: "notes.read-note",
    domain: "notes",
    summary: "Reads one note.",
    description: "Answers one note.",
    input: schemaOf(input),
    output: schemaOf({ type: "object", properties: { text: { type: "string" } } }),
    errors: {},
    writes: [],
    http: { method: "post", path: "/notes" },
    examples: [],
    handler: async () => ({ text: "a" }),
  };
  return operation as unknown as DeclaredOperation;
}

describe("an operation schema every door can spell", () => {
  it("a17_the_accepted_schema_mounts_and_every_door_spells_it", async () => {
    const module = await operationSchemaModule();
    const refusals = module.operationSchemaRefusals as ((plugin: string, operation: unknown) => string[]) | undefined;
    expect(typeof refusals).toBe("function");
    if (refusals === undefined) return;

    const operation = operationOf(INPUT);
    expect(refusals("@amykit/plugin-accepted", operation)).toEqual([]);

    const accepted: Plugin = { name: "@amykit/plugin-accepted", register: () => {}, operations: [operation] };
    const outcome = await mount([accepted], {}, HOST);
    expect(outcome.ok).toBe(true);

    // Every door reads the one contract: the document it builds names each field.
    const document = contractDocument(defineContract([operation]), { title: "amy", version: "1.0.0", description: "d" }) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const described = JSON.stringify(document.paths["/notes"]?.post);
    for (const field of ["id", "limit", "ratio", "force", "when", "tags"]) expect(described).toContain(`"${field}"`);
  });

  it("refuses nested output schemas just like nested input schemas (S88)", async () => {
    const module = await operationSchemaModule();
    const refusals = module.operationSchemaRefusals as ((plugin: string, operation: unknown) => string[]) | undefined;
    expect(typeof refusals).toBe("function");
    if (refusals === undefined) return;
    const output = {
      type: "object",
      properties: { roster: { type: "object", properties: { name: { type: "string" } } }, notes: { type: "array", items: { type: "object" } } },
    };
    const operation = { ...operationOf(INPUT), output: schemaOf(output) };
    const found = refusals("@amykit/plugin-nested-output", operation);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain("output field `roster`");
    expect(found[1]).toContain("output field `notes`");
  });

  it("refuses unreadable schemas and arbitrary-key maps (additionalProperties)", async () => {
    const module = await operationSchemaModule();
    const refusals = module.operationSchemaRefusals as ((plugin: string, operation: unknown) => string[]) | undefined;
    expect(typeof refusals).toBe("function");
    if (refusals === undefined) return;
    const unreadable = {
      ...operationOf(INPUT),
      input: { "~standard": { jsonSchema: { input: () => { throw new Error("boom"); }, output: () => ({}) } } },
    };
    expect(refusals("@amykit/plugin-broken", unreadable)[0]).toContain("could not be read as JSON Schema: boom");

    const openMap = operationOf({ type: "object", additionalProperties: { type: "string" } });
    expect(refusals("@amykit/plugin-open", openMap)[0]).toContain("additionalProperties");
  });

  it("names non-object invalid field types without calling them objects", async () => {
    const module = await operationSchemaModule();
    const refusals = module.operationSchemaRefusals as ((plugin: string, operation: unknown) => string[]) | undefined;
    expect(typeof refusals).toBe("function");
    if (refusals === undefined) return;
    const operation = operationOf({
      type: "object",
      properties: {
        empty: { type: "null" },
        items: { type: "array", items: { type: "null" } },
      },
    });
    const found = refusals("@amykit/plugin-invalid", operation);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain("has type `null`");
    expect(found[0]).not.toContain("is an object");
    expect(found[1]).toContain("is an array of `null`");
    expect(found[1]).not.toContain("is an object");
  });
});
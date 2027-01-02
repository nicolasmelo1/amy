import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validate } from "@hyperjump/json-schema/openapi-3-1";
import { describe, expect, it } from "vitest";
import { API_MAJOR, services, servicesDocument } from "../src/index.js";
import { notes } from "./example/packages/services/src/domains/notes/index.js";

const OPENAPI_31 = "https://spec.openapis.org/oas/3.1/schema-base";

describe("the services' contract", () => {
  it("builds a valid OpenAPI 3.1 document with no domain at all", async () => {
    const document = servicesDocument([]);
    expect(document.paths).toEqual({});
    expect((await validate(OPENAPI_31, document as never)).valid).toBe(true);
  });

  it("gains exactly one example domain's operations when it is added", async () => {
    const document = servicesDocument(notes) as { paths: Record<string, Record<string, { operationId: string }>> };
    const ids = Object.values(document.paths).flatMap((methods) => Object.values(methods).map((one) => one.operationId));
    expect(ids).toEqual(notes.map((one) => one.id));
    expect((await validate(OPENAPI_31, document as never)).valid).toBe(true);
  });

  it("says its major in the document's version", () => {
    expect((servicesDocument().info as { version: string }).version).toBe(`${API_MAJOR}.0.0`);
  });

  it("matches the committed openapi.json, which npm run build writes", () => {
    const committed = JSON.parse(readFileSync(resolve(import.meta.dirname, "../openapi.json"), "utf8")) as unknown;
    expect(committed).toEqual(servicesDocument());
  });

  it("matches the example tree's document, which the gates' fixtures are copied from", () => {
    const committed = JSON.parse(readFileSync(resolve(import.meta.dirname, "example/packages/services/openapi.json"), "utf8")) as unknown;
    expect(committed).toEqual(servicesDocument(notes));
  });
});

type Json = Record<string, unknown>;

/** Every operation the services document lists, in path order. */
function operationsOf(document: unknown): Json[] {
  const paths = ((document as { paths?: Record<string, Record<string, Json>> }).paths ?? {});
  return Object.values(paths).flatMap((methods) => Object.values(methods));
}

/** The words an operation's cli binding spells. */
function spelled(operation: Json): string {
  const words = (operation["x-amy-cli"] as { words?: unknown } | undefined)?.words;
  return Array.isArray(words) ? words.map(String).join(" ") : "";
}

function worded(operations: readonly Json[], words: string): Json | undefined {
  return operations.find((operation) => spelled(operation) === words);
}

/** The command words of every built-in this row moves; setup's start is the workflow's. */
const MOVED: readonly string[] = [
  "status", "look", "tick", "run", "brief show", "brief sections", "brief write", "brief check",
  "budget", "add", "update", "doctor", "skills", "plugin list", "config explain",
  "workflow new", "workflow add", "workflow check", "workflow patch", "workflow list",
  "queue prune", "queue recover", "start", "stop", "contract", "mount-check", "discover",
];

interface SetupPlugin {
  readonly plugin?: { readonly operations?: readonly Json[] };
}

async function setupStart(): Promise<Json | undefined> {
  const loaded = (await import("@amykit/workflow-setup").catch(() => undefined)) as SetupPlugin | undefined;
  const operations = loaded?.plugin?.operations;
  expect(Array.isArray(operations)).toBe(true);
  return (operations ?? []).find((operation) => spelled(operation) === "setup");
}

describe("the services this row delivers", () => {
  it("lists every built-in this row moves as an operation with its words", () => {
    const operations = operationsOf(servicesDocument());
    expect({ missing: MOVED.filter((words) => worded(operations, words) === undefined) }).toEqual({ missing: [] });
  });

  it("marks update, start and stop local-only", async () => {
    const operations = operationsOf(servicesDocument());
    for (const words of ["update", "start", "stop"]) {
      expect({ words, localOnly: worded(operations, words)?.["x-amy-local-only"] }).toEqual({ words, localOnly: true });
    }
    const start = await setupStart();
    expect(start?.localOnly).toBe(true);
  });

  it("keeps every moved input inside the accepted set", async () => {
    const specifier = "@amykit/core";
    const core = (await import(specifier).catch(() => ({}))) as {
      operationSchemaRefusals?: (owner: string, operation: unknown) => string[];
    };
    expect(typeof core.operationSchemaRefusals).toBe("function");
    const operations = [...services.operations.values()] as unknown as Json[];
    expect(operations.length).toBeGreaterThanOrEqual(MOVED.length - 1);
    for (const operation of operations) {
      expect(core.operationSchemaRefusals!("services", { id: operation.id, input: operation.input })).toEqual([]);
    }
    const start = await setupStart();
    expect(start).toBeDefined();
    expect(core.operationSchemaRefusals!("@amykit/workflow-setup", start)).toEqual([]);
  });

  it("keeps plugin settings out of setup's input", async () => {
    const start = await setupStart();
    expect(start).toBeDefined();
    const schema = (start?.input as { "~standard": { jsonSchema: { input(target: unknown): Json } } })["~standard"].jsonSchema.input({
      target: "draft-2020-12",
    });
    const fields = Object.keys((schema.properties ?? {}) as Json).sort();
    const settings = (schema.properties as Json | undefined)?.settings as Json | undefined;
    expect({ fields, record: settings?.additionalProperties, dotted: fields.filter((field) => field.includes(".")) }).toEqual({
      fields: ["channels", "harness", "plugin", "settings", "workflow"],
      record: { type: "string" },
      dotted: [],
    });
  });

  it("declares the skills question as an error", () => {
    const operations = operationsOf(servicesDocument());
    const skills = worded(operations, "skills");
    expect(skills).toBeDefined();
    const errors = Object.keys((skills?.["x-amy-errors"] ?? {}) as Json);
    expect(errors.some((code) => /harness/.test(code))).toBe(true);
  });
});

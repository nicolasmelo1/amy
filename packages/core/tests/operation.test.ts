import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type } from "arktype";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { plugin as errand } from "../../../examples/workflow-errand/src/plugin.js";
import {
  call,
  contractDocument,
  defineContract,
  defineOperation,
  fail,
  invoke,
  isCall,
  type Invocation,
  type OperationContext,
  type StreamItem,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const context: OperationContext = { port: () => undefined };
const INFO = { title: "amy", version: "1.0.0", description: "the contract" };

const greet = defineOperation({
  id: "greeting.greet",
  domain: "greeting",
  summary: "Greets somebody by name.",
  description: "Answers a greeting. Never remembers who it greeted.",
  input: z.object({ name: z.string().describe("who to greet") }),
  output: z.object({ text: z.string().describe("the greeting") }),
  errors: { "greeting.nobody": { description: "the name was empty" } },
  writes: [],
  http: { method: "post", path: "/greetings" },
  examples: [{ summary: "a name", input: { name: "Ada" }, output: { text: "hello, Ada" } }],
  async handler({ name }) {
    if (name === "") return fail("greeting.nobody", "there is nobody to greet");
    if (name === "undeclared") return fail("greeting.unknown", "a code nobody declared");
    if (name === "throws") throw new Error("the handler broke");
    if (name === "wrong") return { text: 42 } as unknown as { text: string };
    return { text: `hello, ${name}` };
  },
});

const count = defineOperation({
  id: "counting.count",
  domain: "counting",
  summary: "Counts up to a number.",
  description: "Answers with the number, doubled. Writes nothing.",
  input: type({ to: "number" }),
  output: type({ doubled: "number" }),
  writes: [],
  http: { method: "get", path: "/count" },
  examples: [{ summary: "two", input: { to: 2 }, output: { doubled: 4 } }],
  async handler({ to }) {
    return { doubled: to * 2 };
  },
});

const ticks = defineOperation({
  id: "counting.ticks",
  domain: "counting",
  summary: "Ticks, then says it is done.",
  description: "Yields one tick per step and a done event last.",
  input: z.object({ steps: z.number().describe("how many ticks") }),
  events: {
    tick: z.object({ n: z.number().describe("which tick") }),
    done: z.object({ total: z.number().describe("how many ticked") }),
  },
  writes: [],
  http: { method: "post", path: "/ticks" },
  examples: [{ summary: "two", input: { steps: 2 }, output: [{ event: "tick", data: { n: 1 } }, { event: "tick", data: { n: 2 } }, { event: "done", data: { total: 2 } }] }],
  async *handler({ steps }) {
    if (steps < 0) {
      yield { event: "tick", data: { n: "no" as unknown as number } };
      return;
    }
    for (let n = 1; n <= steps; n++) yield { event: "tick" as const, data: { n } };
    yield { event: "done" as const, data: { total: steps } };
  },
});

const contract = defineContract([greet, count, ticks]);

async function drain(outcome: Invocation): Promise<StreamItem[]> {
  if (outcome.kind !== "stream") throw new Error(`expected a stream, got ${outcome.kind}`);
  const items: StreamItem[] = [];
  for await (const item of outcome.events) items.push(item);
  return items;
}

describe("an operation declared once", () => {
  it("runs a Zod operation and an ArkType operation alike through invoke", async () => {
    expect(await invoke(contract, "greeting.greet", { name: "Ada" }, context)).toEqual({ kind: "output", output: { text: "hello, Ada" } });
    expect(await invoke(contract, "counting.count", { to: 3 }, context)).toEqual({ kind: "output", output: { doubled: 6 } });
  });

  it("puts both libraries' operations in the document, each schema in JSON Schema", () => {
    const document = contractDocument(contract, INFO) as { openapi: string; paths: Record<string, Record<string, Record<string, unknown>>> };
    expect(document.openapi).toBe("3.1.0");
    expect(document.paths["/greetings"]?.post?.operationId).toBe("greeting.greet");
    expect(document.paths["/count"]?.get?.operationId).toBe("counting.count");
    expect(document.paths["/count"]?.get?.parameters).toEqual([
      { name: "to", in: "query", required: true, description: "", schema: { type: "number" } },
    ]);
    expect(document.paths["/greetings"]?.post?.["x-amy-local-only"]).toBe(true);
    expect(document.paths["/greetings"]?.post?.["x-amy-writes"]).toEqual([]);
  });

  it("declared_error_example_is_in_the_contract", () => {
    const withExample = defineOperation({
      ...greet,
      id: "greeting.explained",
      errors: {
        "greeting.nobody": {
          description: "the name was empty",
          example: { summary: "an empty name", input: { name: "" } },
        },
      },
    });
    const document = contractDocument(defineContract([withExample]), INFO) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const answer = (document.paths["/greetings"]?.post?.responses as Record<string, Record<string, Record<string, Record<string, Record<string, unknown>>>>>)?.default
      ?.content?.["application/json"]?.schema;
    const errors = answer?.["x-amy-errors"] as Record<string, unknown>;
    expect(errors["greeting.nobody"]).toEqual({
      description: "the name was empty",
      example: { summary: "an empty name", input: { name: "" } },
    });
  });

  it("keeps @amykit/core free of any runtime dependency", () => {
    const manifest = JSON.parse(readFileSync(resolve(here, "../package.json"), "utf8")) as Record<string, unknown>;
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.peerDependencies).toBeUndefined();
  });

  it("refuses two operations with one id", () => {
    expect(() => defineContract([greet, greet])).toThrow("`greeting.greet` is declared twice");
  });

  it("refuses two operations on one path and method in the document", () => {
    const twin = defineOperation({ ...count, id: "counting.twin" });
    expect(() => contractDocument(defineContract([count, twin]), INFO)).toThrow("which another operation already took");
  });
});

describe("invoke checks both sides of the handler", () => {
  it("refuses an input its schema rejects before the handler runs, naming the operation", async () => {
    const outcome = await invoke(contract, "greeting.greet", { name: 7 }, context);
    expect(outcome.kind).toBe("refused");
    expect(outcome.kind !== "output" && outcome.kind !== "stream" && outcome.error.message).toContain("`greeting.greet` refused its input");
    expect(outcome.kind === "refused" && outcome.error.details).toEqual([{ message: expect.any(String), path: ["name"] }]);
  });

  it("refuses an output its schema rejects after the handler, naming the operation", async () => {
    const outcome = await invoke(contract, "greeting.greet", { name: "wrong" }, context);
    expect(outcome).toMatchObject({ kind: "internal", error: { code: "amy.output" } });
    expect(outcome.kind === "internal" && outcome.error.message).toContain("`greeting.greet` answered an output its schema refuses");
  });

  it("serialises an ArkType refusal, whose own issues carry cycles", async () => {
    const outcome = await invoke(contract, "counting.count", { to: "three" }, context);
    expect(outcome.kind).toBe("refused");
    expect(() => JSON.stringify(outcome)).not.toThrow();
  });

  it("answers a declared error as itself", async () => {
    expect(await invoke(contract, "greeting.greet", { name: "" }, context)).toEqual({
      kind: "error",
      error: { code: "greeting.nobody", message: "there is nobody to greet" },
    });
  });

  it("answers a code the operation never declared as internal", async () => {
    const outcome = await invoke(contract, "greeting.greet", { name: "undeclared" }, context);
    expect(outcome).toMatchObject({ kind: "internal", error: { code: "amy.internal" } });
    expect(outcome.kind === "internal" && outcome.error.message).toContain("`greeting.unknown`, which it does not declare");
  });

  it("answers a throw as internal, naming the operation", async () => {
    expect(await invoke(contract, "greeting.greet", { name: "throws" }, context)).toEqual({
      kind: "internal",
      error: { code: "amy.internal", message: "`greeting.greet` threw: the handler broke" },
    });
  });

  it("refuses an id nothing declares", async () => {
    expect(await invoke(contract, "nothing.here", {}, context)).toMatchObject({ kind: "refused", error: { code: "amy.unknown_operation" } });
  });
});

describe("a streaming operation", () => {
  it("yields its named events through invoke, in order", async () => {
    expect(await drain(await invoke(contract, "counting.ticks", { steps: 2 }, context))).toEqual([
      { kind: "event", event: "tick", data: { n: 1 } },
      { kind: "event", event: "tick", data: { n: 2 } },
      { kind: "event", event: "done", data: { total: 2 } },
    ]);
  });

  it("ends on an event its schema refuses, as internal", async () => {
    const items = await drain(await invoke(contract, "counting.ticks", { steps: -1 }, context));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "internal", error: { code: "amy.output" } });
  });

  it("ends on an event it does not declare, naming the operation", async () => {
    const stray = defineOperation({
      ...ticks,
      id: "counting.stray",
      http: { method: "post", path: "/stray" },
      handler: (async function* () {
        yield { event: "unknown", data: {} };
      }) as never,
    });
    const items = await drain(await invoke(defineContract([stray]), "counting.stray", { steps: 1 }, context));
    expect(items).toEqual([
      {
        kind: "internal",
        error: { code: "amy.output", message: "`counting.stray` yielded `unknown`, an event it does not declare" },
      },
    ]);
  });

  it("answers a handler that throws something that is not an Error as internal, with its text", async () => {
    const rude = defineOperation({
      ...greet,
      id: "greeting.rude",
      http: { method: "post", path: "/rude" },
      handler() {
        throw "bang";
      },
    });
    expect(await invoke(defineContract([rude]), "greeting.rude", { name: "Ada" }, context)).toEqual({
      kind: "internal",
      error: { code: "amy.internal", message: "`greeting.rude` threw: bang" },
    });
  });

  it("puts every event's schema in the document", () => {
    const document = contractDocument(contract, INFO) as { paths: Record<string, Record<string, { responses: Record<string, { content: Record<string, Record<string, unknown>> }> }>> };
    const stream = document.paths["/ticks"]?.post?.responses["200"]?.content["text/event-stream"];
    expect(Object.keys(stream?.["x-amy-events"] as object)).toEqual(["tick", "done"]);
    expect((stream?.["x-amy-events"] as Record<string, unknown>).tick).toMatchObject({ type: "object", properties: { n: { type: "number" } } });
  });
});

describe("invoke beside call", () => {
  it("still makes a call of the errand, with call and invoke both exported from the core", async () => {
    expect(errand.name).toBe("@amykit/workflow-errand");
    expect(isCall(call(errand))).toBe(true);
    expect((await invoke(contract, "counting.count", { to: 1 }, context)).kind).toBe("output");
  });
});

describe("what review found the contract missing", () => {
  const throwing = {
    "~standard": {
      version: 1 as const,
      vendor: "test",
      validate: () => {
        throw new Error("the validator broke");
      },
      jsonSchema: { input: () => ({ type: "object" }), output: () => ({ type: "object" }) },
    },
  };

  it("answers a validator that throws as internal, naming the operation, for a value and a stream alike", async () => {
    const value = defineOperation({ ...count, id: "broken.value", input: throwing });
    const stream = defineOperation({ ...ticks, id: "broken.stream", input: throwing, http: { method: "post", path: "/broken" } });
    const broken = defineContract([value, stream]);
    expect(await invoke(broken, "broken.value", {}, context)).toEqual({ kind: "internal", error: { code: "amy.internal", message: "`broken.value` threw: the validator broke" } });
    expect(await invoke(broken, "broken.stream", {}, context)).toEqual({ kind: "internal", error: { code: "amy.internal", message: "`broken.stream` threw: the validator broke" } });
  });

  it("declares a path field of a body-taking method as a required path parameter, and leaves it out of the body", () => {
    const lock = defineOperation({
      ...greet,
      id: "greeting.lock",
      input: z.object({ id: z.string().describe("which greeting"), reason: z.string().describe("why") }),
      http: { method: "post", path: "/greetings/{id}/lock" },
      examples: [{ summary: "one", input: { id: "g1", reason: "done" }, output: { text: "locked" } }],
      async handler() {
        return { text: "locked" };
      },
    });
    const operation = (contractDocument(defineContract([lock]), INFO) as { paths: Record<string, Record<string, Record<string, any>>> }).paths["/greetings/{id}/lock"]?.post;
    expect(operation?.parameters).toEqual([{ name: "id", in: "path", required: true, description: "which greeting", schema: { type: "string", description: "which greeting" } }]);
    const body = operation?.requestBody.content["application/json"];
    expect(Object.keys(body.schema.properties)).toEqual(["reason"]);
    expect(body.schema.required).toEqual(["reason"]);
    expect(body.example).toEqual({ reason: "done" });
  });

  it("keeps a body that is an array an array, in its schema and its example", () => {
    const tag = defineOperation({
      ...count,
      id: "tags.add",
      input: z.array(z.string().describe("a tag")).describe("the tags to add"),
      http: { method: "post", path: "/tags" },
      examples: [{ summary: "two", input: ["a", "b"], output: { doubled: 2 } }],
    } as never);
    const body = (contractDocument(defineContract([tag]), INFO) as { paths: Record<string, Record<string, Record<string, any>>> }).paths["/tags"]?.post?.requestBody.content["application/json"];
    expect(body.example).toEqual(["a", "b"]);
    expect(body.schema.type).toBe("array");
    expect(body.schema.properties).toBeUndefined();
  });

  it("keeps a recursive schema's $defs resolvable inside the document", () => {
    interface Node {
      name: string;
      children: Node[];
    }
    const node: z.ZodType<Node> = z.lazy(() => z.object({ name: z.string().describe("its name"), children: z.array(node).describe("what is under it") }));
    const tree = defineOperation({
      ...count,
      id: "tree.read",
      input: z.object({ root: node.describe("the tree") }),
      http: { method: "post", path: "/tree" },
      examples: [{ summary: "a leaf", input: { root: { name: "a", children: [] } }, output: { doubled: 0 } }],
    } as never);
    const schema = (contractDocument(defineContract([tree]), INFO) as { paths: Record<string, Record<string, Record<string, any>>> }).paths["/tree"]?.post?.requestBody.content["application/json"].schema;
    const references = JSON.stringify(schema).match(/"\$ref":"#\/\$defs\/[^"]+"/g) ?? [];
    expect(references.length).toBeGreaterThan(0);
    expect(schema.$id).toBe("urn:amy:operation:tree.read/input");
    expect(schema.$defs).toBeDefined();
  });

  it("types a stream's events as its schemas take them, and hands them on as they return them", async () => {
    const counted = defineOperation({
      ...ticks,
      id: "counting.parsed",
      http: { method: "post", path: "/parsed" },
      events: { tick: z.string().transform(Number).describe("a tick, sent as text") },
      examples: [{ summary: "one", input: { steps: 1 }, output: [{ event: "tick", data: 1 }] }],
      async *handler() {
        yield { event: "tick" as const, data: "7" };
      },
    });
    expect(await drain(await invoke(defineContract([counted]), "counting.parsed", { steps: 1 }, context))).toEqual([{ kind: "event", event: "tick", data: 7 }]);
  });

  it("keeps a recursive schema's $defs resolvable when a field becomes a query parameter", () => {
    interface Node {
      name: string;
      children: Node[];
    }
    const node: z.ZodType<Node> = z.lazy(() => z.object({ name: z.string().describe("its name"), children: z.array(node).describe("what is under it") }));
    const tree = defineOperation({
      ...count,
      id: "tree.find",
      input: z.object({ root: node.describe("the tree") }),
      http: { method: "get", path: "/tree" },
      examples: [{ summary: "a leaf", input: { root: { name: "a", children: [] } }, output: { doubled: 0 } }],
    } as never);
    const parameter = (contractDocument(defineContract([tree]), INFO) as { paths: Record<string, Record<string, Record<string, any>>> }).paths["/tree"]?.get?.parameters[0];
    expect(JSON.stringify(parameter.schema)).toContain('"#/$defs/');
    expect(parameter.schema.$id).toBe("urn:amy:operation:tree.find/input/parameters/root");
    expect(parameter.schema.$defs).toBeDefined();
  });
});

/** The core rule for an operation whose machine does not assemble (S25, S35). */
describe("an operation before the machine mounts", () => {
  it("runs an operation without a mount", async () => {
    const core = (await import("../src/index.js")) as unknown as {
      operationContext?: (
        operation: { id: string; mount?: boolean },
        ports?: Readonly<Record<string, unknown>>,
      ) => OperationContext;
    };
    expect(typeof core.operationContext).toBe("function");

    const before = defineOperation({
      id: "install.inspect",
      domain: "install",
      summary: "Reads the install before anything mounts.",
      description: "Answers what the install says at rest. Never writes.",
      input: z.object({ profile: z.string().describe("the profile to read") }),
      output: z.object({ seen: z.boolean().describe("the install was read") }),
      errors: { "install.unreadable": { description: "the install cannot be read" } },
      writes: [],
      mount: false,
      http: { method: "get", path: "/install" },
      cli: { words: ["install"] },
      examples: [{ summary: "an install at rest", input: { profile: "oncall" }, output: { seen: true } }],
      async handler(_input, context) {
        const refusal = ((): string => {
          try {
            context.port("store");
            return "";
          } catch (error) {
            return (error as Error).message;
          }
        })();
        // Refused by name: the operation and the port it asked for.
        expect(refusal).toContain("install.inspect");
        expect(refusal).toContain("store");
        return { seen: true };
      },
    });

    const after = defineOperation({
      id: "work.count",
      domain: "work",
      summary: "Counts the records of a mounted store.",
      description: "Answers what the mounted store holds. Never writes.",
      input: z.object({ profile: z.string().describe("the profile to count") }),
      output: z.object({ found: z.number().describe("how many the store holds") }),
      errors: { "work.store": { description: "the store was not mounted" } },
      writes: [],
      mount: true,
      http: { method: "get", path: "/work/count" },
      cli: { words: ["count"] },
      examples: [{ summary: "an empty store", input: { profile: "oncall" }, output: { found: 0 } }],
      async handler(_input, context) {
        const store = context.port("store") as { found: number };
        return { found: store.found };
      },
    });

    const contract = defineContract([before, after]);
    expect(await invoke(contract, "install.inspect", { profile: "oncall" }, core.operationContext!(before))).toEqual({
      kind: "output",
      output: { seen: true },
    });
    expect(await invoke(contract, "work.count", { profile: "oncall" }, core.operationContext!(after, { store: { found: 3 } }))).toEqual({
      kind: "output",
      output: { found: 3 },
    });
    // The same operation, asked without the machine it declared, is refused by name.
    const bare = ((): string => {
      try {
        const refused = core.operationContext!(after);
        refused.port("store");
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(bare).toContain("work.count");
  });
});

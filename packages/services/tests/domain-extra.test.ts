import { operationContext, type BriefRecord, type BriefStore } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { services, type ServicesRuntime } from "../src/index.js";
import { invoke as run } from "./support/invoke.js";

function memoryStore(initial: BriefRecord | null = null) {
  let record = initial;
  const store = {
    get: async () => record,
    write: async (next: { id: string; sections: { name: string; body: string }[]; explains: string[]; at: string }) => {
      record = {
        id: next.id,
        sections: next.sections,
        questions: [],
        explains: next.explains,
        createdAt: next.at,
        updatedAt: next.at,
        revision: (record?.revision ?? 0) + 1,
      };
      return record;
    },
  } as unknown as BriefStore;
  return store;
}

async function call(id: string, input: unknown, runtime: ServicesRuntime) {
  const op = services.operations.get(id)!;
  return await run(services, id, input, operationContext(op, {}, undefined, { host: runtime }));
}

const declared = [{ phase: "brief", workflow: "workflow-brief", declaration: { sections: ["Goal"], check: () => [] } }];

describe("the brief domain's optional infrastructure branches", () => {
  it("lists sections and phases, and answers a missing brief as not found", async () => {
    const runtime: ServicesRuntime = {
      brief: { mount: async () => ({ ok: true, profile: "work", briefs: declared, store: memoryStore(), offered: [] }) },
    };
    expect(await call("brief.sections", {}, runtime)).toMatchObject({
      kind: "output",
      output: {
        phases: [{ phase: "brief", workflow: "workflow-brief", sections: ["Goal"], check: true }],
        sections: [{ phase: "brief", section: "Goal" }],
      },
    });
    expect(await call("brief.show", { id: "B-1" }, runtime)).toMatchObject({
      kind: "error",
      error: { code: "brief.missing" },
    });
  });

  it("refuses when the mount declares no brief", async () => {
    const runtime: ServicesRuntime = {
      brief: { mount: async () => ({ ok: true, profile: "work", briefs: [], store: memoryStore(), offered: [] }) },
    };
    expect(await call("brief.sections", {}, runtime)).toMatchObject({
      kind: "error",
      error: { code: "brief.unavailable", message: expect.stringContaining("declares no brief") },
    });
  });

  it("reads standard input for a dash, and refuses a file when the host cannot read one", async () => {
    const store = memoryStore();
    const noRead: ServicesRuntime = {
      brief: { mount: async () => ({ ok: true, profile: "work", briefs: declared, store, offered: [] }) },
    };
    expect(await call("brief.write", { id: "B-1", section: "Goal", from: "answer.md" }, noRead)).toMatchObject({
      kind: "error",
      error: { code: "brief.write_refused", message: expect.stringContaining("cannot read a file") },
    });
    expect(await call("brief.write", { id: "B-1", section: "Goal", body: "-" }, noRead)).toMatchObject({
      kind: "error",
      error: { code: "brief.write_refused", message: expect.stringContaining("is empty") },
    });
    const withStdin: ServicesRuntime = {
      brief: {
        mount: async () => ({ ok: true, profile: "work", briefs: declared, store, offered: [] }),
        readStdin: async () => "from stdin",
      },
    };
    expect(await call("brief.write", { id: "B-1", section: "Goal", body: "-" }, withStdin)).toMatchObject({
      kind: "output",
      output: { written: true, revision: 1 },
    });
  });
});

describe("the work look's optional source branches", () => {
  const enqueued: unknown[] = [];
  const queue = {
    running: () => [],
    pending: () => [],
    promote: () => 0,
    enqueue: (request: { workId: string; reason: string }, now: Date) => {
      enqueued.push({ request, at: now.toISOString() });
      return { id: "q-1", workId: request.workId, reason: request.reason, attempt: 1, notBefore: now.toISOString(), enqueuedAt: now.toISOString() };
    },
  };

  it("uses the current time and omits the profile when the source gives none", async () => {
    enqueued.length = 0;
    const runtime: ServicesRuntime = {
      work: {
        lookSource: () => ({
          queue,
          store: { updateRecord: (_id: string, change: (record: Record<string, unknown>) => unknown) => change({ id: "A-1" }) },
        }),
      },
    };
    const result = await call("work.look", { workId: "A-1" }, runtime);
    expect(result).toEqual({ kind: "output", output: { count: 1, items: ["A-1"], message: "A-1 queued" } });
    expect(enqueued).toHaveLength(1);
  });

  it("fails clearly when the runtime offers no look source", async () => {
    const runtime: ServicesRuntime = { work: {} };
    expect(await call("work.look", { workId: "A-1" }, runtime)).toMatchObject({ kind: "internal" });
  });
});

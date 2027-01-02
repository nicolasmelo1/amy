import { operationContext, type BriefRecord, type BriefStore } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { services, type ServicesRuntime } from "../src/index.js";
import { invoke as run } from "./support/invoke.js";

function memoryStore(initial: BriefRecord | null = null) {
  let record = initial;
  let writes = 0;
  const store = {
    get: async () => record,
    write: async (next: { id: string; sections: { name: string; body: string }[]; explains: string[]; at: string }) => {
      writes += 1;
      record = {
        id: next.id,
        sections: next.sections,
        questions: [],
        explains: next.explains,
        createdAt: record?.createdAt ?? next.at,
        updatedAt: next.at,
        revision: (record?.revision ?? 0) + 1,
      };
      return record;
    },
  } as unknown as BriefStore;
  return { store, writes: () => writes };
}

const briefs = [
  {
    phase: "brief",
    workflow: "workflow-brief",
    declaration: { sections: ["Goal", "Criteria"], check: () => [] },
  },
];

function briefRuntime(options: { store?: BriefStore; stored?: BriefRecord | null; readFile?: { body: string } | { refused: string }; stdin?: string } = {}) {
  const memory = memoryStore(options.stored ?? null);
  const runtime: ServicesRuntime = {
    brief: {
      mount: async () => ({
        ok: true,
        profile: "work",
        briefs,
        store: options.store ?? memory.store,
        offered: [],
      }),
      readFile: async () => options.readFile ?? { body: "" },
      readStdin: async () => options.stdin ?? "",
    },
  };
  return { runtime, writes: memory.writes };
}

async function call(id: string, input: unknown, runtime: ServicesRuntime) {
  const op = services.operations.get(id)!;
  return await run(services, id, input, operationContext(op, {}, undefined, { host: runtime }));
}

describe("the brief's decisions run in the service, over storage the host supplies", () => {
  it("writes an answer in grooming order, keeps explains the stored brief had and trims the end", async () => {
    const stored: BriefRecord = {
      id: "B-1",
      sections: [
        { name: "Goal", body: "old goal" },
        { name: "Criteria", body: "the criteria" },
      ],
      questions: [],
      explains: ["W-1"],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      revision: 2,
    };
    const { runtime, writes } = briefRuntime({ stored });
    const result = await call("brief.write", { id: "B-1", section: "Goal", body: "  a new goal  \n" }, runtime);
    expect(result).toEqual({
      kind: "output",
      output: { id: "B-1", section: "Goal", written: true, revision: 3 },
    });
    expect(writes()).toBe(1);
    const after = await call("brief.show", { id: "B-1" }, runtime);
    expect(after).toMatchObject({
      kind: "output",
      output: {
        id: "B-1",
        found: true,
        sections: ["Goal", "Criteria"],
        explains: ["W-1"],
        revision: 3,
      },
    });
    expect((after as { output: { text: string } }).output.text).toContain("a new goal");
  });

  it("does not write when nothing changed, and does when explains changed", async () => {
    const stored: BriefRecord = {
      id: "B-1",
      sections: [{ name: "Goal", body: "same" }],
      questions: [],
      explains: ["W-1"],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      revision: 4,
    };
    const { runtime, writes } = briefRuntime({ stored });
    expect(await call("brief.write", { id: "B-1", section: "Goal", body: "same" }, runtime)).toEqual({
      kind: "output",
      output: { id: "B-1", section: "Goal", written: false, revision: 4 },
    });
    expect(writes()).toBe(0);
    expect(await call("brief.write", { id: "B-1", section: "Goal", body: "same", explains: "W-2, W-3" }, runtime)).toEqual({
      kind: "output",
      output: { id: "B-1", section: "Goal", written: true, revision: 5 },
    });
    expect(writes()).toBe(1);
  });

  it("refuses an undeclared section, a blank answer, and a body given beside --from", async () => {
    for (const [input, expected] of [
      [{ id: "B-1", section: "Nope", body: "x" }, "not a section"],
      [{ id: "B-1", section: "Goal", body: "   " }, "is empty"],
      [{ id: "B-1", section: "Goal", body: "x", from: "file.md" }, "were both given"],
    ] as const) {
      const { runtime } = briefRuntime();
      const result = await call("brief.write", input, runtime);
      expect(result).toMatchObject({ kind: "error", error: { code: "brief.write_refused", message: expect.stringContaining(expected) } });
    }
    const fromMissing = briefRuntime({ readFile: { refused: "could not read `gone.md`: no such file" } });
    expect(await call("brief.write", { id: "B-1", section: "Goal", from: "gone.md" }, fromMissing.runtime)).toMatchObject({
      kind: "error",
      error: { code: "brief.write_refused", message: expect.stringContaining("could not read `gone.md`") },
    });
  });

  it("reads the answer from the file or standard input the host supplies", async () => {
    const fromFile = briefRuntime({ readFile: { body: "from the file" } });
    expect(await call("brief.write", { id: "B-1", section: "Goal", from: "answer.md" }, fromFile.runtime)).toMatchObject({
      kind: "output",
      output: { written: true },
    });
    const stdin = briefRuntime({ stdin: "piped answer" });
    expect(await call("brief.write", { id: "B-1", section: "Goal" }, stdin.runtime)).toMatchObject({
      kind: "output",
      output: { written: true },
    });
  });

  it("judges a brief through the phases' declared checks and reports the next section", async () => {
    const { runtime } = briefRuntime();
    const missing = await call("brief.check", { id: "B-1" }, runtime);
    expect(missing).toMatchObject({
      kind: "output",
      output: {
        id: "B-1",
        ok: false,
        missing: ["Goal", "Criteria"],
        revision: 0,
        next: { phase: "brief", section: "Goal" },
      },
    });
    expect((missing as { output: { problems: string[] } }).output.problems.join(" ")).toContain("`brief/`");
  });
});

import { DeclaredFailure, operationContext, type StopSwitch } from "@amykit/core";
import { describe, expect, it } from "vitest";
import type { BriefMount } from "../src/runtime.js";
import { services, type ServicesRuntime } from "../src/index.js";
import { invoke as run } from "./support/invoke.js";

function stopSwitch(): StopSwitch {
  return {
    isRequested: () => false,
    reason: () => null,
    request: () => {},
    clear: () => {},
    watch: () => () => {},
  };
}

const workflows: ServicesRuntime["workflows"] = {
  create: async ({ name }) => ({ created: true, name, directory: `/tmp/${name}` }),
  add: async ({ spec }) => ({ added: true, spec }),
  check: async ({ name, mode }) => ({
    name,
    mode,
    ok: true,
    problems: [],
    summary: `${name} ok`,
  }),
  patch: async ({ name }) => ({ patched: true, name, summary: "patched" }),
  list: async () => ({ workflows: [] }),
};

function runtimeWith(partial: ServicesRuntime): ServicesRuntime {
  return { workflows, ...partial };
}

describe("every declared failure is reachable through invoke", () => {
  it("brief.unavailable when the brief port cannot be read", async () => {
    const runtime = runtimeWith({
      brief: {
        mount: async () => ({ ok: false as const, why: "nothing mounted the `brief` port" }),
        readFile: async () => ({ body: "" }),
        readStdin: async () => "",
      },
    });
    for (const id of ["brief.sections", "brief.check"]) {
      const op = services.operations.get(id)!;
      const context = operationContext(op, {}, undefined, { host: runtime });
      const result = await run(services, id, id === "brief.check" ? { id: "B-1" } : {}, context);
      expect(result).toMatchObject({ kind: "error", error: { code: "brief.unavailable" } });
    }

    const writeOp = services.operations.get("brief.write")!;
    const write = await run(
      services,
      "brief.write",
      { id: "B-1", section: "Goal" },
      operationContext(writeOp, {}, undefined, { host: runtime }),
    );
    expect(write).toMatchObject({ kind: "error", error: { code: "brief.unavailable" } });

    const showOp = services.operations.get("brief.show")!;
    const show = await run(services, "brief.show", { id: "B-1" }, operationContext(showOp, {}, undefined, { host: runtime }));
    expect(show).toMatchObject({ kind: "error", error: { code: "brief.missing" } });
  });

  it("brief.write_refused when the answer is blank, with the mount available", async () => {
    const runtime = runtimeWith({
      brief: {
        mount: async () => ({
          ok: true as const,
          profile: "work",
          briefs: [{ phase: "brief", workflow: "workflow-brief", declaration: { sections: ["Goal"], check: () => [] } }],
          store: {
            get: async () => null,
            write: async (record: { id: string; sections: { name: string; body: string }[]; explains: string[]; at: string }) => ({
              ...record,
              questions: [],
              createdAt: record.at,
              updatedAt: record.at,
              revision: 1,
            }),
          },
          offered: [],
        } as unknown as BriefMount),
        readFile: async () => ({ body: "" }),
        readStdin: async () => "   ",
      },
    });
    const writeOp = services.operations.get("brief.write")!;
    const write = await run(
      services,
      "brief.write",
      { id: "B-1", section: "Goal" },
      operationContext(writeOp, {}, undefined, { host: runtime }),
    );
    expect(write).toMatchObject({ kind: "error", error: { code: "brief.write_refused" } });
  });

  it("brief.missing when the brief port itself is absent", async () => {
    const runtime = runtimeWith({
      brief: {
        mount: async () => ({ ok: false as const, why: "nothing mounted the `brief` port" }),
        readFile: async () => ({ body: "" }),
        readStdin: async () => "",
      },
    });
    const showOp = services.operations.get("brief.show")!;
    const show = await run(services, "brief.show", { id: "B-1" }, operationContext(showOp, {}, undefined, { host: runtime }));
    expect(show).toMatchObject({ kind: "error", error: { code: "brief.missing" } });
    const writeOp = services.operations.get("brief.write")!;
    const write = await run(services, "brief.write", { id: "B-1", section: "Goal" }, operationContext(writeOp, {}, undefined, { host: runtime }));
    expect(write).toMatchObject({ kind: "error", error: { code: "brief.unavailable" } });
  });

  it("install.update_busy and install.update_incomplete carry their exits", async () => {
    for (const [code, exit] of [
      [2, 2],
      [3, 3],
    ] as const) {
      const op = services.operations.get("install.update")!;
      const runtime = runtimeWith({
        install: {
          doctor: async () => ({ ok: true, findings: [] }),
          update: async () => ({ ok: false, updated: false, message: `update exited with ${code}`, code }),
        },
      });
      const result = await run(services, "install.update", { check: false, repair: false }, operationContext(op, {}, undefined, { host: runtime }));
      expect(result).toMatchObject({
        kind: "error",
        error: { code: code === 2 ? "install.update_busy" : "install.update_incomplete" },
      });
      expect(op.errors?.[code === 2 ? "install.update_busy" : "install.update_incomplete"]?.exit).toBe(exit);
    }
  });

  it("machine.start_refused and machine.stop_refused when the runtime refuses", async () => {
    const runtime = runtimeWith({
      machine: {
        startDaemon: async () => {
          throw new DeclaredFailure("machine.start_refused", "installation is incomplete; run amy update --repair");
        },
        stopDaemon: async () => {
          throw new DeclaredFailure("machine.stop_refused", "cannot stop");
        },
        checkMount: async () => ({ ok: true, problems: [] }),
      },
    });
    const startOp = services.operations.get("machine.start")!;
    const started = await run(
      services,
      "machine.start",
      { every: "60", detached: false },
      operationContext(startOp, {}, stopSwitch(), { host: runtime }),
    );
    expect(started).toMatchObject({ kind: "error", error: { code: "machine.start_refused" } });
    const stopOp = services.operations.get("machine.stop")!;
    const stopped = await run(services, "machine.stop", { all: false }, operationContext(stopOp, {}, stopSwitch(), { host: runtime }));
    expect(stopped).toMatchObject({ kind: "error", error: { code: "machine.stop_refused" } });
  });

  it("workflows.new_refused, workflows.add_refused and workflows.patch_refused when the runtime refuses", async () => {
    const runtime: ServicesRuntime = {
      workflows: {
        create: async () => {
          throw new DeclaredFailure("workflows.new_refused", "there is already a workflow called `oncall`");
        },
        add: async () => {
          throw new DeclaredFailure("workflows.add_refused", "there is no workflow of your own called `mine`");
        },
        check: async ({ name, mode }) => ({
          name,
          mode,
          ok: true,
          problems: [],
          summary: `${name} ok`,
        }),
        patch: async () => {
          throw new DeclaredFailure("workflows.patch_refused", "patch refused: stale_revision the revision moved");
        },
        list: async () => ({ workflows: [] }),
      },
    };
    const newOp = services.operations.get("workflows.new")!;
    expect(await run(services, "workflows.new", { name: "oncall" }, operationContext(newOp, {}, undefined, { host: runtime })))
      .toMatchObject({ kind: "error", error: { code: "workflows.new_refused" } });
    const addOp = services.operations.get("workflows.add")!;
    expect(await run(services, "workflows.add", { spec: "@amykit/workflow-errand", into: "mine" }, operationContext(addOp, {}, undefined, { host: runtime })))
      .toMatchObject({ kind: "error", error: { code: "workflows.add_refused" } });
    const patchOp = services.operations.get("workflows.patch")!;
    expect(
      await run(
        services,
        "workflows.patch",
        { name: "composed", file: "request.json", apply: false },
        operationContext(patchOp, {}, undefined, { host: runtime }),
      ),
    ).toMatchObject({ kind: "error", error: { code: "workflows.patch_refused" } });
  });

  it("skills.install_failed when the install throws a declared failure", async () => {
    const runtime = runtimeWith({
      skills: {
        detectHarnesses: async () => ["claude"],
        install: async () => {
          throw new DeclaredFailure("skills.install_failed", "could not write /skills");
        },
      },
    });
    const op = services.operations.get("skills.install")!;
    const result = await run(services, "skills.install", { all: true }, operationContext(op, {}, undefined, { host: runtime }));
    expect(result).toMatchObject({ kind: "error", error: { code: "skills.install_failed" } });
  });
});

import { defineContract, defineOperation, invoke, operationContext, operationFingerprint, type Operation } from "@amykit/core";
import * as amy from "@amykit/services";
import { services, type ServicesRuntime } from "@amykit/services";
import { describe, expect, it } from "vitest";
import { z } from "zod";

function make(id: string, path: string, options: { mount?: boolean; localOnly?: boolean } = {}): Operation {
  return defineOperation({
    id,
    domain: "scope",
    summary: `Does ${id}`,
    description: `Answers ${id}. Changes nothing.`,
    input: z.object({}),
    output: z.object({ ok: z.boolean().describe("whether it answered") }),
    writes: [],
    http: { method: "post", path },
    mount: options.mount ?? true,
    ...(options.localOnly === undefined ? {} : { localOnly: options.localOnly }),
    cli: { words: [id.replaceAll(".", "-")] },
    examples: [{ summary: "one", input: {}, output: { ok: true } }],
    async handler() {
      return { ok: true };
    },
  });
}

const mountedOp = make("scope.mounted", "/scope/mounted");
const otherProfileOp = make("scope.other-profile", "/scope/other");
const preMountOp = make("scope.premount", "/scope/premount", { mount: false });
const localOnlyOffOp = make("scope.public", "/scope/public", { localOnly: false });

function contribution(owner: string, profiles: readonly string[], operations: readonly Operation[]): unknown {
  return {
    owner,
    spec: owner,
    plugin: { name: owner, configSchema: {}, operations, register() {} },
    profiles: profiles.map((name) => ({ name, workflow: name, plugins: [], takesNotes: false, takesTasks: false, settings: {} })),
    operations,
    checks: [],
    files: [],
    setup: [],
  };
}

function operationsById(document: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const paths = (document.paths ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
  const found: Record<string, Record<string, unknown>> = {};
  for (const methods of Object.values(paths)) {
    for (const described of Object.values(methods)) {
      const id = described.operationId;
      if (typeof id === "string") found[id] = described;
    }
  }
  return found;
}

type Install = (contributions: unknown, scope?: { profile?: string }) => Record<string, unknown>;

async function readContract(contributions: unknown, profile: string | undefined): Promise<Record<string, Record<string, unknown>>> {
  const op = services.operations.get("contract.read");
  expect(op).toBeDefined();
  if (!op) return {};
  const runtime = {
    contract: {
      install: async () => ({ contributions, ...(profile === undefined ? {} : { profile }) }),
    },
  } as unknown as ServicesRuntime;
  const result = await invoke(defineContract([op]), "contract.read", { check: false }, operationContext(op, {}, undefined, { host: runtime }));
  expect(result.kind).toBe("output");
  if (result.kind !== "output") return {};
  const output = result.output as { documentJson?: string };
  expect(typeof output.documentJson).toBe("string");
  return operationsById(JSON.parse(output.documentJson ?? "{}") as Record<string, unknown>);
}

describe("the scoped contract's usability policy", () => {
  it("scoped_usability: the real contract operation keeps built-ins and pre-mount operations usable in a profile scope, marks another profile's operation unusable, and preserves fingerprints and local-only marks", async () => {
    const contributions = [
      contribution("@scope/mounted", ["tickets"], [mountedOp, localOnlyOffOp]),
      contribution("@scope/other", ["resumes"], [otherProfileOp, preMountOp]),
    ];
    const shared = (amy as unknown as { installContract?: Install }).installContract;
    expect(typeof shared).toBe("function");
    if (typeof shared !== "function") return;

    const whole = operationsById(shared(contributions));
    const scoped = operationsById(shared(contributions, { profile: "tickets" }));

    // The real operation, headlessly over injected infrastructure, is the same projection the CLI runtime consumes.
    expect(await readContract(contributions, undefined)).toEqual(whole);
    expect(await readContract(contributions, "tickets")).toEqual(scoped);

    // amy's own services ship with every profile: the built-in contract is usable, fingerprint and all.
    for (const id of ["work.run", "status.read", "install.doctor", "install.update"]) {
      expect({ id, described: whole[id] !== undefined, usable: scoped[id]?.["x-amy-usable"] }).toEqual({
        id,
        described: true,
        usable: true,
      });
    }
    const builtinFingerprint = scoped["work.run"]?.["x-amy-fingerprint"];
    expect(typeof builtinFingerprint).toBe("string");

    // Plugins mounted by this profile are usable; another profile's mounted operations are described but unusable.
    expect(scoped["scope.mounted"]?.["x-amy-usable"]).toBe(true);
    expect(scoped["scope.public"]?.["x-amy-usable"]).toBe(true);
    expect(scoped["scope.other-profile"]?.["x-amy-usable"]).toBe(false);

    // A pre-mount operation reads the install before anything mounts, so no profile scope hides it.
    expect(scoped["scope.premount"]?.["x-amy-usable"]).toBe(true);

    // Fingerprints and local-only exposure stay exactly what the operations declare.
    expect(scoped["scope.mounted"]?.["x-amy-fingerprint"]).toBe(operationFingerprint(mountedOp));
    expect(scoped["scope.other-profile"]?.["x-amy-fingerprint"]).toBe(operationFingerprint(otherProfileOp));
    expect(scoped["scope.premount"]?.["x-amy-fingerprint"]).toBe(operationFingerprint(preMountOp));
    expect(scoped["scope.mounted"]?.["x-amy-local-only"]).toBe(true);
    expect(scoped["scope.public"]?.["x-amy-local-only"]).toBe(false);
    expect(scoped["work.run"]?.["x-amy-local-only"]).toBe(whole["work.run"]?.["x-amy-local-only"]);

    // The scoped projection describes the same operations as the whole install, no second registry.
    expect(Object.keys(scoped).sort()).toEqual(Object.keys(whole).sort());
  });
});

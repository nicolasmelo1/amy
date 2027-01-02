import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "pele";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineOperation, operationFingerprint, takeLock, type Operation, type Plugin } from "@amykit/core";
import { loadConfig } from "../src/config.js";
import { installContract } from "@amykit/services";
import type { Contribution } from "../src/plugin-commands.js";
import * as workflow from "../src/workflow.js";

// Every proof here runs the command line as a customer would, and a loaded runner
// is slower than the default five seconds those spawns need.
vi.setConfig({ testTimeout: 30_000 });

/** The workflow this file drives, drawn with one managed step and one handwritten decision. */
const DRAWN = `stateDiagram-v2
    [*] --> TRIAGE
    TRIAGE --> DRAFTED: STRONG
    TRIAGE --> REVISED: WEAK
    TRIAGE --> STOPPED: ats.unavailable
    DRAFTED --> REVIEWED
    REVISED --> TRIAGE: OK
    REVIEWED --> STOPPED: declined
    REVIEWED --> DONE: approved
    DONE --> [*]
    STOPPED --> [*]
    class TRIAGE step
    class REVISED step
`;

/** The operation the managed step binds: deterministic, so no model runs in a test. */
const classify = defineOperation({
  id: "ats.classify",
  domain: "ats",
  summary: "Classifies a synthetic resume against a vacancy threshold",
  description: "Answers the band a score falls in. Changes nothing.",
  input: z.object({ score: z.number().describe("the resume score"), threshold: z.number().describe("the vacancy's bar") }),
  output: z.object({ band: z.string().describe("STRONG or WEAK") }),
  errors: { "ats.unavailable": { description: "there is no vacancy to classify against" } },
  writes: [],
  http: { method: "post", path: "/ats/classify" },
  examples: [
    { summary: "above the bar", input: { score: 91, threshold: 80 }, output: { band: "STRONG" } },
    { summary: "below the bar", input: { score: 55, threshold: 80 }, output: { band: "WEAK" } },
  ],
  async handler({ score, threshold }) {
    return { band: score >= threshold ? "STRONG" : "WEAK" };
  },
});

/** A second, unrelated operation, so one profile can mount what another does not. */
const rewrite = defineOperation({
  id: "ats.rewrite",
  domain: "ats",
  summary: "Rewrites a resume for one vacancy",
  description: "Answers the rewritten resume. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume") }),
  output: z.object({ resume: z.string().describe("the rewritten resume") }),
  writes: [],
  http: { method: "post", path: "/ats/rewrite" },
  examples: [{ summary: "one rewrite", input: { resume: "a resume" }, output: { resume: "a better resume" } }],
  async handler({ resume }) {
    return { resume: `${resume} (rewritten)` };
  },
});

const CLASSIFIER = {
  rules: [{ when: [{ pointer: "/band", equals: "STRONG" }], outcome: "STRONG" }],
  otherwise: "WEAK",
} as const;

/** The binding the generator writes, as data: what a patch request carries. */
function triageBinding(): Record<string, unknown> {
  return {
    operation: "ats.classify",
    contract: operationFingerprint(classify),
    input: { score: { from: "record", pointer: "/score" }, threshold: { value: 80 } },
    outcomes: ["STRONG", "WEAK", "ats.unavailable"],
    classify: CLASSIFIER,
  };
}

/** The second managed step: one call, one outcome, its edge drawn. */
function revisedBinding(): Record<string, unknown> {
  return {
    operation: "ats.rewrite",
    contract: operationFingerprint(rewrite),
    input: { resume: { from: "record", pointer: "/resume" } },
    outcomes: ["OK"],
  };
}

/** A plugin this profile mounts alongside the workflow: it offers one operation the workflow does not bring. */
const elsewhere = defineOperation({
  id: "elsewhere.rewrite",
  domain: "elsewhere",
  summary: "Rewrites a resume in another package",
  description: "Answers the rewritten resume. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume") }),
  output: z.object({ resume: z.string().describe("the rewritten resume") }),
  writes: [],
  http: { method: "post", path: "/elsewhere/rewrite" },
  examples: [{ summary: "one rewrite", input: { resume: "a resume" }, output: { resume: "a better one" } }],
  async handler({ resume }) {
    return { resume: `${resume} (elsewhere)` };
  },
});

/** That plugin, as the package a profile mounts holds it. */
const ELSEWHERE_ENTRY = `import { defineOperation } from "@amykit/core";
import { z } from "zod";

const elsewhere = defineOperation({
  id: "elsewhere.rewrite",
  domain: "elsewhere",
  summary: "Rewrites a resume in another package",
  description: "Answers the rewritten resume. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume") }),
  output: z.object({ resume: z.string().describe("the rewritten resume") }),
  writes: [],
  http: { method: "post", path: "/elsewhere/rewrite" },
  examples: [{ summary: "one rewrite", input: { resume: "a resume" }, output: { resume: "a better one" } }],
  async handler({ resume }) {
    return { resume: \`\${resume} (elsewhere)\` };
  },
});

export const plugin = { name: "elsewhere", configSchema: {}, operations: [elsewhere], register() {} };
`;

/** The binding of that operation, as a patch request carries it. */
function elsewhereBinding(): Record<string, unknown> {
  return {
    operation: "elsewhere.rewrite",
    contract: operationFingerprint(elsewhere),
    input: { resume: { from: "record", pointer: "/resume" } },
    outcomes: ["OK"],
  };
}

/** The workflow's own declaration, written beside its diagram: one defineWorkflow, no JSON import. */
function workflowEntry(): string {
  return `import { defineOperation, defineWorkflow, fail, operationStep } from "@amykit/core";
import { z } from "zod";

const classify = defineOperation({
  id: "ats.classify",
  domain: "ats",
  summary: "Classifies a synthetic resume against a vacancy threshold",
  description: "Answers the band a score falls in. Changes nothing.",
  input: z.object({ score: z.number().describe("the resume score"), threshold: z.number().describe("the vacancy's bar") }),
  output: z.object({ band: z.string().describe("STRONG or WEAK") }),
  errors: { "ats.unavailable": { description: "there is no vacancy to classify against" } },
  writes: [],
  http: { method: "post", path: "/ats/classify" },
  examples: [
    { summary: "above the bar", input: { score: 91, threshold: 80 }, output: { band: "STRONG" } },
    { summary: "below the bar", input: { score: 55, threshold: 80 }, output: { band: "WEAK" } },
  ],
  async handler({ score, threshold }) {
    if (threshold <= 0) return fail("ats.unavailable", "there is no vacancy to classify against");
    return { band: score >= threshold ? "STRONG" : "WEAK" };
  },
});

const rewrite = defineOperation({
  id: "ats.rewrite",
  domain: "ats",
  summary: "Rewrites a resume for one vacancy",
  description: "Answers the rewritten resume. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume") }),
  output: z.object({ resume: z.string().describe("the rewritten resume") }),
  writes: [],
  http: { method: "post", path: "/ats/rewrite" },
  examples: [{ summary: "one rewrite", input: { resume: "a resume" }, output: { resume: "a better resume" } }],
  async handler({ resume }) {
    return { resume: \`\${resume} (rewritten)\` };
  },
});

export const plugin = defineWorkflow({
  name: "composed",
  configSchema: {},
  policy: {},
  needs: {},
  operations: [classify, rewrite],
  steps: {
    TRIAGE: operationStep(${JSON.stringify(triageBinding(), null, 6).replaceAll("\n", "\n    ")}),
    REVISED: operationStep(${JSON.stringify(revisedBinding(), null, 6).replaceAll("\n", "\n    ")}),
  },
  // The handwritten half: where the person's approval goes, and where a rewritten resume loops back.
  decide: {
    DRAFTED: () => ({ kind: "advance", to: "REVIEWED", why: "the resume went for review", effects: [] }),
    REVIEWED: () => ({ kind: "advance", to: "DONE", why: "the person approved it", effects: [] }),
  },
  record: (workId: string) => ({ score: 91, resume: workId }),
  observe: async () => ({}),
  actions: {},
});
`;
}

/** A home inside the repository, so the fixture's declaration resolves the workspace packages it imports. */
function composeHome(): string {
  const cache = fileURLToPath(new URL("../../../node_modules/.cache/", import.meta.url));
  fs.mkdirSync(cache, { recursive: true });
  return fs.mkdtempSync(path.join(cache, "amy-composition-"));
}

/** One amy command, run the way a person runs it. */
function amy(home: string, args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const command = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/index.ts", import.meta.url)), ...args], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
    encoding: "utf-8",
    timeout: 120_000,
  });
  return { status: command.status ?? 1, stdout: command.stdout ?? "", stderr: command.stderr ?? "" };
}

/** One process writing a composition, with the point where it has loaded its target and is about to take the lock. */
interface StartedWriter {
  readonly mounted: Promise<void>;
  readonly done: Promise<{ status: number | null; stdout: string; stderr: string }>;
}

function startWriter(script: string, home: string, requestFile: string): StartedWriter {
  const child = spawn(process.execPath, ["--import", "tsx", script, home, requestFile], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
  });
  let stdout = "";
  let stderr = "";
  let sawMounted = false;
  let mount!: () => void;
  let unmount!: (error: Error) => void;
  const mounted = new Promise<void>((resolve, reject) => {
    mount = resolve;
    unmount = reject;
  });
  child.stdout.setEncoding("utf-8");
  child.stderr.setEncoding("utf-8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
    if (!sawMounted && stdout.includes("mounted\n")) {
      sawMounted = true;
      mount();
    }
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    child.on("close", (status) => {
      if (!sawMounted) unmount(new Error(`writer exited before mounting (status ${status}): ${stderr || stdout}`));
      resolve({ status, stdout, stderr });
    });
  });
  return { mounted, done };
}

/**
 * Lets every writer that can reach the publish step arrive there before any of
 * them writes. With the lock held the second writer is blocked at the lock
 * file; with the lock ignored nothing blocks it, so both arrive and write the
 * same revision whatever the boot spread.
 */
async function contendWriters(home: string, requestFiles: readonly string[], lockFile: string): Promise<void> {
  const ready = requestFiles.map((file) => path.join(home, `ready-${path.basename(file, ".json")}`));
  const deadline = Date.now() + 30_000;
  for (;;) {
    const arrived = ready.filter((file) => fs.existsSync(file)).length;
    if (arrived === ready.length || (arrived > 0 && fs.existsSync(lockFile))) break;
    if (Date.now() >= deadline) throw new Error("no writer reached the publish step");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  fs.writeFileSync(path.join(home, "go"), "");
}

/** What one writer process reported after its patch attempt. */
interface WriterReport {
  readonly problems: readonly string[];
  readonly revision: string | null;
}

function reportOf(writer: { stdout: string }): WriterReport {
  const line = writer.stdout.split("\n").reverse().find((one) => one.trim().startsWith("{"));
  if (!line) throw new Error(`writer printed no report: ${writer.stdout}`);
  return JSON.parse(line) as WriterReport;
}

/** What `amy workflow export --json` prints, as this test reads it. */
interface Projection {
  about: { name: string; revision: string; sources: { diagram: string; bindings: string | null; entry: string }; operations: readonly string[] };
  initial: string;
  terminal: readonly string[];
  states: readonly { name: string; classes: readonly string[]; binding?: Record<string, unknown>; opaque: boolean }[];
  transitions: readonly { from: string; to: string; label?: string }[];
  calls: readonly { state: string; workflow: string }[];
  bindings: Record<string, Record<string, unknown>>;
  opaque: readonly string[];
}

/** A command's printed JSON, with the reason it printed none when it did not. */
function jsonOf(command: { stdout: string; stderr: string; status: number }): Record<string, unknown> {
  try {
    return JSON.parse(command.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`no JSON on stdout (status ${command.status}): ${command.stderr || command.stdout}`);
  }
}

/**
 * A failed check's declared error envelope, read off stderr; its details carry
 * the structured composition report the command answered with.
 */
function envelopeOf(command: { stdout: string; stderr: string; status: number }): Record<string, unknown> {
  try {
    return JSON.parse(command.stderr) as Record<string, unknown>;
  } catch {
    throw new Error(`no error envelope on stderr (status ${command.status}): ${command.stderr || command.stdout}`);
  }
}

/** One contribution as the plugin loader builds it: a package, its operations, and who mounts it. */
function contribution(owner: string, profiles: readonly string[], operations: readonly Operation[]): Contribution {
  const plugin: Plugin = { name: owner, configSchema: {}, operations, register() {} };
  return {
    owner,
    spec: owner,
    plugin,
    profiles: profiles.map((name) => ({ name, workflow: name, plugins: [], takesNotes: false, takesTasks: false, settings: {} })),
    operations,
    checks: [],
    files: [],
    setup: [],
  } as unknown as Contribution;
}

/** Every operation one contract document holds, by its id, with what the projection added to it. */
function methodsOf(document: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const paths = (document.paths ?? {}) as Record<string, Record<string, unknown>>;
  return Object.fromEntries(
    Object.values(paths).flatMap((methods) =>
      Object.values(methods).map((method) => {
        const described = method as Record<string, unknown>;
        return [String(described.operationId), described];
      }),
    ),
  );
}

describe("amy workflow composition", () => {
  let home: string;
  let directory: string;

  beforeEach(() => {
    home = composeHome();
    const file = path.join(home, "composed.mmd");
    fs.writeFileSync(file, DRAWN);
    directory = workflow.writeWorkflow(home, "composed", loadConfig(home), file);
    fs.writeFileSync(path.join(directory, "index.ts"), workflowEntry());
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const projectionOf = (): Projection => jsonOf(amy(home, ["workflow", "export", "composed", "--json"])) as unknown as Projection;

  /** The files this workflow is, so a command that writes any of them is seen. */
  const filesOf = (): Record<string, string> =>
    Object.fromEntries(
      ["workflow.mmd", "bindings.generated.ts", "index.ts"].flatMap((name) => {
        const full = path.join(directory, name);
        return fs.existsSync(full) ? [[name, fs.readFileSync(full, "utf-8")] as const] : [];
      }),
    );

  /** A patch request written where `--file` reads it, as the projection's revision names it. */
  function requestAs(edit: { diagram?: string; bindings?: Record<string, Record<string, unknown>>; revision?: string }): string {
    const projection = projectionOf();
    const file = path.join(home, "patch.json");
    fs.writeFileSync(file, JSON.stringify({
      revision: edit.revision ?? projection.about.revision,
      diagram: edit.diagram ?? fs.readFileSync(path.join(directory, "workflow.mmd"), "utf-8"),
      bindings: edit.bindings ?? { TRIAGE: triageBinding(), REVISED: revisedBinding() },
    }));
    return file;
  }

  it("contract_projection_and_fingerprint", () => {
    const install = installContract as unknown as (
      all: readonly Contribution[],
      options?: { readonly profile?: string },
    ) => Record<string, unknown>;
    const all = [contribution("@acme/tickets", ["tickets"], [classify]), contribution("@acme/resumes", ["resumes"], [rewrite])];

    const whole = methodsOf(install(all));
    expect(whole["ats.classify"]?.["x-amy-fingerprint"]).toBe(operationFingerprint(classify));
    expect(whole["ats.rewrite"]?.["x-amy-fingerprint"]).toBe(operationFingerprint(rewrite));
    expect(whole["ats.classify"]?.["x-amy-usable"]).toBe(true);

    // One profile's contract: the operation another profile mounts is still read, and marked unusable there.
    const scoped = methodsOf(install(all, { profile: "tickets" }));
    expect(scoped["ats.classify"]?.["x-amy-usable"]).toBe(true);
    expect(scoped["ats.rewrite"]?.["x-amy-usable"]).toBe(false);
    expect(scoped["ats.rewrite"]?.["x-amy-fingerprint"]).toBe(operationFingerprint(rewrite));
    // The document is a projection over the contract it was handed: same operations, no second registry.
    // amy's own services are part of that contract, beside the plugins' operations.
    expect(Object.keys(scoped).sort()).toEqual(Object.keys(whole).sort());
    expect(Object.keys(scoped).sort()).toEqual(expect.arrayContaining(["ats.classify", "ats.rewrite"]));
  });

  it("export_json_composition_projection", () => {
    const before = filesOf();
    const projection = projectionOf();

    expect(projection.about.name).toBe("composed");
    expect(projection.about.revision).toMatch(/^rev1:[0-9a-f]{16}$/);
    expect(projection.about.sources.diagram.endsWith("workflow.mmd")).toBe(true);
    expect(fs.existsSync(projection.about.sources.diagram)).toBe(true);
    expect([...projection.about.operations].sort()).toEqual(["ats.classify", "ats.rewrite"]);

    const triage = projection.states.find((state) => state.name === "TRIAGE");
    expect(triage?.binding).toMatchObject({ operation: "ats.classify", contract: operationFingerprint(classify) });
    expect(triage?.opaque).toBe(false);
    // A state whose decision is handwritten is named, and read as opaque rather than guessed at.
    expect(projection.opaque).toEqual(["DRAFTED", "REVIEWED"]);
    expect(projection.states.find((state) => state.name === "REVIEWED")).toMatchObject({ opaque: true, classes: [] });
    expect(projection.bindings.REVISED).toMatchObject({ operation: "ats.rewrite", outcomes: ["OK"] });
    expect(projection.transitions).toContainEqual({ from: "REVISED", to: "TRIAGE", label: "OK" });
    // Read-only: nothing was written, and no second graph was persisted.
    expect(filesOf()).toEqual(before);

    // The same tree, read twice, is the same revision.
    expect(projectionOf().about.revision).toBe(projection.about.revision);
  });

  it("patch_dry_run_cas_and_atomic_apply", () => {
    const before = filesOf();
    const initial = projectionOf();
    const retry = filesOf()["workflow.mmd"]!.replace("REVISED --> TRIAGE: OK", "REVISED --> DRAFTED: OK");

    // A request is a diff by default: nothing is written.
    const dry = amy(home, ["workflow", "patch", "composed", "--file", requestAs({ diagram: retry })]);
    expect(dry.stderr).toBe("");
    expect(dry.stdout).toContain("--- a/workflow.mmd");
    expect(dry.stdout).toContain("+++ b/workflow.mmd");
    expect(dry.stdout).toContain("-    REVISED --> TRIAGE: OK");
    expect(dry.stdout).toContain("+    REVISED --> DRAFTED: OK");
    // Creating bindings.generated.ts shows the whole generated file, not only its first line.
    const bindingsPreview = dry.stdout.slice(dry.stdout.indexOf("--- a/bindings.generated.ts"));
    const previewedBindings = bindingsPreview.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
    expect(bindingsPreview).toContain("@@ -0,0 +1,");
    expect(filesOf()).toEqual(before);

    // Without --revision, an apply is refused: a write is revision-bound.
    const unrevisioned = amy(home, ["workflow", "patch", "composed", "--file", requestAs({ diagram: retry }), "--apply"]);
    expect(unrevisioned.status).not.toBe(0);
    expect(`${unrevisioned.stdout}${unrevisioned.stderr}`).toContain("revision_required");
    expect(filesOf()).toEqual(before);

    // With the revision the projection named, both files publish.
    const applied = amy(home, ["workflow", "patch", "composed", "--file", requestAs({ diagram: retry }), "--apply", "--revision", initial.about.revision]);
    expect(applied.stderr).toBe("");
    expect(fs.readFileSync(path.join(directory, "workflow.mmd"), "utf-8")).toBe(retry);
    const generated = fs.readFileSync(path.join(directory, "bindings.generated.ts"), "utf-8");
    expect(generated).toContain('export const managedBindings: Readonly<Record<string, OperationStepDefinition>>');
    expect(generated).toContain('"TRIAGE": operationStep({');
    expect(previewedBindings).toEqual(generated.replace(/\n$/, "").split("\n"));
    expect(projectionOf().about.revision).not.toBe(initial.about.revision);

    // The revision that has been replaced can no longer write.
    const stale = amy(home, ["workflow", "patch", "composed", "--file", requestAs({ diagram: retry, revision: initial.about.revision }), "--apply", "--revision", initial.about.revision]);
    expect(stale.status).not.toBe(0);
    expect(`${stale.stdout}${stale.stderr}`).toContain("stale_revision");
    expect(fs.readFileSync(path.join(directory, "workflow.mmd"), "utf-8")).toBe(retry);

    // A publish whose second file will not move puts the first one back.
    const publish = (workflow as unknown as {
      publishComposition?: (files: readonly { path: string; text: string }[], write: (file: { path: string; text: string }) => void) => void;
    }).publishComposition;
    expect(typeof publish).toBe("function");
    const first = path.join(home, "first.txt");
    const second = path.join(home, "second.txt");
    fs.writeFileSync(first, "before-first");
    fs.writeFileSync(second, "before-second");
    let calls = 0;
    expect(() => publish!([{ path: first, text: "after-first" }, { path: second, text: "after-second" }], (file) => {
      calls += 1;
      if (calls === 2) throw new Error("the second rename failed");
      fs.writeFileSync(file.path, file.text);
    })).toThrow(/the second rename failed/);
    expect(fs.readFileSync(first, "utf-8")).toBe("before-first");
    expect(fs.readFileSync(second, "utf-8")).toBe("before-second");
  });

  it("apply_publishes_the_pair_once", async () => {
    const projection = projectionOf();
    const retry = filesOf()["workflow.mmd"]!.replace("REVISED --> TRIAGE: OK", "REVISED --> DRAFTED: OK");
    const request: unknown = JSON.parse(fs.readFileSync(requestAs({ diagram: retry }), "utf-8"));
    const writes: string[] = [];
    const report = await workflow.patchComposition(home, "composed", loadConfig(home), {
      request,
      apply: true,
      revision: projection.about.revision,
      write: (file) => {
        writes.push(path.basename(file.path));
        fs.writeFileSync(file.path, file.text);
      },
    });
    expect(report.problems).toBeUndefined();
    expect(report.writes).toHaveLength(2);
    expect(writes).toEqual(["workflow.mmd", "bindings.generated.ts"]);
  });

  it("publish_reports_a_restore_failure_beside_the_write_that_failed", () => {
    const publish = (workflow as unknown as {
      publishComposition?: (files: readonly { path: string; text: string }[], write: (file: { path: string; text: string }) => void) => void;
    }).publishComposition;
    expect(typeof publish).toBe("function");
    const pair = path.join(home, "pair");
    fs.mkdirSync(pair);
    const first = path.join(pair, "first.txt");
    const second = path.join(pair, "second.txt");
    fs.writeFileSync(first, "before-first");
    fs.writeFileSync(second, "before-second");
    let calls = 0;
    let caught: unknown;
    try {
      publish!([{ path: first, text: "after-first" }, { path: second, text: "after-second" }], (file) => {
        calls += 1;
        if (calls === 1) {
          fs.writeFileSync(file.path, file.text);
          fs.chmodSync(pair, 0o500);
          return;
        }
        throw new Error("the second rename failed");
      });
    } catch (error) {
      caught = error;
    } finally {
      fs.chmodSync(pair, 0o700);
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toContain("the second rename failed");
    expect(message).toContain(first);
    expect(message).toMatch(/restor/i);
    // Recovery could not run, and the failure says so instead of claiming the pair is old again.
    expect(fs.readFileSync(first, "utf-8")).toBe("after-first");
    expect(fs.readFileSync(second, "utf-8")).toBe("before-second");
  });

  it("concurrent_writers_serialize_and_keep_the_winner_whole", async () => {
    const projection = projectionOf();
    const original = fs.readFileSync(path.join(directory, "workflow.mmd"), "utf-8");
    const diagramA = original.replace("REVISED --> TRIAGE: OK", "REVISED --> DRAFTED: OK");
    const diagramB = original.replace("REVISED --> TRIAGE: OK", "REVISED --> REVIEWED: OK");
    expect(diagramA).not.toBe(diagramB);
    const requestA = path.join(home, "patch-a.json");
    const requestB = path.join(home, "patch-b.json");
    for (const [file, diagram] of [[requestA, diagramA], [requestB, diagramB]] as const) {
      fs.writeFileSync(file, JSON.stringify({ revision: projection.about.revision, diagram, bindings: { TRIAGE: triageBinding(), REVISED: revisedBinding() } }));
    }
    const script = path.join(home, "writer.mts");
    const coreIndex = pathToFileURL(fileURLToPath(new URL("../../core/src/index.ts", import.meta.url))).href;
    const cliConfig = pathToFileURL(fileURLToPath(new URL("../src/config.ts", import.meta.url))).href;
    const cliWorkflow = pathToFileURL(fileURLToPath(new URL("../src/workflow.ts", import.meta.url))).href;
    fs.writeFileSync(script, `import fs from "node:fs";
import path from "node:path";
import { writeAtomically } from ${JSON.stringify(coreIndex)};
import { loadConfig } from ${JSON.stringify(cliConfig)};
import { patchComposition } from ${JSON.stringify(cliWorkflow)};

async function main(): Promise<void> {
  const [home, requestFile] = process.argv.slice(2);
  const request = JSON.parse(fs.readFileSync(requestFile!, "utf8")) as { revision: string };
  const who = path.basename(requestFile!, ".json");
  let announced = false;
  const report = await patchComposition(home!, "composed", loadConfig(home!), {
    request,
    apply: true,
    revision: request.revision,
    mounted: async () => {
      process.stdout.write("mounted\\n");
      return new Map();
    },
    write: (file) => {
      if (!announced) {
        announced = true;
        fs.writeFileSync(path.join(home!, \`ready-\${who}\`), "");
        while (!fs.existsSync(path.join(home!, "go"))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
      writeAtomically(file.path, file.text);
    },
  });
  process.stdout.write(JSON.stringify({ problems: report.problems?.map((one) => one.code) ?? [], revision: report.revision ?? null }) + "\\n");
}
main().catch((error) => { console.error(error); process.exit(1); });
`);

    // Hold the one lock both writers must take, let both reach the instant before it, then let them contend.
    const lockFile = path.join(directory, "workflow.mmd.lock");
    const held = takeLock(lockFile);
    expect(held).toBeDefined();
    const a = startWriter(script, home, requestA);
    const b = startWriter(script, home, requestB);
    try {
      await Promise.all([a.mounted, b.mounted]);
    } finally {
      held?.release();
    }
    await contendWriters(home, [requestA, requestB], lockFile);
    const [doneA, doneB] = await Promise.all([a.done, b.done]);
    expect(doneA.stderr).toBe("");
    expect(doneB.stderr).toBe("");
    expect(doneA.status).toBe(0);
    expect(doneB.status).toBe(0);
    const reports = [reportOf(doneA), reportOf(doneB)];
    const winners = reports.filter((one) => one.problems.length === 0);
    const losers = reports.filter((one) => one.problems.length > 0);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]!.problems).toContain("stale_revision");

    const winnerDiagram = reports[0] === winners[0] ? diagramA : diagramB;
    expect(fs.readFileSync(path.join(directory, "workflow.mmd"), "utf-8")).toBe(winnerDiagram);
    expect(fs.existsSync(lockFile)).toBe(false);
    const finalProjection = projectionOf();
    expect(finalProjection.about.revision).toBe(winners[0]!.revision);
    const bindings = fs.readFileSync(path.join(directory, "bindings.generated.ts"), "utf-8");
    expect(bindings).toContain('"TRIAGE": operationStep({');
    expect(bindings).toContain('"REVISED": operationStep({');
  }, 30_000);

  it("composition_reads_every_plugin_the_profile_mounts", () => {
    // A plugin this profile mounts, offering an operation the workflow itself does not bring.
    const root = path.join(home, "plugins", "node_modules", "elsewhere");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "elsewhere", version: "0.0.0", private: true, type: "module", main: "./index.ts" }));
    fs.writeFileSync(path.join(root, "index.ts"), ELSEWHERE_ENTRY);
    const configFile = path.join(home, "config.yaml");
    const declared = fs.readFileSync(configFile, "utf-8");
    fs.writeFileSync(configFile, declared.replace(
      "  composed:\n    workflow: composed\n",
      "  composed:\n    workflow: composed\n    plugins:\n      - elsewhere\n",
    ));

    // The pair binds what the mount offers, not only what the workflow brings, so the preview accepts it.
    const preview = amy(home, ["workflow", "patch", "composed", "--file", requestAs({ bindings: { TRIAGE: triageBinding(), REVISED: elsewhereBinding() } })]);
    expect(`${preview.stdout}${preview.stderr}`).not.toContain("unmounted_operation");
    expect(preview.status).toBe(0);

    // The same external operation declared by the workflow itself is checked against the whole mount too.
    const entry = path.join(directory, "index.ts");
    const rewritten = fs.readFileSync(entry, "utf-8")
      .replace('"operation": "ats.rewrite"', '"operation": "elsewhere.rewrite"')
      .replace(operationFingerprint(rewrite), operationFingerprint(elsewhere));
    fs.writeFileSync(entry, rewritten);
    const check = amy(home, ["workflow", "check", "composed", "--compose", "--json"]);
    // A failing composition answers the declared envelope on stderr, with the
    // structured report in its details; a passing one answers it on stdout.
    const report = (check.status === 0 ? jsonOf(check) : (envelopeOf(check).details as Record<string, unknown>)) as {
      status: string;
      diagnostics: readonly { code: string }[];
      covered?: Record<string, string[]>;
      composition?: { covered?: Record<string, string[]> };
    };
    expect(report.diagnostics.map((one) => one.code)).not.toContain("operation_unmounted");
    // The external binding was read and its outcome proved, not skipped as unmounted.
    expect((report.composition?.covered ?? report.covered ?? {}).REVISED).toEqual(expect.arrayContaining(["OK"]));
  });

  it("patch_refusals_leave_files_unchanged", () => {
    // Write the managed module once, so the refusals below are judged against a published pair.
    const first = amy(home, ["workflow", "patch", "composed", "--file", requestAs({}), "--apply", "--revision", projectionOf().about.revision]);
    expect(first.stderr).toBe("");
    const published = filesOf();
    expect(published["bindings.generated.ts"]).toBeDefined();

    const refused = (request: string): string => {
      const command = amy(home, ["workflow", "patch", "composed", "--file", request, "--apply", "--revision", projectionOf().about.revision]);
      expect(command.status).not.toBe(0);
      expect(filesOf()).toEqual(published);
      return `${command.stdout}${command.stderr}`;
    };

    // An operation this workflow does not bring is not mounted, so nothing may bind it.
    expect(refused(requestAs({ bindings: { TRIAGE: { ...triageBinding(), operation: "ats.missing" }, REVISED: revisedBinding() } })))
      .toContain("unmounted_operation");

    // A contract that moved under the binding is refused rather than rebound silently.
    expect(refused(requestAs({ bindings: { TRIAGE: { ...triageBinding(), contract: "op1:0000000000000000" }, REVISED: revisedBinding() } })))
      .toContain("contract_mismatch");

    // An operation that writes through a port the binding does not claim is refused.
    expect(refused(requestAs({ bindings: { TRIAGE: { ...triageBinding(), writes: ["tracker"] }, REVISED: revisedBinding() } })))
      .toContain("write_unclaimed");

    // A generated module somebody edited by hand is not overwritten.
    fs.writeFileSync(path.join(directory, "bindings.generated.ts"), `${published["bindings.generated.ts"]}\n// edited by hand\n`);
    const handEdited = filesOf();
    const edited = amy(home, ["workflow", "patch", "composed", "--file", requestAs({}), "--apply", "--revision", projectionOf().about.revision]);
    expect(edited.status).not.toBe(0);
    expect(`${edited.stdout}${edited.stderr}`).toContain("bindings_hand_edited");
    expect(filesOf()).toEqual(handEdited);

    // A custom state's route is handwritten: an edit that moves it is refused.
    fs.writeFileSync(path.join(directory, "bindings.generated.ts"), published["bindings.generated.ts"]!);
    const custom = published["workflow.mmd"]!.replace("REVIEWED --> DONE: approved", "REVIEWED --> TRIAGE: approved");
    const customised = amy(home, ["workflow", "patch", "composed", "--file", requestAs({ diagram: custom }), "--apply", "--revision", projectionOf().about.revision]);
    expect(customised.status).not.toBe(0);
    expect(`${customised.stdout}${customised.stderr}`).toContain("custom_state_edit");
    expect(filesOf()).toEqual(published);
  }, 30_000);

  it("business_error_coverage_through_the_cli", () => {
    const entry = path.join(directory, "index.ts");
    const declared = fs.readFileSync(entry, "utf-8");
    const WITHOUT = 'errors: { "ats.unavailable": { description: "there is no vacancy to classify against" } }';
    const WITH = 'errors: { "ats.unavailable": { description: "there is no vacancy to classify against", example: { summary: "no vacancy to classify against", input: { score: 0, threshold: 0 } } } }';
    expect(declared).toContain(WITHOUT);

    // The example declares ats.unavailable and routes it, yet no example or fixture proves it: the check fails loudly.
    const unproved = amy(home, ["workflow", "check", "composed", "--compose", "--json"]);
    expect(unproved.status).not.toBe(0);
    // The declared error envelope carries the failure; the diagnostics live in its details.
    const envelope = envelopeOf(unproved);
    expect(envelope.code).toBe("workflows.check_failed");
    const failed = envelope.details as {
      status: string;
      diagnostics: readonly { code: string; message: string }[];
      composition?: { diagnostics?: readonly { code: string; message: string }[] };
    };
    expect(failed.status).toBe("failed");
    expect(failed.diagnostics.map((one) => one.code)).toContain("outcome_unproved");
    expect(failed.diagnostics.map((one) => one.message).join("\n")).toContain("ats.unavailable");

    // The operation's own error example is the public proof path: with it the same check passes.
    fs.writeFileSync(entry, declared.replace(WITHOUT, WITH));
    const proved = amy(home, ["workflow", "check", "composed", "--compose", "--json"]);
    expect(proved.status).toBe(0);
    const passed = jsonOf(proved) as {
      status: string;
      diagnostics: readonly unknown[];
      composition: { covered: Record<string, string[]> };
    };
    expect(passed.status).toBe("passed");
    expect(passed.diagnostics).toEqual([]);
    expect(passed.composition.covered.TRIAGE).toEqual(expect.arrayContaining(["STRONG", "WEAK", "ats.unavailable"]));
  }, 30_000);

  it("guides_walk_the_whole_composition_recipe", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const compose = fs.readFileSync(path.join(root, "docs/guides/compose-workflows.md"), "utf-8");
    const quickstart = fs.readFileSync(path.join(root, "docs/start/quickstart.md"), "utf-8");
    const install = fs.readFileSync(path.join(root, "docs/guides/install-a-plugin.md"), "utf-8");
    const skill = fs.readFileSync(path.join(root, "packages/cli/skills/amy-workflow/SKILL.md"), "utf-8");

    // The recipe runs from a read to an applied edit and a verified composition.
    for (const step of ["amy workflow export --json", "jq -n", "request.json", "amy workflow patch", "--apply --revision", "managedBindings", "amy workflow check"]) {
      expect(compose).toContain(step);
    }
    // The two check modes are named apart, and a composition check does not claim to walk custom states.
    expect(compose).toMatch(/without `--json`|Without `--json`/);
    expect(compose).toContain("walkthrough");
    expect(compose).toContain("composition check");
    expect(compose).toContain("errors[code].example");
    expect(compose).toContain("x-amy-errors");
    // The check is declarative; the guides say so and require a behaviour test for the error path.
    expect(compose).toContain("declarative");
    expect(compose).toMatch(/never\s+runs a handler/);
    expect(compose).toContain("TRIAGE");
    expect(compose).toContain("STOPPED");
    expect(compose).toContain('fail("ats.unavailable"');
    // Editable source and a compiled package are told apart, with the build step named.
    expect(compose).toMatch(/editable\s+source/);
    expect(compose).toContain("dist/index.js");
    expect(compose).toContain("npm run build");
    expect(skill).toContain("operation the profile does not mount");
    expect(skill).not.toContain("operation this workflow does not bring");
    expect(skill).toContain("declarative");
    expect(skill).toContain("dist/index.js");

    // The quickstart and fork paragraphs match the shipped configuration and update path.
    expect(quickstart).not.toContain("discovers new work on every pass");
    expect(quickstart).toContain("discoverySkipLoops");
    expect(install).not.toContain("update that source separately");
    expect(install).toMatch(/three-way merges|merges each new release/);

    // The command help declares both modes.
    const help = amy(home, ["workflow", "check", "--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/walkthrough/i);
    expect(help.stdout).toMatch(/composition/i);
  });

  it("skill_docs_and_stock_mermaid_example", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const drawn = path.join(root, "examples/workflow-composition/workflow.mmd");
    expect(fs.existsSync(drawn)).toBe(true);

    // A stock Mermaid parser reads the shipped example: the approval and the retry are both drawn.
    const model = parse(fs.readFileSync(drawn, "utf-8")) as unknown as { type: string; states: ReadonlyMap<string, { classes?: readonly string[] }> };
    expect(model.type).toBe("state");
    expect([...model.states.keys()]).toEqual(expect.arrayContaining(["TRIAGE", "REVISED", "REVIEWED", "DONE", "STOPPED"]));
    expect(model.states.get("TRIAGE")?.classes).toContain("step");

    const skill = fs.readFileSync(path.join(root, "packages/cli/skills/amy-workflow/SKILL.md"), "utf-8");
    const guide = fs.readFileSync(path.join(root, "docs/guides/compose-workflows.md"), "utf-8");
    const written = fs.readFileSync(path.join(root, "docs/guides/write-a-workflow.md"), "utf-8");
    for (const page of [skill, guide, written]) {
      expect(page).toContain("amy contract");
      expect(page).toContain("amy workflow export --json");
      expect(page).toContain("amy workflow patch");
      expect(page).toContain("amy workflow check --json");
    }

    // The pages teach what the command line declares: a command one of them
    // stops answering is a page that lies, so the help is read here too.
    const help = amy(home, ["workflow", "patch", "--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("bindings.generated.ts");
  });
});

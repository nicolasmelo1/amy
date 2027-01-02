import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "pele";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WORKFLOW_RUNTIME,
  Workflow,
  WorkflowRuntime,
  actionsOf,
  applyPlan,
  implementationOf,
  mount,
  movedBy,
  runAction,
  type Plan,
  type Plugin,
  type WorkRecord,
} from "@amykit/core";

/** Where the example lives, and what it is made of. */
const EXAMPLE = fileURLToPath(new URL("../", import.meta.url));

const DRAWN = path.join(EXAMPLE, "workflow.mmd");
const BINDINGS = path.join(EXAMPLE, "bindings.generated.ts");
const ENTRY = path.join(EXAMPLE, "index.ts");

/** The lifecycle the diagram draws, and the one the walkthrough must take. */
const WALKED = ["TRIAGE", "REVISED", "TRIAGE", "DRAFTED", "REVIEWED", "DONE"];

const CLI = fileURLToPath(new URL("../../../packages/cli/src/index.ts", import.meta.url));

/** A scratch copy of the example inside the repository, so its imports resolve and the shipped files never move. */
function scratchCopy(): string {
  const cache = fileURLToPath(new URL("../../../node_modules/.cache/", import.meta.url));
  fs.mkdirSync(cache, { recursive: true });
  const home = fs.mkdtempSync(path.join(cache, "amy-walkthrough-"));
  const copy = path.join(home, "workflow-composition");
  fs.cpSync(EXAMPLE, copy, { recursive: true, filter: (from: string) => !from.includes(`${path.sep}tests${path.sep}`) });
  // The example is a directory a person reads and runs, not a package: the copy
  // says it is a module so the loader reads its TypeScript as one.
  fs.writeFileSync(path.join(copy, "package.json"), JSON.stringify({ name: "workflow-composition-copy", private: true, type: "module" }));
  return home;
}

/** One amy command, run against a home whose profile mounts the copied example. */
function amy(home: string, args: readonly string[]): { status: number; stdout: string; stderr: string } {
  const command = spawnSync(process.execPath, ["--import", "tsx", CLI, ...args], {
    cwd: path.dirname(CLI),
    env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
    encoding: "utf-8",
    timeout: 120_000,
  });
  return { status: command.status ?? 1, stdout: command.stdout ?? "", stderr: command.stderr ?? "" };
}

/** Compiles a copied workflow package into its `dist/`, the way publishing does. */
function buildPackage(copy: string): { status: number; stdout: string; stderr: string } {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const tsc = path.join(root, "node_modules/typescript/bin/tsc");
  fs.writeFileSync(path.join(copy, "tsconfig.build.json"), JSON.stringify({
    extends: path.relative(copy, path.join(root, "tsconfig.base.json")),
    compilerOptions: {
      rootDir: ".",
      outDir: "dist",
      types: ["node"],
      rewriteRelativeImportExtensions: true,
      declaration: false,
      declarationMap: false,
      sourceMap: false,
      composite: false,
    },
    include: ["index.ts", "bindings.generated.ts"],
  }, null, 2));
  const command = spawnSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { cwd: copy, encoding: "utf-8", timeout: 120_000 });
  return { status: command.status ?? 1, stdout: command.stdout ?? "", stderr: command.stderr ?? "" };
}

/**
 * A new process mounting one entry and taking two looks: the action, then the
 * edge its saved outcome names. It prints the states it walked, so a binding
 * change is observed from outside this test's module cache.
 */
function probe(entry: string, home: string, typescript: boolean): { status: number; stdout: string; stderr: string } {
  const script = path.join(home, "probe.mjs");
  fs.writeFileSync(script, [
    'import { mount, WORKFLOW_RUNTIME, actionsOf, applyPlan, implementationOf, movedBy, runAction } from "@amykit/core";',
    "const [entry, home] = process.argv.slice(2);",
    "const { plugin } = await import(entry);",
    'const mounted = await mount([plugin], {}, { runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) }, now: () => new Date("2026-12-14T12:00:00.000Z"), paths: { state: home, profile: home + "/composed" } });',
    "if (!mounted.ok) { console.error(JSON.stringify(mounted.problems)); process.exit(1); }",
    "const workflow = mounted.mounted.workflow;",
    "const runtime = mounted.mounted.contributions.get(WORKFLOW_RUNTIME)?.get(workflow.name);",
    'let record = runtime.newRecord("W-1", new Date("2026-12-14T12:00:00.000Z"));',
    "const seen = [record.state];",
    "for (let move = 0; move < 2; move += 1) {",
    "  const observation = await runtime.observe(record);",
    "  const plan = workflow.plan(record, observation, runtime.policy);",
    "  const outcomes = {};",
    "  for (const action of actionsOf(plan)) await runAction(implementationOf(runtime, action.type), action, { record, observation, outcomes }, () => undefined);",
    '  const next = runtime.apply(applyPlan(record, plan, new Date("2026-12-14T12:00:00.000Z"), outcomes), plan, outcomes, observation, new Date("2026-12-14T12:00:00.000Z"), movedBy(record, plan));',
    "  if (next.state !== record.state) seen.push(next.state);",
    "  record = next;",
    "}",
    "console.log(JSON.stringify({ states: seen, state: record.state }));",
  ].join("\n"));
  const command = spawnSync(process.execPath, [
    ...(typescript ? ["--import", "tsx"] : []),
    script,
    pathToFileURL(entry).href,
    home,
  ], { cwd: path.dirname(CLI), encoding: "utf-8", timeout: 120_000 });
  return { status: command.status ?? 1, stdout: command.stdout ?? "", stderr: command.stderr ?? "" };
}

/** The projection `amy workflow export --json` prints, as this test reads it. */
interface Projection {
  about: { revision: string; sources: { diagram: string; bindings: string | null } };
  states: readonly { name: string; classes: readonly string[]; binding?: Record<string, unknown>; opaque: boolean }[];
  transitions: readonly { from: string; to: string; label?: string }[];
  bindings: Record<string, Record<string, unknown>>;
  opaque: readonly string[];
}

/** A workflow's record after one look: its state, the plan that moved it, and what its actions wrote. */
async function look(workflow: Workflow, runtime: WorkflowRuntime, record: WorkRecord): Promise<{ record: WorkRecord; plan: Plan; outcomes: Record<string, unknown> }> {
  const observation = await runtime.observe(record);
  const plan = workflow.plan(record, observation, runtime.policy);
  const outcomes: Record<string, unknown> = {};
  for (const action of actionsOf(plan)) {
    await runAction(implementationOf(runtime, action.type), action, { record, observation, outcomes }, () => undefined);
  }
  const next = runtime.apply(applyPlan(record, plan, new Date("2026-12-14T12:00:00.000Z"), outcomes), plan, outcomes, observation, new Date("2026-12-14T12:00:00.000Z"), movedBy(record, plan));
  return { record: next, plan, outcomes };
}

describe("the shipped composition example", () => {
  let home: string;
  let copy: string;

  beforeEach(() => {
    home = scratchCopy();
    copy = path.join(home, "workflow-composition");
    fs.writeFileSync(path.join(home, "config.yaml"), [
      "workflows:",
      "  composed:",
      `    workflow: ${JSON.stringify(path.join(copy, "index.ts"))}`,
      "defaultWorkflow: composed",
      "",
    ].join("\n"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const projectionOf = (): Projection => {
    const command = amy(home, ["workflow", "export", "composed", "--json"]);
    if (command.status !== 0) throw new Error(`export refused: ${command.stderr || command.stdout}`);
    return JSON.parse(command.stdout) as Projection;
  };

  it("composition_example_walkthrough_and_retry_patch", async () => {
    // The example is shipped: a diagram, the generated bindings, the one declaration that joins them.
    expect(fs.existsSync(DRAWN)).toBe(true);
    expect(fs.existsSync(BINDINGS)).toBe(true);
    expect(fs.existsSync(ENTRY)).toBe(true);

    // Given only workflow.mmd, a stock Mermaid parser reads the whole process, retry and approval included.
    const model = parse(fs.readFileSync(DRAWN, "utf-8")) as unknown as { type: string; states: ReadonlyMap<string, { classes?: readonly string[] }> };
    expect(model.type).toBe("state");
    expect([...model.states.keys()]).toEqual(expect.arrayContaining(["TRIAGE", "REVISED", "DRAFTED", "REVIEWED"]));
    expect(model.states.get("TRIAGE")?.classes).toContain("step");

    const projection = projectionOf();
    expect(projection.opaque).toEqual(["REVIEWED"]);
    expect(Object.keys(projection.bindings).sort()).toEqual(["DRAFTED", "REVISED", "TRIAGE"]);
    expect(projection.transitions).toContainEqual({ from: "REVISED", to: "TRIAGE", label: "the resume was rewritten, so it is classified again" });

    // The declared business error is proved by the operation's own example, through the CLI.
    const checked = amy(home, ["workflow", "check", "composed", "--compose", "--json"]);
    expect(checked.status).toBe(0);
    const report = JSON.parse(checked.stdout) as { status: string; diagnostics: readonly unknown[]; covered: Record<string, string[]> };
    expect(report.status).toBe("passed");
    expect(report.diagnostics).toEqual([]);
    expect(report.covered.TRIAGE).toEqual(expect.arrayContaining(["STRONG", "WEAK", "ats.unavailable"]));

    // The managed module is the generator's own output, and the workflow consumes it with no JSON in sight.
    const declaration = fs.readFileSync(path.join(copy, "index.ts"), "utf-8");
    expect(declaration).toContain('from "./bindings.generated.ts"');
    expect(declaration).not.toContain(".json");

    // The walkthrough: one look makes one move, the weak resume is rewritten and classified again, and it ends at DONE.
    const loaded = (await import(pathToFileURL(path.join(copy, "index.ts")).href)) as { plugin: Plugin };
    const mounted = await mount([loaded.plugin], {}, {
      runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
      now: () => new Date("2026-12-14T12:00:00.000Z"),
      paths: { state: home, profile: path.join(home, "composed") },
    });
    expect(mounted.ok).toBe(true);
    if (!mounted.ok) return;
    const workflow = mounted.mounted.workflow as Workflow;
    const runtime = mounted.mounted.contributions.get(WORKFLOW_RUNTIME)?.get(workflow.name) as WorkflowRuntime;

    const seen: string[] = [];
    let record = runtime.newRecord("W-1", new Date("2026-12-14T12:00:00.000Z"));
    seen.push(record.state);
    for (let move = 0; move < 16; move += 1) {
      const step = await look(workflow, runtime, record);
      expect(step.record.id).toBe(record.id);
      if (step.record.state !== record.state) {
        // A look moves at most one state, and only on a decision that advances.
        expect(step.plan.kind).toBe("advance");
        seen.push(step.record.state);
      } else {
        // A step acts where it stands, and the next look reads what it left.
        expect(["act", "settled"]).toContain(step.plan.kind);
      }
      record = step.record;
      if (step.plan.kind === "settled") break;
    }
    expect(seen).toEqual(WALKED);
    expect(record.state).toBe("DONE");

    // A managed patch moves the retry edge and rewrites no custom code: index.ts is byte-identical after it.
    const before = {
      diagram: fs.readFileSync(path.join(copy, "workflow.mmd"), "utf-8"),
      bindings: fs.readFileSync(path.join(copy, "bindings.generated.ts"), "utf-8"),
      entry: declaration,
    };
    // The retry path changes where it goes; the outcome it leaves on is the same name, so no binding moves.
    const retried = before.diagram.replace(
      "REVISED --> TRIAGE: the resume was rewritten, so it is classified again",
      "REVISED --> DRAFTED: the resume was rewritten, so it is classified again",
    );
    const request = path.join(home, "patch.json");
    fs.writeFileSync(request, JSON.stringify({ revision: projectionOf().about.revision, diagram: retried, bindings: projection.bindings }));
    const applied = amy(home, ["workflow", "patch", "composed", "--file", request, "--apply", "--revision", projectionOf().about.revision]);
    expect(applied.stderr).toBe("");
    expect(fs.readFileSync(path.join(copy, "workflow.mmd"), "utf-8")).toBe(retried);
    expect(fs.readFileSync(path.join(copy, "index.ts"), "utf-8")).toBe(before.entry);
    // The bindings did not move, so the generator rewrote exactly the bytes that were there.
    expect(fs.readFileSync(path.join(copy, "bindings.generated.ts"), "utf-8")).toBe(before.bindings);
    expect(projectionOf().transitions).toContainEqual({ from: "REVISED", to: "DRAFTED", label: "the resume was rewritten, so it is classified again" });
  }, 30_000);

  it("composition_example_walks_a_declared_business_error_to_stopped", async () => {
    const loaded = (await import(pathToFileURL(path.join(copy, "index.ts")).href)) as { plugin: Plugin };
    const mounted = await mount([loaded.plugin], {}, {
      runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
      now: () => new Date("2026-12-14T12:00:00.000Z"),
      paths: { state: home, profile: path.join(home, "composed") },
    });
    expect(mounted.ok).toBe(true);
    if (!mounted.ok) return;
    const workflow = mounted.mounted.workflow as Workflow;
    const runtime = mounted.mounted.contributions.get(WORKFLOW_RUNTIME)?.get(workflow.name) as WorkflowRuntime;

    // No vacancy: the handler answers ats.unavailable, the step records that
    // error code, and the next look takes the drawn edge to STOPPED.
    const fresh = runtime.newRecord("W-2", new Date("2026-12-14T12:00:00.000Z"));
    const acted = await look(workflow, runtime, { ...fresh, score: 0, threshold: 0 } as WorkRecord);
    expect(acted.outcomes["step:TRIAGE"]).toEqual({ outcome: "ats.unavailable" });
    expect(acted.record.state).toBe("TRIAGE");
    const moved = await look(workflow, runtime, acted.record);
    expect(moved.record.state).toBe("STOPPED");
  });

  it("composition_recipe_patches_source_binding_end_to_end", { timeout: 120_000 }, async () => {
    // The recipe: export the composition, build request.json from its revision
    // and bindings, preview the diff, apply at that revision, then verify.
    const exported = amy(home, ["workflow", "export", "composed", "--json"]);
    expect(exported.status).toBe(0);
    const projection = JSON.parse(exported.stdout) as Projection;
    const diagram = fs.readFileSync(projection.about.sources.diagram, "utf-8");
    const bindings = JSON.parse(JSON.stringify(projection.bindings)) as Record<string, { input: Record<string, { from: string; pointer: string }> }>;
    bindings.TRIAGE!.input.threshold = { from: "record", pointer: "/score" };
    const request = path.join(home, "request.json");
    fs.writeFileSync(request, JSON.stringify({ revision: projection.about.revision, diagram, bindings }));
    const before = {
      bindings: fs.readFileSync(path.join(copy, "bindings.generated.ts"), "utf-8"),
      entry: fs.readFileSync(path.join(copy, "index.ts"), "utf-8"),
    };

    const preview = amy(home, ["workflow", "patch", "composed", "--file", request]);
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain('"pointer": "/threshold"');
    expect(fs.readFileSync(path.join(copy, "bindings.generated.ts"), "utf-8")).toBe(before.bindings);

    const applied = amy(home, ["workflow", "patch", "composed", "--file", request, "--apply", "--revision", projection.about.revision]);
    expect(applied.status).toBe(0);
    expect(applied.stdout).toMatch(/^applied /);
    expect(fs.readFileSync(path.join(copy, "bindings.generated.ts"), "utf-8")).not.toBe(before.bindings);
    expect(fs.readFileSync(path.join(copy, "index.ts"), "utf-8")).toBe(before.entry);

    const checked = amy(home, ["workflow", "check", "composed", "--compose", "--json"]);
    expect(checked.status).toBe(0);
    expect((JSON.parse(checked.stdout) as { status: string }).status).toBe("passed");

    const after = JSON.parse(amy(home, ["workflow", "export", "composed", "--json"]).stdout) as Projection;
    expect(after.about.revision).not.toBe(projection.about.revision);
    expect((after.bindings.TRIAGE as { input: { threshold: { pointer: string } } }).input.threshold.pointer).toBe("/score");

    // A new process walks the changed binding: score against itself is STRONG,
    // so TRIAGE leaves for DRAFTED instead of the retry edge.
    const walked = probe(path.join(copy, "index.ts"), home, true);
    expect(walked.status).toBe(0);
    expect((JSON.parse(walked.stdout) as { states: string[] }).states[1]).toBe("DRAFTED");
  });

  it("composition_recipe_patches_built_package_after_rebuild", { timeout: 120_000 }, async () => {
    const built = buildPackage(copy);
    expect(built.status, built.stderr).toBe(0);
    const entry = path.join(copy, "dist", "index.js");
    fs.writeFileSync(path.join(home, "config.yaml"), [
      "workflows:",
      "  composed:",
      `    workflow: ${JSON.stringify(entry)}`,
      "defaultWorkflow: composed",
      "",
    ].join("\n"));

    const exported = amy(home, ["workflow", "export", "composed", "--json"]);
    expect(exported.status).toBe(0);
    const projection = JSON.parse(exported.stdout) as Projection;
    const diagram = fs.readFileSync(projection.about.sources.diagram, "utf-8");
    const bindings = JSON.parse(JSON.stringify(projection.bindings)) as Record<string, { input: Record<string, { from: string; pointer: string }> }>;
    bindings.TRIAGE!.input.threshold = { from: "record", pointer: "/score" };
    const request = path.join(home, "request.json");
    fs.writeFileSync(request, JSON.stringify({ revision: projection.about.revision, diagram, bindings }));
    const applied = amy(home, ["workflow", "patch", "composed", "--file", request, "--apply", "--revision", projection.about.revision]);
    expect(applied.status).toBe(0);
    const checked = amy(home, ["workflow", "check", "composed", "--compose", "--json"]);
    expect(checked.status).toBe(0);

    // The patch wrote TypeScript; the compiled package still runs the old binding.
    const stale = probe(entry, home, false);
    expect(stale.status).toBe(0);
    expect((JSON.parse(stale.stdout) as { states: string[] }).states[1]).toBe("REVISED");

    const rebuilt = buildPackage(copy);
    expect(rebuilt.status, rebuilt.stderr).toBe(0);
    expect(fs.readFileSync(path.join(copy, "dist", "bindings.generated.js"), "utf-8")).toContain('"pointer": "/score"');

    // A new process after the build uses the changed binding.
    const fresh = probe(entry, home, false);
    expect(fresh.status).toBe(0);
    expect((JSON.parse(fresh.stdout) as { states: string[] }).states[1]).toBe("DRAFTED");
  });
});

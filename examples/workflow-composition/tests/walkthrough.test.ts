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

/** The projection `amy workflow export --json` prints, as this test reads it. */
interface Projection {
  about: { revision: string; sources: { diagram: string; bindings: string | null } };
  states: readonly { name: string; classes: readonly string[]; binding?: Record<string, unknown>; opaque: boolean }[];
  transitions: readonly { from: string; to: string; label?: string }[];
  bindings: Record<string, Record<string, unknown>>;
  opaque: readonly string[];
}

/** A workflow's record after one look: its state, and the plan that moved it. */
async function look(workflow: Workflow, runtime: WorkflowRuntime, record: WorkRecord): Promise<{ record: WorkRecord; plan: Plan }> {
  const observation = await runtime.observe(record);
  const plan = workflow.plan(record, observation, runtime.policy);
  const outcomes: Record<string, unknown> = {};
  for (const action of actionsOf(plan)) {
    await runAction(implementationOf(runtime, action.type), action, { record, observation, outcomes }, () => undefined);
  }
  const next = runtime.apply(applyPlan(record, plan, new Date("2026-12-14T12:00:00.000Z"), outcomes), plan, outcomes, observation, new Date("2026-12-14T12:00:00.000Z"), movedBy(record, plan));
  return { record: next, plan };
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
  });
});

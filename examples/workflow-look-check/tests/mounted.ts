import {
  CommandRunner,
  HostServices,
  Plugin,
  WORKFLOW_RUNTIME,
  WorkRecord,
  Workflow,
  WorkflowRuntime,
  actionsOf,
  applyPlan,
  implementationOf,
  mount,
  movedBy,
  runAction,
} from "@amykit/core";
import { browserOperations, configSchema as browserConfig } from "@amykit/plugin-agent-browser";
import { ScriptedRunner } from "@amykit/test-fixtures";
import { plugin as lookCheck } from "./drawn.js";

const HOST: HostServices = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-04T12:00:00.000Z"),
  paths: { state: "/state" },
};

/** The plugin's own operations, over a runner that answers per baseline instead of driving a browser. */
export function scripted(): ScriptedRunner {
  const reading = (text: string) => (_command: string, args: readonly string[]) => args.join(" ").includes(text);
  return new ScriptedRunner([
    { match: reading("identical"), result: { stdout: "0.00% of pixels differ" } },
    { match: reading("tolerated"), result: { stdout: "1.50% of pixels differ" } },
    { match: reading("regression"), result: { stdout: "12.50% of pixels differ" } },
    { match: reading("sizes"), result: { stdout: "the images have a size mismatch: 1200x800 against 1200x900" } },
    { match: reading("unreadable"), result: { exitCode: 1, stderr: "no browser session is open" } },
  ]);
}

/** The workflow and the plugin whose operation it binds, mounted the way the host mounts them. */
export async function mounted(runner: CommandRunner = scripted()): Promise<{ workflow: Workflow; runtime: WorkflowRuntime }> {
  const browser: Plugin = {
    name: "@amykit/plugin-agent-browser",
    configSchema: browserConfig,
    operations: browserOperations(runner),
    register() {},
  };
  const outcome = await mount([browser, lookCheck], {}, HOST);
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const workflow = outcome.mounted.workflow as unknown as Workflow;
  return { workflow, runtime: outcome.mounted.contributions.get(WORKFLOW_RUNTIME)!.get(workflow.name) as WorkflowRuntime };
}

export interface Look {
  readonly from: string;
  readonly to: string;
  readonly plan: { readonly kind: string };
}

/** Looks the way the engine does until the work settles, and throws if it never does. */
export async function walk(
  { workflow, runtime }: { workflow: Workflow; runtime: WorkflowRuntime },
  id: string,
  limit = 30,
): Promise<{ record: WorkRecord; looks: Look[] }> {
  let record: WorkRecord = runtime.newRecord(id, new Date("2026-12-04T12:00:00.000Z"));
  const looks: Look[] = [];
  for (let step = 0; step < limit; step += 1) {
    const now = new Date(Date.UTC(2026, 11, 4, 12, 1, step));
    const observation = await runtime.observe(record);
    const plan = workflow.plan(record, observation, runtime.policy);
    if (plan.kind === "settled") return { record, looks };
    const outcomes: Record<string, unknown> = {};
    for (const action of actionsOf(plan)) {
      await runAction(implementationOf(runtime, action.type), action, { record, observation, outcomes }, () => undefined);
    }
    const next = runtime.apply(applyPlan(record, plan, now, outcomes), plan, outcomes, observation, now, movedBy(record, plan));
    looks.push({ from: record.state, to: next.state, plan });
    record = next;
  }
  throw new Error(`the machine never settled: ${looks.map((look) => look.to).join(" -> ")}`);
}

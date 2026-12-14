import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The nth argument the scenario passed, or a usage line and an exit. */
function argument(n: number): string {
  const value = process.argv[2 + n];
  if (value !== undefined) return value;
  console.error("usage: probe.ts <work> <repo> <report>");
  process.exit(2);
}

const [work, repo, report] = [argument(0), argument(1), argument(2)];
const load = (relative: string) => import(pathToFileURL(path.join(repo, relative, "dist/index.js")).href);
const { mount, NodeCommandRunner }: typeof import("@amykit/core") = await load("packages/core");
const { FileQueue, plugin: fileQueue }: typeof import("@amykit/plugin-file-queue") = await load("plugins/file-queue");
const { plugin: schedule }: typeof import("@amykit/plugin-schedule") = await load("plugins/schedule");
const errand: typeof import("@amykit/workflow-errand") = await load("examples/workflow-errand");

const assertions: { type: string; status: "passed" | "failed" }[] = [];
const record = (type: string, ok: boolean): number => assertions.push({ type, status: ok ? "passed" : "failed" });

// The errand workflow's own operation, without mounting the workflow around it:
// what a job calls is the operation, and `amy btw` is the same one.
const operations = { ...errand.plugin, register() {} };
const MONDAY = "2026-12-07";
let at = new Date(`${MONDAY}T08:58:00.000Z`);

/** One profile on its own state, as a loop starting up finds it. */
async function profile(name: string, settings: Record<string, unknown>) {
  const state = path.join(work, name);
  const events: { kind: string; detail?: Record<string, unknown> }[] = [];
  const log = { append: (event: { kind: string; detail?: Record<string, unknown> }) => void events.push(event), read: () => [] };
  const job = { cron: "0 9 * * 1", operation: "errand.capture-task", input: { text: "write the weekly report", repo: "acme/widgets" }, timezone: "UTC" };
  const outcome = await mount(
    [fileQueue, schedule, operations],
    { "@amykit/plugin-schedule": { jobs: { monday: job }, ...settings }, "@amykit/workflow-errand": { repos: ["acme/widgets"] } },
    { runner: new NodeCommandRunner(), now: () => at, log, paths: { state } },
  );
  if (!outcome.ok) throw new Error(outcome.problems.join("; "));
  const asked = outcome.mounted.contributions.get("schedule")?.get("schedule") as { ask(): Promise<void> };
  return { ask: () => asked.ask(), queue: new FileQueue(path.join(state, "queue"), "id", false), events };
}

// 1. A job puts one task on the queue at the first turn at or after its time,
// and a turn after that finds nothing more due.
const weekly = await profile("weekly", {});
await weekly.ask();
at = new Date(`${MONDAY}T08:59:30.000Z`);
await weekly.ask();
const early = weekly.queue.pending().length;
at = new Date(`${MONDAY}T09:00:20.000Z`);
await weekly.ask();
at = new Date(`${MONDAY}T09:01:20.000Z`);
await weekly.ask();
const [queued] = weekly.queue.pending();
record(
  "schedule.a_firing_puts_work_on_the_queue",
  early === 0 && weekly.queue.pending().length === 1 && queued?.reason === "said in passing" && weekly.events.filter((event) => event.kind === "schedule.fired").length === 1,
);

// 2. A loop started again over the same state does not put it there twice.
at = new Date(`${MONDAY}T09:05:00.000Z`);
const restarted = await profile("weekly", {});
await restarted.ask();
record("schedule.a_restart_does_not_fire_twice", restarted.queue.pending().length === 1);

// 3. The machine slept through three Mondays: one catch-up under once.
at = new Date(`${MONDAY}T08:58:00.000Z`);
const once = await profile("once", { missed: "once" });
await once.ask();
at = new Date("2026-12-27T12:00:00.000Z");
await once.ask();
const caughtUp = once.events.filter((event) => event.kind === "schedule.fired");
record("schedule.a_slept_gap_runs_once_under_once", once.queue.pending().length === 1 && caughtUp.length === 1 && caughtUp[0]?.detail?.coalesced === 2);

// 4. The same sleep under skip: nothing queued, each time said.
at = new Date(`${MONDAY}T08:58:00.000Z`);
const skip = await profile("skip", { missed: "skip" });
await skip.ask();
at = new Date("2026-12-27T12:00:00.000Z");
await skip.ask();
record("schedule.a_slept_gap_is_skipped_under_skip", skip.queue.pending().length === 0 && skip.events.filter((event) => event.kind === "schedule.skipped").length === 3);

const failed = assertions.filter((a) => a.status !== "passed");

fs.writeFileSync(
  report,
  `${JSON.stringify(
    {
      scenario: "schedule",
      status: failed.length === 0 ? "passed" : "failed",
      goal:
        "I want a task on the queue every Monday at nine without anybody saying it. Prove the built plugin, on a clock I move, calls the errand operation once when the job is due, does not call it again after a restart, runs one catch-up for a gap the machine slept through when missed is once, and runs none when it is skip.",
      artifact: { package: "@amykit/plugin-schedule", entry: "dist/index.js" },
      observed: {
        assertions_run: assertions.length,
        assertions_failed: failed.length,
        node: process.version,
      },
      assertions,
    },
    null,
    2,
  )}\n`,
  "utf-8",
);

console.log(`${assertions.length - failed.length}/${assertions.length} assertions passed`);
if (failed.length > 0) {
  for (const a of failed) console.error(`FAILED ${a.type}`);
  process.exit(1);
}

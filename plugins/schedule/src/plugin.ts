import path from "node:path";
import {
  MountedOperation,
  OPERATIONS_COLLECTION,
  Operation,
  PluginContext,
  PortKind,
  defineContract,
  definePlugin,
  invoke,
  isStream,
} from "@amykit/core";
import { configSchema, readJobs } from "./config.js";
import { FileScheduleStore, Job, Schedules } from "./Schedules.js";

/** The collection the loop reads: each thing in it is asked once every turn. */
export const SCHEDULE_COLLECTION = "schedule";

const STATE_FILE = "schedules.json";

/** Calls a job's operation the way a workflow's step does, answering the refusal or nothing. */
async function call(ctx: PluginContext, job: Job): Promise<string | undefined> {
  const offered = ctx.contributions(OPERATIONS_COLLECTION).get(job.operation) as MountedOperation | undefined;
  if (!offered) return `no plugin this profile mounts offers the operation \`${job.operation}\``;
  const ran = await invoke(defineContract([offered.operation]), job.operation, job.input, {
    port: (name) => ctx.port(name as PortKind),
    plugin: offered.scope,
  });
  if (ran.kind === "output") return undefined;
  if (ran.kind === "stream") return `\`${job.operation}\` answers with a stream, and a job calls one that answers with a value`;
  return `${ran.error.code}: ${ran.error.message}`;
}

export const plugin = definePlugin<typeof configSchema>({
  name: "@amykit/plugin-schedule",
  configSchema,
  checks: [
    {
      name: "schedule state",
      run(ctx) {
        const label = "schedule state is readable";
        try {
          new FileScheduleStore(path.join(ctx.state, STATE_FILE)).read();
          return { label, ok: true };
        } catch (error) {
          return { label, ok: false, detail: `${(error as Error).message}; nothing fires until it is fixed or removed` };
        }
      },
    },
  ],
  register(registry, ctx) {
    const jobs = readJobs(ctx.config);
    const schedules = new Schedules({
      jobs,
      store: new FileScheduleStore(path.join(ctx.paths.profile ?? ctx.paths.state, STATE_FILE)),
      now: ctx.now,
      graceMs: ctx.config.graceMs,
      fire: (job) => call(ctx, job),
      // A log that cannot be written never costs a firing, as the engine's does not cost a move.
      record: (event) => {
        try {
          ctx.log?.append({ at: ctx.now().toISOString(), ...event });
        } catch {
          // The engine is what tells the operator its log is broken.
        }
      },
      report: (message) => console.error(`${ctx.now().toISOString()} ${message}`),
    });
    registry.contribute(SCHEDULE_COLLECTION, "schedule", schedules);
  },
  ready(ctx) {
    if (process.env.SF_FALSIFIER === "accept_any_operation") return;
    const offered = ctx.contributions(OPERATIONS_COLLECTION);
    const problems: string[] = [];
    for (const job of readJobs(ctx.config)) {
      const operation = (offered.get(job.operation) as MountedOperation | undefined)?.operation as Operation | undefined;
      if (!operation) problems.push(`job \`${job.name}\`: the operation \`${job.operation}\` is not mounted`);
      else if (isStream(operation)) problems.push(`job \`${job.name}\`: the operation \`${job.operation}\` answers with a stream, and a job calls one that answers with a value`);
      else if (operation.writes.length !== 1 || operation.writes[0] !== "queue") {
        problems.push(`job \`${job.name}\`: the operation \`${job.operation}\` writes ${operation.writes.length === 0 ? "nothing" : operation.writes.map((port) => `\`${port}\``).join(", ")}, and a job calls one that writes only \`queue\``);
      }
    }
    if (problems.length > 0) throw new Error(problems.join("; "));
  },
});

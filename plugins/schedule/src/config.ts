import { Cron } from "croner";
import { ConfigSchema } from "@amykit/core";
import type { Job } from "./Schedules.js";

/** What this plugin needs told to it, and nothing more. */
export const configSchema = {
  jobs: {
    type: "record",
    description:
      "the jobs, by name: `{ cron, operation, input, timezone, missed }`. `cron` is a five or six field expression, `operation` the id of a mounted operation that writes only the queue, and `input` what it is called with. A job whose `cron` or `timezone` is edited starts over: no time before the edit runs",
    default: {},
  },
  timezone: {
    type: "string",
    description: "the time zone every cron is read in, as an IANA name like `America/Sao_Paulo`; empty is the machine's own. A job's own `timezone` wins",
    default: "",
  },
  missed: {
    type: "string",
    description: "what a due time the loop was not running for becomes: `once` runs one catch-up per job and gap, folded into the first time after it that is on time, and `skip` runs none. A gap lists at most 1000 times per turn, and the line says when more followed. A job's own `missed` wins",
    default: "once",
  },
  graceMs: {
    type: "number",
    description: "how late a firing may run and still be on time rather than missed, which is one loop turn and the work it waits behind. A turn held longer than this, by a long agent run, is a gap like a sleep: under `once` the time runs late as a catch-up, under `skip` it is skipped, not delayed",
    default: 5 * 60 * 1000,
  },
} satisfies ConfigSchema;

const MISSED = ["once", "skip"] as const;
type Missed = (typeof MISSED)[number];

const isMissed = (value: unknown): value is Missed => MISSED.includes(value as Missed);

/** Whether the zone is one this machine knows; croner reads an unknown one as the machine's own. */
function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const isMapping = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isOperation = (value: unknown): value is string => typeof value === "string" && value !== "";
const isZone = (value: unknown): value is string => typeof value === "string" && knownZone(value);
/** A job's own setting, else the plugin's: absent is undefined, so a wrong value is still the job's to answer for. */
const settingOf = (own: unknown, plugin: unknown): unknown => (own === undefined ? plugin : own);

type Refuse = (setting: string, why: string) => void;

/** The cron a job names in the zone it is read in, or why it cannot be. */
function readCron(expression: unknown, timezone: unknown, refuse: Refuse): Cron | undefined {
  if (typeof expression !== "string") {
    refuse("cron", "must be a cron expression");
    return undefined;
  }
  try {
    return new Cron(expression, typeof timezone === "string" ? { timezone } : {});
  } catch (error) {
    refuse("cron", `${JSON.stringify(expression)} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** What a falsifier plants: a daily time matched on the wall clock minute by minute, so a repeated hour counts twice and a skipped one never. */
function wallClockNext(expression: string, timezone: unknown): (after: Date) => Date | null {
  const [, minute = "0", hour = "0"] = /^(\d+) (\d+) \* \* \*$/.exec(expression) ?? [];
  const wanted = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: typeof timezone === "string" ? timezone : undefined, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return (after) => {
    for (let at = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000; at < after.getTime() + 3 * 24 * 60 * 60_000; at += 60_000) {
      if (clock.format(new Date(at)) === wanted) return new Date(at);
    }
    return null;
  };
}

/** One job, or nothing and every reason it is refused pushed to `problems`. */
function readJob(name: string, given: unknown, zone: string | undefined, missed: string, problems: string[]): Job | undefined {
  if (!isMapping(given)) {
    problems.push(`job \`${name}\` must be a mapping with a \`cron\` and an \`operation\``);
    return undefined;
  }
  const refuse: Refuse = (setting, why) => problems.push(`job \`${name}\`: \`${setting}\` ${why}`);
  const timezone = settingOf(given.timezone, zone);
  const behaviour = settingOf(given.missed, missed);
  const operation = given.operation;
  if (!isOperation(operation)) refuse("operation", "must name an operation");
  if (!isMissed(behaviour)) refuse("missed", `must be "once" or "skip", not ${JSON.stringify(behaviour)}`);
  if (timezone !== undefined && !isZone(timezone)) refuse("timezone", `${JSON.stringify(timezone)} is not a time zone`);
  const cron = readCron(given.cron, timezone, refuse);
  if (!cron || !isOperation(operation) || !isMissed(behaviour)) return undefined;
  const next = process.env.SF_FALSIFIER === "dst_fires_twice" ? wallClockNext(given.cron as string, timezone) : (after: Date) => cron.nextRun(after);
  const when = isZone(timezone) ? `${given.cron as string} ${timezone}` : (given.cron as string);
  return { name, operation, input: given.input ?? {}, missed: behaviour, when, next };
}

/**
 * The jobs a profile names, each refused naming the job and the setting that
 * is wrong, so a typo is a boot refusal and not a morning that never ran.
 */
export function readJobs(config: { jobs: Record<string, unknown>; timezone?: string; missed?: string }): Job[] {
  if (process.env.SF_FALSIFIER === "accept_bad_cron") return [];
  const problems: string[] = [];
  const zone = config.timezone || undefined;
  const missed = config.missed || "once";
  if (!isMissed(missed)) problems.push(`\`missed\` must be "once" or "skip", not ${JSON.stringify(missed)}`);
  if (zone && !knownZone(zone)) problems.push(`\`timezone\` ${JSON.stringify(zone)} is not a time zone`);

  const jobs = Object.entries(config.jobs).flatMap(([name, given]) => readJob(name, given, zone, missed, problems) ?? []);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return jobs;
}

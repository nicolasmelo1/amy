import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { StatusService } from "../services/status.js";

const input = z.object({
  all: z.boolean().default(false).describe("include work that has finished"),
});

const output = z.object({
  all: z.boolean().optional().describe("whether finished work was included"),
  running: z.boolean().describe("whether the background loop is running"),
  paused: z.boolean().describe("whether the handbrake is currently pulled"),
  pid: z.number().int().optional().describe("the process id of the running loop, when running"),
  profile: z.string().optional().describe("the profile whose status was read"),
  active: z.number().int().describe("the number of active work items"),
  queued: z.number().int().describe("the number of queued work items"),
  summary: z.string().describe("a human-readable summary of the machine's status"),
  at: z.string().optional().describe("ISO timestamp when the status snapshot was captured"),
  home: z.string().optional().describe("the amy home directory"),
  workflow: z.string().optional().describe("the configured workflow spec for the profile"),
  mounted: z.boolean().optional().describe("whether the workflow mounted cleanly"),
  problems: z.array(z.string()).optional().describe("mount problems when the workflow did not mount"),
  states: z.array(z.string()).optional().describe("the workflow states"),
  waitingStates: z.array(z.string()).optional().describe("the workflow waiting states"),
  terminalStates: z.array(z.string()).optional().describe("the workflow terminal states"),
  pauseReason: z.string().optional().describe("reason the handbrake is pulled, when paused"),
  notes: z.number().int().optional().describe("number of notes in the profile inbox"),
  needsInput: z.number().int().optional().describe("number of items waiting on user input"),
  records: z.array(z.record(z.string(), z.unknown())).optional().describe("work item records for the profile"),
  queue: z
    .object({
      due: z.number().int().describe("number of queue items currently due"),
      pending: z.number().int().describe("number of pending queue items"),
      running: z.number().int().describe("number of running queue items"),
      finished: z.number().int().describe("number of finished queue items"),
    })
    .optional()
    .describe("queue counts by state"),
  phases: z.array(z.record(z.string(), z.unknown())).optional().describe("phase progress summaries"),
  loop: z
    .object({
      pid: z.number().int().describe("process id of the running background loop"),
      workflow: z.string().describe("workflow profile driven by the background loop"),
      startedAt: z.string().describe("ISO timestamp when the background loop started"),
    })
    .nullable()
    .optional()
    .describe("active background loop metadata, when running"),
  usage: z.array(z.record(z.string(), z.unknown())).optional().describe("subscription usage entries reported by mounted plugins"),
});

export const getStatus = defineOperation({
  id: "status.read",
  domain: "status",
  summary: "Show where every piece of work stands and what the queue holds",
  description: "Reports every record the profile keeps, the queue and what waits on the person. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/status" },
  cli: { words: ["status"], presentation: "status" },
  examples: [
    {
      summary: "a machine with nothing queued",
      input: { all: false },
      output: { running: false, paused: false, active: 0, queued: 0, summary: "nothing queued" },
    },
  ],
  async handler(parsed, context) {
    return await new StatusService(context).readStatus(parsed);
  },
});

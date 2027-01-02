import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkService } from "../services/work.js";

const input = z.object({
  workId: z.string().describe("the work to bring forward, such as a ticket key"),
});

const output = z.object({
  profile: z.string().optional().describe("the profile that holds this work"),
  count: z.number().int().describe("the number of matching work items"),
  items: z.array(z.string()).describe("the work item identifiers brought forward"),
  message: z.string().optional().describe("what happened to the work, in the words the command has always used"),
});

export const lookAtWork = defineOperation({
  id: "work.look",
  domain: "work",
  summary: "Look at one piece of work now, rather than when it was next due",
  description: "Brings the named work forward on the queue and releases it from an attempt ceiling. Writes the queue and the store.",
  input,
  output,
  errors: {},
  writes: ["queue", "store"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/work/look" },
  cli: { words: ["look"], positional: ["workId"], presentation: "work-look" },
  examples: [{ summary: "a call", input: { workId: "PROJ-12" }, output: { count: 1, items: ["PROJ-12"] } }],
  async handler(parsed, context) {
    return await new WorkService(context).look(parsed);
  },
});

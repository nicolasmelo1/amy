import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { DiscoveryService } from "../services/discovery.js";

const input = z.object({});

const output = z.object({
  discovered: z.number().int().describe("the number of new work items queued"),
  items: z.array(z.string()).describe("the identifiers of the newly queued work items"),
});

export const discoverWork = defineOperation({
  id: "discovery.discover",
  domain: "discovery",
  summary: "Put every piece of work the workflow can find onto the queue. `tick` does this first",
  description: "Asks the mounted workflow for the work it can find and queues what is not there yet. Writes the queue.",
  input,
  output,
  errors: {},
  writes: ["queue"],
  mount: true,
  localOnly: false,
  http: { method: "post", path: "/v1/discovery/discover" },
  cli: { words: ["discover"], hidden: true, presentation: "discover" },
  examples: [{ summary: "a call", input: {}, output: { discovered: 0, items: [] } }],
  async handler(_parsed, context) {
    return await new DiscoveryService(context).discover();
  },
});

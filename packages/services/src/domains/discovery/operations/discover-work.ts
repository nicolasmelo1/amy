import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { DiscoveryService } from "../services/discovery.js";

const input = z.object({

  });
const output = z.object({
    lines: z.array(z.string()).describe("the ids it queued, or that there was nothing new")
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
  cli: { words: ["discover"], hidden: true },
  examples: [{ summary: "a call", input: {}, output: {"lines": ["nothing new to queue"]} }],
  async handler(input, context) {
    return await new DiscoveryService(context).run<z.output<typeof output>>("discovery.discover", input as Record<string, unknown>);
  },
});

import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { WorkflowsService } from "../services/workflows.js";

const input = z.object({});

const item = z.object({
  name: z.string().describe("the profile name"),
  spec: z.string().describe("the workflow package the profile drives"),
  records: z.number().int().describe("how many records the profile holds"),
  isDefault: z.boolean().describe("whether this is the profile amy drives with no --workflow"),
  running: z.boolean().describe("whether a loop drives this profile now"),
  local: z.boolean().describe("whether the workflow is a local one rather than an installed package"),
  installed: z.boolean().describe("whether the workflow package is installed"),
  marks: z.array(z.string()).describe("the marks the listing prints beside the profile"),
});

const output = z.object({
  workflows: z.array(z.string()).describe("the workflows configured on this install"),
  items: z.array(item).optional().describe("each configured profile, with its workflow and state"),
  defaultProfile: z.string().optional().describe("the profile a command drives with no --workflow"),
  localDirectory: z.string().optional().describe("where local workflows live under this install"),
});

export const listWorkflows = defineOperation({
  id: "workflows.list",
  domain: "workflows",
  summary: "Every workflow this install can drive",
  description: "Lists each configured profile's workflow, whether it is installed, where it lives and how many records it holds. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/workflows" },
  cli: { words: ["workflow", "list"], default: true, presentation: "workflow-list" },
  examples: [{ summary: "a call", input: {}, output: { workflows: ["errand"] } }],
  async handler(_parsed, context) {
    return await new WorkflowsService(context).list();
  },
});

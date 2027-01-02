import { defineWorkflowStart } from "@amykit/core";
import { z } from "zod";
import { inputSchema } from "./input.js";
import { normalizeSettings } from "./settings.js";

/** What the host hands the start operation so it can begin the walk. */
interface SetupHost {
  runSetupWalk?(input: Record<string, unknown>): Promise<{ started: boolean }>;
}

/**
 * `amy setup`: the workflow's start operation, derived from the input it
 * declares and the word a person types (S21, S34). It runs before anything
 * mounts, so it reads the install through repositories; the host that invokes
 * it runs the walk and answers whether one was started.
 */
/** A workflow's start, carrying the words its document spells for a reader that reads the OpenAPI shape. */
const declared = defineWorkflowStart({
  words: ["setup"],
  id: "setup.start",
  domain: "setup",
  summary: "Set the machine up: the harness, the workflow, the channels, one question at a time",
  description:
    "Starts the setup workflow with every answer given as a field; a field left out is asked. " +
    "Reads the install before anything mounts, and never writes a plugin's settings as its own input.",
  input: inputSchema,
  output: z.object({ started: z.boolean().describe("whether the walk was started") }),
  positional: ["plugin"],
  placeholders: { harness: "name", workflow: "name", channels: "a,b" },
  presentation: "setup-start",
  bareRecords: ["settings"],
  handler: async (input, context) => {
    const host = (context as { host?: SetupHost }).host;
    if (!host?.runSetupWalk) throw new Error("`setup.start` is run by the host that invokes it, and none was handed");
    const settings = normalizeSettings((input as { settings?: unknown }).settings ?? {});
    return await host.runSetupWalk({ ...input, ...(Object.keys(settings).length > 0 ? { settings } : {}) });
  },
});

/**
 * The operation its plugin offers, with `x-amy-cli` beside its binding: the
 * document's spelling, read by a door that lists operations as OpenAPI says.
 */
export const setupStart = Object.assign(declared, { "x-amy-cli": { words: ["setup"], positional: [], default: false }, localOnly: true });

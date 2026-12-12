import path from "node:path";
import { NodeCommandRunner, definePlugin } from "@amykit/core";
import { contributeSkillTarget, contributeTiers, contributeUsage } from "@amykit/agent-kit";
import { ClaudeHarness, writingMode } from "./ClaudeHarness.js";
import { configSchema } from "./config.js";
import { ClaudeUsageReader } from "./usage.js";

export const plugin = definePlugin<typeof configSchema>({
  name: "@amykit/plugin-claude",
  configSchema,
  checks: [
    {
      name: "claude available",
      async run() {
        const result = await new NodeCommandRunner().run("claude", ["--version"], { timeoutMs: 30_000 });
        return { label: "claude available", ok: result.ok, detail: result.ok ? "" : (result.stderr.split("\n")[0] ?? "") };
      },
    },
  ],
  register(registry, ctx) {
    const tiers = ctx.config.models;
    // Refused here, at mount, rather than as a run that answers and edits nothing.
    const permissionMode = writingMode(ctx.config.permissionMode);
    // A watched run is ended by killing the child it is reading, so a runner
    // that cannot start one would leave a run in circles nothing can stop.
    if (ctx.config.stopInCircles && !ctx.runner.spawn) {
      throw new Error(
        "stopInCircles is on, and this command runner cannot start claude as a child to end a run: set stopInCircles false",
      );
    }

    // Contributed rather than mounted as the `agent` port: only one plugin
    // can own a port, and three harnesses that each wanted to be *the* agent
    // would refuse to mount together. The relay composes what is contributed.
    contributeTiers(registry, {
      harness: "claude",
      // The envelope carries `total_cost_usd`, and a cost the harness
      // reported beats anything a table could work out, so a missing row
      // never leaves a ceiling in money with nothing to spend against it.
      pricesItsOwnRuns: true,
      models: tiers.length > 0 ? tiers : [(ctx.config.model) || ""],
      make: (model) =>
        new ClaudeHarness(ctx.runner, {
          model: model || undefined,
          permissionMode,
          timeoutMs: ctx.config.timeoutMs,
          stopInCircles: ctx.config.stopInCircles,
        }),
    });
    // A usage read is an inspection, not a run: it gets the probe's own short
    // deadline rather than the run timeout, so a hung CLI cannot hold status.
    contributeUsage(registry, new ClaudeUsageReader(ctx.runner));
    contributeSkillTarget(registry, {
      name: "claude",
      marker: (home) => path.join(home, ".claude"),
      skills: (home) => path.join(home, ".claude", "skills"),
    });
  },
});

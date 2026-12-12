import path from "node:path";
import { NodeCommandRunner, definePlugin } from "@amykit/core";
import { contributeSkillTarget, contributeTiers, contributeUsage } from "@amykit/agent-kit";
import { AntigravityHarness } from "./AntigravityHarness.js";
import { AntigravityUsageReader } from "./usage.js";
import { configSchema } from "./config.js";

export const plugin = definePlugin<typeof configSchema>({
  name: "@amykit/plugin-antigravity",
  configSchema,
  checks: [
    {
      name: "antigravity available",
      async run() {
        const result = await new NodeCommandRunner().run("agy", ["--version"], {
          timeoutMs: 30_000,
        });
        return {
          label: "antigravity available",
          ok: result.ok,
          detail: result.ok ? result.stdout.trim() : (result.stderr.split("\n")[0] ?? ""),
        };
      },
    },
  ],
  async register(registry, ctx) {
    if (!ctx.readOnly) {
      const version = await ctx.runner.run("agy", ["--version"]);
      if (!version.ok) {
        const reported = version.stderr.trim() || version.stdout.trim() || "unknown";
        throw new Error(`agy CLI is unavailable: ${reported}`);
      }
    }

    const tiers = ctx.config.models;

    contributeTiers(registry, {
      harness: "antigravity",
      // Antigravity reports token counts, not USD cost, so a dollar ceiling
      // relies on @amykit/model-specs carrying the model row.
      pricesItsOwnRuns: false,
      models: tiers.length > 0 ? tiers : [ctx.config.model || ""],
      make: (model) =>
        new AntigravityHarness(ctx.runner, {
          model: model || undefined,
          effort: ctx.config.effort || undefined,
          timeoutMs: ctx.config.timeoutMs,
          sandbox: ctx.config.sandbox,
        }),
    });

    contributeUsage(
      registry,
      new AntigravityUsageReader(ctx.runner, {
        quotaGroup: ctx.config.quotaGroup,
      }),
    );
    contributeSkillTarget(registry, {
      name: "antigravity",
      marker: (home) => path.join(home, ".gemini", "antigravity-cli"),
      skills: (home) => path.join(home, ".gemini", "antigravity-cli", "skills"),
    });
  },
});

import path from "node:path";
import { NodeCommandRunner, definePlugin } from "@amykit/core";
import { contributeSkillTarget, contributeTiers, contributeUsage } from "@amykit/agent-kit";
import { HermesHarness } from "./HermesHarness.js";
import { configSchema } from "./config.js";
import { amySkillRoot, checkProfile, prepareProfile } from "./profile.js";
import { HermesUsageReader } from "./usage.js";

export const plugin = definePlugin<typeof configSchema>({
  name: "@amykit/plugin-hermes-agent",
  configSchema,
  setup: [
    {
      name: "hermes profile",
      run: ({ runner, settings, state }) => prepareProfile(runner, settings.profile, amySkillRoot(state)),
    },
  ],
  checks: [
    {
      name: "hermes profile",
      run: ({ settings, state }) => checkProfile(new NodeCommandRunner(), settings.profile, amySkillRoot(state)),
    },
  ],
  register(registry, ctx) {
    // A blank profile would run `-z` in the operator's own Hermes, which is
    // the one thing the setting exists to prevent.
    if (!ctx.config.profile.trim()) {
      throw new Error("`profile` is blank, which would run Hermes in the operator's own profile: name the profile amy's runs use, such as amy");
    }
    const tiers = ctx.config.models;

    contributeTiers(registry, {
      harness: "hermes",
      // Hermes writes its own account: `cost_status: "included"` for a run a
      // subscription or a local model covered, where zero is the right
      // answer rather than a missing one, and `estimated_cost_usd` for the
      // providers it prices itself. Neither needs a row here, and a local
      // model would never have one.
      pricesItsOwnRuns: true,
      models: tiers.length > 0 ? tiers : [(ctx.config.model) || ""],
      make: (model) =>
        new HermesHarness(ctx.runner, {
          model: model || undefined,
          timeoutMs: ctx.config.timeoutMs,
          profile: ctx.config.profile,
        }),
    });

    contributeUsage(
      registry,
      new HermesUsageReader(ctx.runner, {
        profile: ctx.config.profile,
        provider: ctx.config.provider,
        timeoutMs: ctx.config.timeoutMs,
      }),
    );
    contributeSkillTarget(registry, {
      name: "hermes",
      marker: (home) => path.join(home, ".hermes"),
      skills: (home) => path.join(home, ".hermes", "skills"),
    });
  },
});

---
base: 3c0cfa7ebf3af64aac2c939634e2a267993b7672
sources:
  - { id: S1, kind: code, ref: packages/cli/src/harnesses.ts, symbol: harnesses, said: "amy skills previously hardcoded claude, codex, and hermes skill directories in the CLI and did not recognize antigravity." }
  - { id: S2, kind: decision, said: "Let each harness plugin contribute its own skill target via @amykit/agent-kit so amy skills discovers skill targets from mounted plugins and recognizes Antigravity." }
  - { id: S3, kind: decision, said: "Move the delivered plans a-step-carries-its-input-and-defers.md and antigravity-plugin-in-core.md to docs/design/ and renew plans/next-steps.md." }
touches:
  - .changeset/plugin-skill-targets.md
  - docs/changelog/index.md
  - docs/concepts/mad-and-bep.md
  - docs/concepts/plugins.md
  - docs/design/a-step-carries-its-input-and-defers.md
  - docs/design/antigravity-plugin-in-core.md
  - docs/design/harness-contracts-auto-pr.md
  - docs/development/documentation.md
  - docs/manifest.json
  - docs/reference/plugins.md
  - packages/agent-kit/src/index.ts
  - packages/agent-kit/src/skills.ts
  - packages/cli/src/harnesses.ts
  - packages/cli/tests/harnesses.test.ts
  - plans/a-step-carries-its-input-and-defers.md
  - plans/antigravity-plugin-in-core.md
  - plans/harness-contracts-auto-pr.md
  - plans/next-steps.md
  - plugins/antigravity/README.md
  - plugins/antigravity/src/plugin.ts
  - plugins/claude/README.md
  - plugins/claude/src/plugin.ts
  - plugins/codex/README.md
  - plugins/codex/src/plugin.ts
  - plugins/hermes-agent/README.md
  - plugins/hermes-agent/src/plugin.ts
  - registry/agent-kit.json
  - registry/cli.json
  - registry/plugin-antigravity.json
  - registry/plugin-claude.json
  - registry/plugin-codex.json
  - registry/plugin-hermes-agent.json
criteria:
  - { id: A1, statement: "@amykit/agent-kit exports SkillTarget, SKILL_TARGET_COLLECTION, and contributeSkillTarget, and all four harness plugins (claude, codex, hermes-agent, antigravity) contribute their skill targets on register.", proof: "test:packages/cli/tests/harnesses.test.ts", sources: [S1, S2], done: true }
  - { id: A2, statement: "packages/cli/src/harnesses.ts accepts plugin-contributed skill targets and recognizes Antigravity (~/.gemini/antigravity-cli/skills) by default.", proof: "test:packages/cli/tests/harnesses.test.ts", sources: [S1, S2], done: true }
  - { id: A3, statement: "Delivered plans a-step-carries-its-input-and-defers.md and antigravity-plugin-in-core.md are moved to docs/design/ and removed from plans/next-steps.md so a-workflow-is-composed-from-what-is-mounted.md is next.", proof: "test:packages/cli/tests/plan-board.test.ts", sources: [S3], done: true }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "test:packages/cli/tests/harnesses.test.ts" }
  - { mechanism: agent-replies, answer: works, proof: "test:plugins/codex/tests/plugin.test.ts" }
  - { mechanism: attempts-and-waits, answer: n/a, why: "skill target registration does not change attempt or wait logic" }
guarantee:
  - { holds: "Harness plugins own their skill target declaration and amy skills recognizes Antigravity alongside Claude, Codex, and Hermes.", not_against: "Custom third-party harnesses that do not call contributeSkillTarget." }
failures:
  - { step: "harnesses discovery", when: "no plugins are mounted", goes_to: "fall back to the four built-in defaults (claude, codex, hermes, antigravity)" }
cut:
  - "Removing built-in fallback defaults before all CLI commands mount plugins"
exit: "All harnesses tests, plan-board checks, docs, registry, and sf check pass."
---

# Plugin-contributed skill targets and Antigravity skill discovery

Adds `contributeSkillTarget` to `@amykit/agent-kit`, wires all four harness plugins (`claude`, `codex`, `hermes-agent`, `antigravity`), updates `packages/cli/src/harnesses.ts` to accept plugin-contributed skill targets and recognize Antigravity, and moves the two delivered plans to `docs/design/`.

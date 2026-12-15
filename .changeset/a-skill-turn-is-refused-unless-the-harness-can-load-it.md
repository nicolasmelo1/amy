---
"@amykit/plugin-codex": patch
"@amykit/plugin-hermes-agent": patch
---

**A skill turn is refused unless the harness can load it.**

`HermesHarness` now refuses a skill turn before running when a different copy of the skill exists in `<cwd>/.hermes/skills/<name>/SKILL.md`, matching Hermes's project-tier precedence alongside profile-local and `skills.external_dirs` checks. When `hermes setup` cannot write `skills.external_dirs`, the failure now names the exact `hermes -p <profile> config set skills.external_dirs '...'` command to run. Contract validation for Codex and Hermes now inspects every `turn/start` input item and all one-shot CLI flags, and all seven skill-turn, setup and contract guarantees carry executable `SF_FALSIFIER` proofs.

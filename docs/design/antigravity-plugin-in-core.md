---
base: d4e9dda74d0fdc7c94e8660f9fb6a46be6883169
sources:
  - { id: S1, kind: code, ref: plugins/codex/package.json, said: "Published harness plugins live under plugins/ as @amykit/plugin-* packages in the single release group." }
  - { id: S2, kind: decision, said: "Upstream @amykit/plugin-antigravity from career-engineering into amy core so any workflow can drive the Antigravity CLI (agy) as an agent harness and usage reader." }
touches:
  - plugins/antigravity/package.json
  - plugins/antigravity/tsconfig.json
  - plugins/antigravity/README.md
  - plugins/antigravity/src/AntigravityHarness.ts
  - plugins/antigravity/src/config.ts
  - plugins/antigravity/src/index.ts
  - plugins/antigravity/src/plugin.ts
  - plugins/antigravity/src/usage.ts
  - plugins/antigravity/tests/AntigravityHarness.test.ts
  - plugins/antigravity/tests/held-to-the-contract.test.ts
  - plugins/antigravity/tests/plugin.test.ts
  - plugins/antigravity/tests/rate-limit.test.ts
  - plugins/antigravity/tests/skill-turn.test.ts
  - plugins/antigravity/tests/usage.test.ts
  - plugins/antigravity/tests/fixtures/stream-error.jsonl
  - plugins/antigravity/tests/fixtures/stream-success.jsonl
  - plugins/antigravity/tests/fixtures/usage.json
  - registry/plugin-antigravity.json
  - tsconfig.json
  - package-lock.json
  - docs/catalog/index.md
  - docs/changelog/index.md
  - docs/concepts/architecture.md
  - docs/concepts/plugins.md
  - docs/development/documentation.md
  - docs/manifest.json
  - docs/reference/plugins.md
  - .changeset/plugin-antigravity.md
  - .software-factory/locks/dependencies.lock.json
  - .software-factory/locks/factory.lock.json
  - .software-factory/catalog.lock.json
criteria:
  - { id: A1, statement: "@amykit/plugin-antigravity mounts under plugins/antigravity, contributes an antigravity harness tier and usage reader to agent-relay, and passes all 15 unit and contract tests.", proof: "test:plugins/antigravity/tests/plugin.test.ts", sources: [S1, S2], done: true }
  - { id: A2, statement: "The package builds in the workspace TypeScript project graph, passes eslint with zero warnings, and regenerates docs and registry items cleanly.", proof: "test:packages/cli/tests/registry-item.test.ts", sources: [S1, S2], done: true }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "test:plugins/antigravity/tests/plugin.test.ts" }
guarantee:
  - { holds: "Amy ships @amykit/plugin-antigravity in the core release group with full harness, usage, skill-turn, and rate-limit test coverage.", not_against: "Hosts where the agy CLI is not installed." }
failures:
  - { step: "mount", when: "agy CLI is unavailable", goes_to: "refuse to mount with the CLI error unless readOnly", criteria: [A1] }
cut:
  - "Automated contract refresh for harness CLIs (tracked in a separate PR)"
exit: "All 15 plugin-antigravity tests, workspace build, docs, registry, and sf check pass."
deviations:
  - "docs/concepts/harnesses.md: the harnesses page links the delivered note; the closure relinks it and the plan declares no page"
  - "scripts/duplication-baseline.json: the duplication ratchet drops a finding that no longer exists and no plan owns the file"
---

# Upstream @amykit/plugin-antigravity into core

Moves the Antigravity CLI (`agy`) harness plugin from `career-engineering` into `plugins/antigravity/` as a first-class `@amykit/plugin-antigravity` package in the Amy release group.

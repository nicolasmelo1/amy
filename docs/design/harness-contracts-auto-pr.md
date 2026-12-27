---
base: e190f4c25cb513508d2e47213079d66529a2c9a5
sources:
  - { id: S1, kind: code, ref: .github/workflows/contracts.yml, said: "The scheduled contracts workflow refreshes vendored API contracts and opens a PR automatically." }
  - { id: S2, kind: code, ref: plugins/codex/src/plugin.ts, said: "plugin-codex pins the compatible codex-cli minor version at mount." }
  - { id: S3, kind: decision, said: "Automate deterministic harness version pin refreshes for Codex, Claude Code, and Hermes in contracts.yml, opening a PR even when tests fail so breaking changes can be fixed manually." }
touches:
  - .github/workflows/contracts.yml
  - .changeset/codex-latest-protocol.md
  - docs/changelog/index.md
  - docs/manifest.json
  - packages/cli/src/add.ts
  - packages/cli/tests/add.test.ts
  - packages/cli/tests/assemble.test.ts
  - plugins/codex/src/plugin.ts
  - plugins/codex/tests/plugin.test.ts
  - plugins/codex/tests/usage.test.ts
  - registry/cli.json
  - registry/plugin-codex.json
  - scripts/docs/sources/packages.ts
  - scripts/refresh-harnesses.ts
  - scripts/tests/refresh-harnesses.test.ts
criteria:
  - { id: A1, statement: "scripts/refresh-harnesses.ts checks latest published releases of Codex, Claude Code, and Hermes and deterministically updates the Codex minor pin across plugin-codex and stand-in hosts without altering incompatible-version test fixtures.", proof: "test:scripts/tests/refresh-harnesses.test.ts", sources: [S2, S3], done: true }
  - { id: A2, statement: "plugins/codex is updated to codex-cli 0.177.x and passes plugin, usage, and CLI assembly tests.", proof: "test:plugins/codex/tests/plugin.test.ts", sources: [S2, S3], done: true }
  - { id: A3, statement: ".github/workflows/contracts.yml runs a harnesses refresh job that bumps pins, regenerates registry items, runs npm test with continue-on-error, and opens a PR automatically even if tests fail.", proof: "test:scripts/tests/refresh-harnesses.test.ts", sources: [S1, S3], done: true }
crosses:
  - { mechanism: mount-and-capabilities, answer: works, proof: "test:plugins/codex/tests/plugin.test.ts" }
  - { mechanism: agent-replies, answer: works, proof: "test:plugins/codex/tests/usage.test.ts" }
  - { mechanism: install-and-update, answer: works, proof: "test:packages/cli/tests/assemble.test.ts", obligations: { partial-failure: "n/a: the refresh rewrites source pins and installs nothing", rollback: "n/a: nothing is installed; a wrong pin is reverted by git", installation-consistency: "n/a: no install step or lock is touched", recovery: "n/a: the next scheduled run re-derives every pin" } }
guarantee:
  - { holds: "Codex protocol compatibility stays current with 0.177.x and future harness releases automatically open a refresh PR via contracts.yml.", not_against: "Upstream breaking protocol changes that require manual adapter fixes on the opened PR." }
failures:
  - { step: "contracts.yml harnesses job", when: "npm test fails after bumping a harness pin", goes_to: "open the refresh PR anyway with the test failure noted so a human or agent can fix it", criteria: [A3] }
cut:
  - "Antigravity CLI release polling in GitHub Actions (no public GitHub/npm release endpoint)"
exit: "refresh-harnesses tests, codex plugin tests, docs, registry, and sf check pass."
deviations:
  - "docs/concepts/harnesses.md: the harnesses page links the delivered note; the closure relinks it and the plan declares no page"
  - "scripts/duplication-baseline.json: the duplication ratchet drops a finding that no longer exists and no plan owns the file"
---

# Automated harness version refresh and Codex 0.177.x bump

Adds deterministic harness version refresh (`scripts/refresh-harnesses.ts`), bumps `@amykit/plugin-codex` to `0.177.x`, and adds an automated `harnesses` refresh job to `.github/workflows/contracts.yml`.

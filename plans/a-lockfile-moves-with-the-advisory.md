---
base: 0cb4f8fb049e91d24d62320656a61f387a9b48ba
sources:
  - { id: S1, kind: friction, said: "2026-12-01: npm run audit began failing on main and on every open pull request at once, on cross-spawn 7.0.6 (GHSA-ghv9-86vm-4v8m); the repair rewrites package-lock.json, which no plan in flight declares" }
  - { id: S2, kind: decision, said: "an advisory is repaired by moving the lockfile npm itself resolves, never by pinning over it by hand, by ignoring the finding, or by lowering the audit level. Decided 2026-12-01" }
  - { id: S3, kind: code, ref: "package.json", said: "audit is npm audit --audit-level=high, and the gate runs it as its last step" }
  - { id: S4, kind: reference, ref: ".github/workflows/software-factory.yml", said: "the factory job runs npm run audit on every pull request, so one advisory turns every branch red at the same moment" }
  - { id: S5, kind: code, ref: "package-lock.json", said: "lockfileVersion 3: every installed package is one entry under packages, with the version npm resolved, the tarball it came from and its integrity" }
  - { id: S6, kind: decision, said: "the lockfile is the one file a person reviews for a bump: the plan names it, and a test pins what npm moved. Decided 2026-12-01" }
touches:
  - package-lock.json
  - scripts/tests/lockfile.test.ts
criteria:
  - { id: A1, statement: "the lockfile resolves cross-spawn above 7.0.6, the last version GHSA-ghv9-86vm-4v8m names, and every entry still names a registry tarball with the integrity npm checked", proof: "deferred:test:scripts/tests/lockfile.test.ts", sources: [S1, S2, S3, S4, S5] }
  - { id: A2, statement: "every workspace the lockfile describes is the version its own package.json declares, so the bump moved the dependencies under the workspaces and none of the workspaces themselves", proof: "deferred:test:scripts/tests/lockfile.test.ts", sources: [S2, S3, S5, S6] }
crosses:
  - { mechanism: install-and-update, answer: works, proof: "deferred:test:scripts/tests/lockfile.test.ts" }
guarantee:
  - { holds: "an advisory at or above high is answered by the lockfile npm resolves, and the audit level never moves", not_against: "an advisory published between two runs, which no lockfile answers until npm learns of a fixed version" }
cut:
  - "auditing the dependencies of a downstream consumer: this repository audits what it ships, and each install decides for itself"
  - "pinning a transitive dependency in overrides: the version comes from npm's own resolution (S2)"
exit: "a person on main runs npm run gate, and the audit at its end is green, with no entry of the lockfile written by hand"
---
# A lockfile moves with the advisory

`npm run audit` fails on a transitive dependency whose advisory npm published
after the branches were cut, and the repair is a lockfile no plan in flight
declares. This plan is that declaration: the lockfile npm resolves, and a test
pinning what moved.

---
base: 9bd2d6d08e7285450ad6f35de6ce4ca176e41dc7
sources:
  - { id: S1, kind: code, ref: "packages/core/src/NodeCommandRunner.ts", symbol: "NodeCommandRunner", said: "spawn lays the given environment over this process's own, so a key a caller removed is put back" }
  - { id: S2, kind: decision, said: "A caller that passes a whole environment means it: the runner replaces rather than merges, and a mount check passes the environment it built. Decided 2026-12-12" }
touches:
  - packages/core/src/NodeCommandRunner.ts
  - packages/core/tests/NodeCommandRunner.test.ts
  - registry/core.json
  - scripts/duplication-baseline.json
  - docs/reference/configuration.md
  - docs/start/installation.md
  - docs/start/security.md
criteria:
  - { id: A1, statement: "a child given a complete environment sees exactly it: a key this process holds and the caller omitted is absent, and the caller's own keys are present", proof: "test:packages/core/tests/NodeCommandRunner.test.ts#environment", falsifiers: [merge_given_environment], sources: [S1, S2], done: true }
crosses:
  - { mechanism: tracker-and-host-writes, answer: n/a, why: "the runner's environment is plumbing every adapter uses; no write or claim changes" }
guarantee:
  - { holds: "a profile's child never inherits a key the environment built for it left out", not_against: "a key the caller passes in that environment, which is always kept" }
failures:
  - { step: spawn, when: "the caller passes no environment", goes_to: "the child inherits this process's environment, as before", criteria: [A1] }
exit: "The runner replaces a complete environment, so a dropped sibling key stays dropped and a mount check sees only its own profile."
---

# A runner keeps the environment it is given

An environment built for one profile was laid over the parent process's, so a
key the profile had dropped came back in the child. A caller that passes a
complete environment means it; the runner replaces rather than merges.

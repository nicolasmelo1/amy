---
---

A version pull request now passes its own gate: a `package.json` edit that only moves versions is not counted as a plan implementation, the `amy add` scenario pins the packed closure instead of asking the registry for an unpublished version, and `npm run release:version` re-runs and re-seals the proofs a version bump invalidates.

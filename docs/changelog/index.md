---
title: News
description: What shipped, and what is about to.
group: News
order: 1
---

# News

Every release, and everything written down and not released yet.

The released half comes from the releases on GitHub, cached into this repository
so that building the documentation never needs a network. The unreleased half
comes from the changesets in the working tree, which is the only one of the two
that exists before a release does.

```sh
npm run docs:changelog     # refresh the cache from GitHub
```

## Coming next

<!-- amy:generated changelog-unreleased -->

### Replace `fs-ext`'s `flock` with `@amykit/core`'s `takeLock` so installing `@amykit/cli` requires no native compiler or `node-gyp`.

`patch` · `@amykit/plugin-file-brief-store`



### A plugin's operation schema is one flat shape every door spells, refused at mount naming the plugin and the field.

`minor` · `@amykit/core`, `@amykit/services`

Operation input is a flat root object of plain fields — a `string`, `number`, `integer`, `boolean`, a `string` enum or an array of those, optional or defaulted — with one `#/$defs` reference followed; anything else is refused at boot. `packages/services/surface.yaml` names every operation and fixed view amy offers before it is built, and `packages/services/gates/the-surface-is-the-registry.ts` holds it to the contract in the same pull request that flips it to delivered.

### **A business error is proved by its own example, and the composition recipe runs**

`patch` · `@amykit/cli`, `@amykit/core`

`errors[code].example = { summary, input }` on an operation is printed by `amy contract` under `x-amy-errors` and satisfies `amy workflow check --json` for that error's outcome. The check is declarative: it reads declarations and never runs a handler, so the guides require a behaviour test for the error path. The composition recipe now covers editable source and built packages (rebuild with `npm run build`), with an executable end-to-end proof. The docs check also enforces a written-line limit that counts code and skips generated blocks, and the contributing guide lives in one place.

<!-- amy:end changelog-unreleased -->

## Released

<!-- amy:generated changelog-releases -->

No release has been cut yet. The release workflow is deliberately dormant until
somebody arms it, so this is the truth rather than a fetch that failed —
see [the release path](../development/releasing.md).

<!-- amy:end changelog-releases -->

## Per-package changelogs

Each package carries its own `CHANGELOG.md`, written by `changeset version`. The
news above is the whole workspace; a package's own file is the one to read when
you depend on exactly that package.

## How a change gets here

Every change a user would notice needs a changeset:

```sh
npm run changeset
```

Written for somebody reading it six months from now: **what changed, and why it
was wrong before.** A changelog entry that says what the diff says is one nobody
gains anything from reading.

See [Releasing](../development/releasing.md).

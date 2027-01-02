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

### `@amykit/services` exports `mountMachine`, which mounts a workflow from code with pre-instantiated ports and runs operations without `config.yaml`, and the CLI assembles profiles through it.

`minor` · `@amykit/cli`, `@amykit/services`



### Fix `spawn EINVAL` when running npm on Windows by invoking `npm-cli.js` via `process.execPath` without a shell across all CLI commands (`add`, `update`, `fork`, `workflow-add`, and plugin installs).

`patch` · `@amykit/cli`



### The command line's built-ins are operations in the services' domains, with their cli words, the surface gate green and the workflow start drawn from the workflow's own input. The command line keeps only its host commands and draws the rest from the contract, merging groups with the host's and the services', and a static rule refuses a command, a port import, an operation id or a PAUSED path where it does not belong. The contract document spells a cli binding's default, hidden flags and placeholders, the accepted set admits a workflow start's one record field, and setup's start operation reads the install before anything mounts.

`minor` · `@amykit/cli`, `@amykit/core`, `@amykit/services`, `@amykit/workflow-setup`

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

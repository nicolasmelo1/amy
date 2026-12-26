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

### **A schedule puts work on the queue: `@amykit/plugin-schedule` names jobs, each a cron and an operation that writes only the queue, and while the loop runs every due time calls its operation exactly once.**

`minor` · `@amykit/cli`, `@amykit/core`, `@amykit/plugin-schedule`

Nothing started work at a time. amy found work by polling and, with the events plans, by being told, so a Monday report waited on somebody saying it. A job now says `{ cron, operation, input }` under the plugin's block in `~/.amy/config.yaml`, and each turn of a profile's loop asks its mounted schedules before discovery, so what a firing queued is found by the same pass. It asks on the passes `discoverySkipLoops` skips discovery for too, so a due time never waits on the tracker's cadence. A job calls the operation the way its command would, and a mount refuses one that is not mounted, that streams, or that writes anything besides the queue, naming the job and the operation; an unreadable cron, an unknown time zone or a `missed` other than `once` or `skip` is refused the same way, naming the job and the setting.

Each job's last dealt-with instant is kept under the profile's state and written before anything fires, so a restart never fires a time twice and a crash loses a firing rather than repeating one. It is kept with the cron and zone it was read from, so a job somebody edits starts over instead of catching up on times it never had. A time the loop was not running for (further past than `graceMs`, five minutes unless said) is not fired on wake as if it were on time: `missed: once`, the default as launchd does it, runs one catch-up for every time missed in a gap, folded into the first time after it that is on time so a gap and that time are one firing, and `missed: skip` runs none and writes `schedule.skipped` for each. A turn held longer than that by a long agent run is a gap like a sleep: the time runs late under `once` and is skipped under `skip`. A job walks at most a thousand due times per turn, so a year asleep under a one-minute cron does not freeze the loop, and the line carries `more` when others followed. Crons run in the machine's time zone unless the plugin or the job names one, and a fixed time in a zone with daylight saving fires once on the repeated hour and once after the skipped one.

The event log takes two new kinds, `schedule.fired`, naming the job, the operation, the time it was due and the refusal its operation answered when it refused, and `schedule.skipped`, each marking `more` when the gap held more times than were listed. A firing does nothing a person could not do with the operation's own command, and it does not run while the loop is down: a laptop that is off waits for the next time.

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

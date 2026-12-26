---
title: Packages
description: What is in the box, and how a package nobody here wrote is found.
group: Packages
order: 1
---

# Packages

Everything in amy is a package. The ones below ship in this repository; anything
else is found by a keyword and a topic rather than by a list somebody curates.

## In the box

<!-- amy:generated catalog-shipped -->

| Package | Kind | What it is |  |
| :-- | :-- | :-- | :-- |
| `@amykit/workflow-setup` | workflow | Onboarding as an amy workflow: amy setup walks a fresh machine through harness, workflow and channels, one ask at a time. | [npm](https://www.npmjs.com/package/@amykit/workflow-setup) |
| `@amykit/plugin-agent-browser` | plugin | Drives a web page through agent-browser: open, snapshot, act on refs, diff, and a UI check that settles on structure, then pixels, then an agent. | [npm](https://www.npmjs.com/package/@amykit/plugin-agent-browser) |
| `@amykit/plugin-agent-desktop` | plugin | Drives a desktop app through agent-desktop: snapshot its accessibility tree and act on its refs. | [npm](https://www.npmjs.com/package/@amykit/plugin-agent-desktop) |
| `@amykit/plugin-agent-relay` | plugin | One agent made of several: swaps harness on a quota, escalates model on a failure. | [npm](https://www.npmjs.com/package/@amykit/plugin-agent-relay) |
| `@amykit/plugin-antigravity` | plugin | The Antigravity CLI (agy) as the agent, over its stream-json event stream. | [npm](https://www.npmjs.com/package/@amykit/plugin-antigravity) |
| `@amykit/plugin-claude` | plugin | The claude CLI as the agent, over its JSON envelope. | [npm](https://www.npmjs.com/package/@amykit/plugin-claude) |
| `@amykit/plugin-codex` | plugin | The codex CLI as the agent, over its JSONL event stream. | [npm](https://www.npmjs.com/package/@amykit/plugin-codex) |
| `@amykit/plugin-command` | plugin | Any command line tool, reached by a name the config allows. | [npm](https://www.npmjs.com/package/@amykit/plugin-command) |
| `@amykit/plugin-command-gate` | plugin | A gate that runs the target repository's own commands. | [npm](https://www.npmjs.com/package/@amykit/plugin-command-gate) |
| `@amykit/plugin-concurrent-engine` | plugin | Advances one work item per tick, moving every lane of a fork at once. | [npm](https://www.npmjs.com/package/@amykit/plugin-concurrent-engine) |
| `@amykit/plugin-file-brief-store` | plugin | Briefs kept as one file per item. | [npm](https://www.npmjs.com/package/@amykit/plugin-file-brief-store) |
| `@amykit/plugin-file-notes` | plugin | Friction as a directory of notes: written by hand, by a hook, or by a tick that failed. | [npm](https://www.npmjs.com/package/@amykit/plugin-file-notes) |
| `@amykit/plugin-file-queue` | plugin | A queue kept as one file per item, claimed by rename. | [npm](https://www.npmjs.com/package/@amykit/plugin-file-queue) |
| `@amykit/plugin-file-store` | plugin | Work records kept as one file per item. | [npm](https://www.npmjs.com/package/@amykit/plugin-file-store) |
| `@amykit/plugin-file-tasks` | plugin | Tasks as a directory of files: written by `amy btw`, by an editor, or by a hook. | [npm](https://www.npmjs.com/package/@amykit/plugin-file-tasks) |
| `@amykit/plugin-file-worktree` | plugin | One isolated checkout per piece of work, created or reused, pruned by retention. | [npm](https://www.npmjs.com/package/@amykit/plugin-file-worktree) |
| `@amykit/plugin-github` | plugin | GitHub as the code host, through the gh CLI. | [npm](https://www.npmjs.com/package/@amykit/plugin-github) |
| `@amykit/plugin-hermes-agent` | plugin | Hermes as the agent, over its one-shot mode and usage report. | [npm](https://www.npmjs.com/package/@amykit/plugin-hermes-agent) |
| `@amykit/plugin-linear` | plugin | Linear as the tracker, over its GraphQL API. | [npm](https://www.npmjs.com/package/@amykit/plugin-linear) |
| `@amykit/plugin-next-steps` | plugin | A next-steps table as the tracker: a row is a work item, its plan the body, read from the base branch. | [npm](https://www.npmjs.com/package/@amykit/plugin-next-steps) |
| `@amykit/plugin-notify-fanout` | plugin | Posts announcements to a mounted conversation, or fans them out through configured channels when no conversation is mounted. | [npm](https://www.npmjs.com/package/@amykit/plugin-notify-fanout) |
| `@amykit/plugin-notify-hermes` | plugin | Announcements over Hermes, which already owns the messaging credentials. | [npm](https://www.npmjs.com/package/@amykit/plugin-notify-hermes) |
| `@amykit/plugin-notify-inbox` | plugin | Announcements as a file on disk plus a desktop notification. | [npm](https://www.npmjs.com/package/@amykit/plugin-notify-inbox) |
| `@amykit/plugin-plan-check` | plugin | The quality bar for a drafted plan: the repository's own check, run in its checkout. | [npm](https://www.npmjs.com/package/@amykit/plugin-plan-check) |
| `@amykit/plugin-prove` | workflow | Proves a phase against the real system: one workflow walks the scenario each brief settled, through the operations the mounted plugins offer. | [npm](https://www.npmjs.com/package/@amykit/plugin-prove) |
| `@amykit/plugin-schedule` | plugin | Jobs on a cron that put work on the queue while the loop runs. | [npm](https://www.npmjs.com/package/@amykit/plugin-schedule) |
| `@amykit/plugin-serial-engine` | plugin | Advances one work item by one move per tick. | [npm](https://www.npmjs.com/package/@amykit/plugin-serial-engine) |
| `@amykit/plugin-slack` | plugin | A Slack thread per piece of work, over the Web API, as the conversation port. | [npm](https://www.npmjs.com/package/@amykit/plugin-slack) |
| `@amykit/plugin-telegram` | plugin | A topic per piece of work in the operator's private chat with a Telegram bot, as the conversation port. | [npm](https://www.npmjs.com/package/@amykit/plugin-telegram) |
| `@amykit/plugin-terminal` | plugin | Drives an interactive terminal program through terminal-use: run it, type, press keys, wait for text and read the screen. | [npm](https://www.npmjs.com/package/@amykit/plugin-terminal) |
| `@amykit/plugin-terminal-conversation` | plugin | The person's terminal as an amy conversation: asks post to stdout, and answers come back as a line or a number. | [npm](https://www.npmjs.com/package/@amykit/plugin-terminal-conversation) |
| `@amykit/workflow-composition` | workflow | The composition example: a resume is classified, rewritten, drafted and approved, and the bindings its steps declare are generated into TypeScript. | [npm](https://www.npmjs.com/package/@amykit/workflow-composition) |
| `@amykit/workflow-errand` | workflow | Something said in passing becomes work: capture it, do it, say what happened. | [npm](https://www.npmjs.com/package/@amykit/workflow-errand) |
| `@amykit/workflow-feature-grooming` | workflow | Feature grooming against read-only base-branch source snapshots. | [npm](https://www.npmjs.com/package/@amykit/workflow-feature-grooming) |
| `@amykit/workflow-look-check` | workflow | The look-check workflow: a page is compared with its design, and the pixel difference it reports is classified before the look ships. | [npm](https://www.npmjs.com/package/@amykit/workflow-look-check) |
| `@amykit/workflow-note-to-plan` | workflow | The note-to-plan workflow: friction becomes a plan in the repository it is about. | [npm](https://www.npmjs.com/package/@amykit/workflow-note-to-plan) |
| `@amykit/workflow-pull-request` | workflow | A workflow other workflows call: open a pull request for a branch, through whichever code host is mounted. | [npm](https://www.npmjs.com/package/@amykit/workflow-pull-request) |
| `@amykit/workflow-ticket-to-qa` | workflow | The ticket-to-QA workflow: its states, its typed port contracts, and a pure plan(). | [npm](https://www.npmjs.com/package/@amykit/workflow-ticket-to-qa) |

<!-- amy:end catalog-shipped -->

## Everything else

There is no central index, and that is deliberate. A curated list here would be
stale the day somebody publishes, and a package would have to ask permission to
exist.

So discovery is a keyword on npm and a topic on GitHub:

| Where | Query |
| :-- | :-- |
| **npm** | packages with the `amy-plugin` keyword |
| **GitHub** | repositories with the `amy-plugin` topic |

```sh
npm search keywords:amy-plugin
gh search repos --topic amy-plugin
```

Anything either query returns is installable the same way everything else is.
`amy add` installs it, mounts it and checks the machine still boots:

```sh
amy add <package>
```

A profile can also name it among its own `plugins` in `~/.amy/config.yaml`:

```yaml
workflows:
  ticket-to-qa:
    plugins: ["@acme/plugin-jira", "…"]
```

Nothing is installed until something is asked for:
[nothing is installed by default](../design/nothing-is-installed-by-default.md).

## Installing one is a trust decision

A plugin resolves by name at run time and runs in-process with everything else.
Installing one is the same decision as installing any npm package, and being
listed by a keyword is not an endorsement by anybody.

The things worth looking at before you mount one: what port it claims, what it
reads from the environment, and whether it reaches the world through
`CommandRunner`. A plugin doing its own `child_process` is not wrong, but it is
outside the boundary everything else here is tested at.

## Getting yours listed

Add the keyword and the topic. That is all; see
[Publishing a package](publishing-a-package.md).

---
title: CLI
description: Every command the host declares, with its arguments, options and defaults, read out of the command itself.
group: Reference
order: 1
---

# CLI reference

Everything on this page is read out of the CLI's own declaration on every build.
If it is here, the command has it.

These are the host's commands, the ones every install has. A mounted package
brings more: an operation it declares with `cli` words is a command too, such
as `amy prove record`, `amy note` or `amy btw`. They are listed by `amy --help`
on the install that mounts them, marked with the package that brings them, and
in that package's README. Why: [a plugin brings its own commands](../design/a-plugin-brings-its-own-commands.md),
declared as [operations, not commands](../design/a-plugin-brings-operations-not-commands.md).

```sh
amy [--workflow <name>] <command> [options]
```

## Global options

<!-- amy:generated cli-global -->

| Option | What it does |
| :-- | :-- |
| `--workflow <name>` | which workflow to drive, by the name the config gives it |

<!-- amy:end cli-global -->

`--workflow` goes **before** the command and chooses which profile it drives.
With nothing named, `defaultWorkflow` wins, and then the first profile declared.
See [Workflows and profiles](../start/workflows-and-profiles.md).

## Every command

<!-- amy:generated cli-index -->

| Command | What it does |
| :-- | :-- |
| [`amy add`](#amy-add) | Add a workflow or a plugin: install it, mount it, and check the machine boots |
| [`amy brief`](#amy-brief) | The current statement of a feature, the sections its workflow asks for, and whether it is ready |
| [`amy brief check`](#amy-brief-check) | Judge a brief against every phase's declared sections and check; exits non-zero while anything is refused |
| [`amy brief sections`](#amy-brief-sections) | The sections the workflow's brief asks for, in the order grooming asks them, and which phase asks each |
| [`amy brief show`](#amy-brief-show) | The current statement of a feature, as the workflow keeps it |
| [`amy brief write`](#amy-brief-write) | Answer one section of a brief through the brief port, replacing what it said before |
| [`amy budget`](#amy-budget) | What the agents have spent, and how close that is to the ceiling |
| [`amy config`](#amy-config) | What this machine would read, if it mounted |
| [`amy config explain [plugin]`](#amy-config-explain [plugin]) | Every setting the machine and its mounted plugins carry, with its type, default and why |
| [`amy contract`](#amy-contract) | This install's whole contract, amy's services and every mounted plugin's operations, as an OpenAPI document |
| [`amy doctor`](#amy-doctor) | Check everything the machine depends on before it touches a ticket |
| [`amy look`](#amy-look) | Look at one piece of work now, rather than when it was next due |
| [`amy plugin`](#amy-plugin) | What is mounted, and what is not |
| [`amy plugin list`](#amy-plugin-list) | The plugins this install mounts, and what they assembled into |
| [`amy queue`](#amy-queue) | Inspect and tidy the queue |
| [`amy queue prune`](#amy-queue-prune) | Delete finished queue items past their retention |
| [`amy queue recover`](#amy-queue-recover) | Return items abandoned by a dead worker |
| [`amy remove`](#amy-remove) | Remove a workflow profile or a plugin, refusing what the machine would not survive |
| [`amy run`](#amy-run) | Keep advancing until nothing is due |
| [`amy setup`](#amy-setup) | Set the machine up: the harness, the workflow, the channels, one question at a time |
| [`amy skills`](#amy-skills) | Install amy's skills into ~/.amy/skills and the harnesses on this machine |
| [`amy start`](#amy-start) | Start the loop under the machine's supervisor, which keeps it running |
| [`amy status`](#amy-status) | Show where every piece of work stands and what the queue holds |
| [`amy stop`](#amy-stop) | Stop the background loop; --all pulls the machine's handbrake |
| [`amy tick`](#amy-tick) | Advance one piece of work by one move, discovering first |
| [`amy update`](#amy-update) | Move this install forward: both roots, refusing to leave the machine half-updated |
| [`amy workflow`](#amy-workflow) | What this install can drive, and what it keeps |
| [`amy workflow add`](#amy-workflow-add) | Copy a workflow into one of your own, to call it there as code you own |
| [`amy workflow check`](#amy-workflow-check) | Drive a workflow's walkthrough, or check its composition with --json |
| [`amy workflow export`](#amy-workflow-export) | Print a workflow's shape, which renders wherever Mermaid does; the shape itself is edited in workflow.mmd |
| [`amy workflow list`](#amy-workflow-list) | Every workflow this install can drive |
| [`amy workflow new`](#amy-workflow-new) | Write an editable workflow under ~/.amy/workflows |

<!-- amy:end cli-index -->

## Commands in detail

<!-- amy:generated cli-commands -->

### `amy add`

Add a workflow or a plugin: install it, mount it, and check the machine boots

```sh
amy add [options] <spec>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<spec>` | yes | a package name, a URL, a git URL, or a path |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--fork` |  | take the package's source as a fork this profile owns, instead of the config's `add` |
| `--package` |  | install the published package, instead of the config's `add` |
| `--to <dir>` |  | the directory the fork goes into, instead of the config's `forks` |

### `amy brief`

The current statement of a feature, the sections its workflow asks for, and whether it is ready

```sh
amy brief
```

### `amy brief check`

Judge a brief against every phase's declared sections and check; exits non-zero while anything is refused

```sh
amy brief check [options] <id>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<id>` | yes | the brief id, as the workflow named it |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--json` |  | the refusals and the next section to ask, as data |

### `amy brief sections`

The sections the workflow's brief asks for, in the order grooming asks them, and which phase asks each

```sh
amy brief sections [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--json` |  | the same list as data, for an agent grooming the brief |

### `amy brief show`

The current statement of a feature, as the workflow keeps it

```sh
amy brief show [options] <id>
```

Runs when `amy brief` is given no subcommand.

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<id>` | yes | the brief id, as the workflow named it |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--json` |  | the same snapshot as data, for something else to render |

### `amy brief write`

Answer one section of a brief through the brief port, replacing what it said before

```sh
amy brief write [options] <id> <section> [body]
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<id>` | yes | the brief id, as the workflow named it |
| `<section>` | yes | a section the workflow's brief declares |
| `[body]` | no | the answer; read from standard input when omitted or `-` |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--from <file>` |  | read the answer from a file, which is how a body with newlines is written without a shell |
| `--explains <ids>` |  | the work ids the brief explains, comma-separated; kept from the stored brief when omitted |

### `amy budget`

What the agents have spent, and how close that is to the ceiling

```sh
amy budget
```

### `amy config`

What this machine would read, if it mounted

```sh
amy config
```

### `amy config explain [plugin]`

Every setting the machine and its mounted plugins carry, with its type, default and why

```sh
amy config explain [plugin]
```

### `amy contract`

This install's whole contract, amy's services and every mounted plugin's operations, as an OpenAPI document

```sh
amy contract [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--check` |  | say whether the contract builds, and refuse one that does not |

### `amy doctor`

Check everything the machine depends on before it touches a ticket

```sh
amy doctor
```

### `amy look`

Look at one piece of work now, rather than when it was next due

```sh
amy look <workId>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<workId>` | yes | the work to bring forward, such as a ticket key |

### `amy plugin`

What is mounted, and what is not

```sh
amy plugin
```

### `amy plugin list`

The plugins this install mounts, and what they assembled into

```sh
amy plugin list
```

### `amy queue`

Inspect and tidy the queue

```sh
amy queue
```

### `amy queue prune`

Delete finished queue items past their retention

```sh
amy queue prune [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--days <n>` |  | override the configured retention |

### `amy queue recover`

Return items abandoned by a dead worker

```sh
amy queue recover
```

### `amy remove`

Remove a workflow profile or a plugin, refusing what the machine would not survive

```sh
amy remove [options] <spec>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<spec>` | yes | the profile, or the package name the config carries |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--keep-state` |  | keep the profile's records and queue |
| `--yes` |  | delete the profile's state without asking |

### `amy run`

Keep advancing until nothing is due

```sh
amy run [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--max <n>` | `100` | stop after this many moves |

### `amy setup`

Set the machine up: the harness, the workflow, the channels, one question at a time

```sh
amy setup [options] [plugin]
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `[plugin]` | no | configure this one plugin, and skip the machine's questions |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--harness <name>` |  | answer the harness ask before it is asked |
| `--workflow <name>` |  | answer the workflow ask; `none` sets up no workflow |
| `--channels <a,b>` |  | answer the channels ask, by name, comma-separated |

### `amy skills`

Install amy's skills into ~/.amy/skills and the harnesses on this machine

```sh
amy skills [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--all` |  | every harness found, without asking |
| `--harness <name>` |  | one harness by name, without asking |
| `--dir <path>` |  | a directory, for a harness this does not know |
| `--recorded` |  | rewrite into amy's own root and the harnesses `amy skills` wrote to before, and nothing else |

### `amy start`

Start the loop under the machine's supervisor, which keeps it running

```sh
amy start [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--every <seconds>` | `60` | how long to wait after finding nothing to do |
| `--detached` |  | start it detached instead: nothing brings it back if it stops |

### `amy status`

Show where every piece of work stands and what the queue holds

```sh
amy status [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--json` |  | the same thing as data, for something else to render |
| `--all` |  | include work that has finished |

### `amy stop`

Stop the background loop; --all pulls the machine's handbrake

```sh
amy stop [options]
```

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--all` |  | end every loop and run in flight, and start nothing until `amy start` |

### `amy tick`

Advance one piece of work by one move, discovering first

```sh
amy tick
```

### `amy update`

Move this install forward: both roots, refusing to leave the machine half-updated

```sh
amy update [options] [package]
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `[package]` | no | one package to update, by the name the root's manifest carries |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--check` |  | name every package that would move, and to what, without moving anything |
| `--repair` |  | test the profiles and release an installation that may have moved |

### `amy workflow`

What this install can drive, and what it keeps

```sh
amy workflow
```

### `amy workflow add`

Copy a workflow into one of your own, to call it there as code you own

```sh
amy workflow add <spec>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<spec>` | yes | a package amy installed, or a path to a workflow's directory or entry |

### `amy workflow check`

Drive a workflow's walkthrough, or check its composition with --json

```sh
amy workflow check [options] <name>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<name>` | yes | the configured workflow to check |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--json` |  | check the composition instead of walking the lifecycle: mounted bindings, contracts and outcome coverage, with stable codes; custom states are not walked |

### `amy workflow export`

Print a workflow's shape, which renders wherever Mermaid does; the shape itself is edited in workflow.mmd

```sh
amy workflow export [options] <name>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<name>` | yes | the configured workflow to export |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--work <id>` |  | mark the state this piece of work is in |
| `--expand` |  | draw each call as the workflow it calls, for reading; with --work, mark the work at every depth |
| `--yaml` |  | print the shape as data, read-only, beside the ports its declaration needs |
| `--json` |  | print the composition a patch reads: the diagram, the managed bindings, the opaque states and the revision |

### `amy workflow list`

Every workflow this install can drive

```sh
amy workflow list
```

Runs when `amy workflow` is given no subcommand.

### `amy workflow new`

Write an editable workflow under ~/.amy/workflows

```sh
amy workflow new [options] <name>
```

| Argument | Required | What it is |
| :-- | :-- | :-- |
| `<name>` | yes | one directory name, such as oncall |

| Option | Default | What it does |
| :-- | :-- | :-- |
| `--from <file>` |  | a Mermaid stateDiagram-v2 to copy in as the workflow's shape, every decision a stub |

<!-- amy:end cli-commands -->

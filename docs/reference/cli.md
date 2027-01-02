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
| [`amy remove`](#amy-remove) | Remove a workflow profile or a plugin, refusing what the machine would not survive |
| [`amy workflow`](#amy-workflow) | What this install can drive, and what it keeps |
| [`amy workflow export`](#amy-workflow-export) | Print a workflow's shape, which renders wherever Mermaid does; the shape itself is edited in workflow.mmd |

<!-- amy:end cli-index -->

## Commands in detail

<!-- amy:generated cli-commands -->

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

### `amy workflow`

What this install can drive, and what it keeps

```sh
amy workflow
```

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

<!-- amy:end cli-commands -->

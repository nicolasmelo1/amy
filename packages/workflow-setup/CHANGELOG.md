# @amykit/workflow-setup

## 0.13.0

### Minor Changes

- b8e4622: The command line's built-ins are operations in the services' domains, with their cli words, the surface gate green and the workflow start drawn from the workflow's own input. The command line keeps only its host commands and draws the rest from the contract, merging groups with the host's and the services', and a static rule refuses a command, a port import, an operation id or a PAUSED path where it does not belong. The contract document spells a cli binding's default, hidden flags and placeholders, the accepted set admits a workflow start's one record field, and setup's start operation reads the install before anything mounts.

### Patch Changes

- Updated dependencies [b8e4622]
  - @amykit/core@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [d4dfd2c]
- Updated dependencies [d4d7565]
  - @amykit/core@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [cb05525]
- Updated dependencies [fee222d]
- Updated dependencies [d08ba32]
- Updated dependencies [54046d3]
- Updated dependencies [265315f]
- Updated dependencies [d4e9dda]
  - @amykit/core@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [579483d]
- Updated dependencies [82a0e7f]
- Updated dependencies [11f18a8]
- Updated dependencies [8d51be2]
- Updated dependencies [579483d]
  - @amykit/core@0.10.0

## 0.9.0

### Patch Changes

- 1198a21: **The gate notices code nothing reaches, and code written twice.** `tsc` now
  runs with `noUnusedLocals` and `noUnusedParameters`, and the gate reads both
  detectors through one step: `knip --production`, where a test no longer counts
  as a caller, and `jscpd` over packages, plugins and examples. What the tree
  already carried is frozen by name in a ratchet with a date it comes due, so the
  next unused export or copied block fails instead of joining the pile. The
  unused parameters and the one unread private field this change exposed are
  gone.
- Updated dependencies [e7a5a2e]
- Updated dependencies [a169c23]
- Updated dependencies [96edd4a]
- Updated dependencies [fde989b]
- Updated dependencies [1198a21]
- Updated dependencies [1232657]
- Updated dependencies [f4282ca]
- Updated dependencies [fde989b]
  - @amykit/core@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [a41a17f]
- Updated dependencies [9a9ac0a]
- Updated dependencies [3a8cc7a]
  - @amykit/core@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies [e79dea1]
  - @amykit/core@0.7.1

## 0.7.0

### Minor Changes

- 79a3fbd: **Setup is a workflow.**
  
  `amy init` wrote a template and left the person to it. `amy setup` asks, one
  question at a time, and is itself an amy workflow drawn in Mermaid: which
  harness should do the work (the ones detected on this machine offered first),
  which workflow it should drive, which channels should reach you — installing
  only what was chosen, asking each chosen plugin's settings one field at a
  time with the value the machine already holds offered as the default, and
  checking what it configured before it says it is done. `amy setup <plugin>`
  goes straight to configuring that one plugin. With no terminal to answer an
  ask, the walk stops on the question and prints the flag that answers it, so a
  pipeline can say it all at once. The old `amy init` is gone, alias included, and
  `amy setup <workflow>` writes the workflow's own files — the ticket workflow's
  roster — into the profiles that mount it. The terminal it asks in ships as
  `@amykit/plugin-terminal-conversation`, so the window can draw the same asks
  later with no change to the workflow.

### Patch Changes

- 09cb74f: The docs describe the contract that exists. Every README is rewritten against the code: a plugin's README lists the ports, actions, operations, commands, events and environment its package registers, and opens with `amy.about`, a new field in its package.json saying when to use it.
- Updated dependencies [b761f29]
- Updated dependencies [3b540fa]
- Updated dependencies [cea9b94]
- Updated dependencies [2c7324c]
- Updated dependencies [1ad01d3]
- Updated dependencies [4a55287]
- Updated dependencies [91f6caf]
- Updated dependencies [ac4faca]
- Updated dependencies [ebae48c]
- Updated dependencies [2b4deec]
- Updated dependencies [989f399]
- Updated dependencies [7d2dd00]
- Updated dependencies [da95fc7]
- Updated dependencies [b83a214]
- Updated dependencies [65ebf9f]
- Updated dependencies [8b21570]
- Updated dependencies [d85dacd]
- Updated dependencies [c7cd07a]
- Updated dependencies [bb67d1f]
- Updated dependencies [ec32d67]
- Updated dependencies [b266baf]
- Updated dependencies [f062bea]
- Updated dependencies [3649573]
- Updated dependencies [f4069bb]
- Updated dependencies [09cb74f]
- Updated dependencies [f9b65f6]
- Updated dependencies [37504c1]
- Updated dependencies [2363da5]
- Updated dependencies [0ef3ae3]
- Updated dependencies [0815efb]
  - @amykit/core@0.7.0

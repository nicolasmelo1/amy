# @amykit/services

## 0.13.0

### Minor Changes

- c9164ea: `@amykit/services` exports `mountMachine`, which mounts a workflow from code with pre-instantiated ports and runs operations without `config.yaml`, and the CLI assembles profiles through it.
- b8e4622: The command line's built-ins are operations in the services' domains, with their cli words, the surface gate green and the workflow start drawn from the workflow's own input. The command line keeps only its host commands and draws the rest from the contract, merging groups with the host's and the services', and a static rule refuses a command, a port import, an operation id or a PAUSED path where it does not belong. The contract document spells a cli binding's default, hidden flags and placeholders, the accepted set admits a workflow start's one record field, and setup's start operation reads the install before anything mounts.

### Patch Changes

- Updated dependencies [b8e4622]
  - @amykit/core@0.13.0

## 0.12.0

### Minor Changes

- d4dfd2c: A plugin's operation schema is one flat shape every door spells, refused at mount naming the plugin and the field.
  
  Operation input is a flat root object of plain fields — a `string`, `number`, `integer`, `boolean`, a `string` enum or an array of those, optional or defaulted — with one `#/$defs` reference followed; anything else is refused at boot. `packages/services/surface.yaml` names every operation and fixed view amy offers before it is built, and `packages/services/gates/the-surface-is-the-registry.ts` holds it to the contract in the same pull request that flips it to delivered.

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

- bb67d1f: An operation is declared once, and every door will run it the same way.
  
  `defineOperation` in `@amykit/core` declares one operation: its id and domain,
  its summary and description, its input and output (or the named events it
  streams), the errors it can return, its examples, whether it is local-only,
  what it writes, and how HTTP and the command line reach it. Input, output and
  events are any schema implementing Standard Schema and Standard JSON Schema —
  Zod 4.2+, ArkType, Valibot — whose interfaces the core copies, so the core
  still installs no dependency. `invoke(contract, id, input, context)` is the one
  road every door takes: it validates the input before the handler and the
  output after it, answers a declared error as itself, and answers a throw, an
  undeclared code or an output the schema refuses as `amy.internal`, naming the
  operation. `contractDocument` writes the contract as OpenAPI 3.1.
  
  `@amykit/services` is the new home of amy's own domains. It ships none yet:
  `npm run build` writes its empty `openapi.json`, and five rules hold every
  domain to come — a domain keeps its layout and reads no other, only a
  repository reaches a port, no database or filesystem bypasses the ports, every
  operation and property is documented, every declared error is produced by a
  test, and the document only breaks when `API_MAJOR` is raised (checked with
  oasdiff, which `./scripts/setup-dev.sh` now installs).
  
  Before, amy's rules lived inside 2844 lines of command-line handlers, so a
  server or an SDK would have had to call into the CLI or copy it.

### Patch Changes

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

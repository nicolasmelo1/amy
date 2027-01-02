# @amykit/plugin-antigravity

## 0.13.0

### Patch Changes

- Updated dependencies [b8e4622]
  - @amykit/core@0.13.0
  - @amykit/agent-kit@0.13.0
  - @amykit/model-specs@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [d4dfd2c]
- Updated dependencies [d4d7565]
  - @amykit/core@0.12.0
  - @amykit/agent-kit@0.12.0
  - @amykit/model-specs@0.12.0

## 0.11.0

### Minor Changes

- e190f4c: Upstream `@amykit/plugin-antigravity` to drive the Antigravity CLI (`agy`) as an Amy agent harness and usage reader.

### Patch Changes

- fee222d: **A run handed tools is held to them.**
  
  `AskContext.tools` names the tools a step may use. Claude runs it under `dontAsk` with `--allowedTools` naming those tools and `Read`, `Grep` and `Glob`; under a read-only step it runs in `plan` naming only the readers. Codex, hermes-agent and antigravity refuse the run before it starts. The harness conformance suite asks every harness for such a run and passes it only when its own CLI was held to every tool given and to nothing beside the readers, or when it refused before starting a process.
  
  An empty list, or one whose names are all blank, is no list: the run is unchanged.
- fbffe02: Allow harness plugins to contribute their skill target via `contributeSkillTarget` / `SKILL_TARGET_COLLECTION` and add Antigravity skill target discovery to `amy skills`.
- Updated dependencies [cb05525]
- Updated dependencies [fee222d]
- Updated dependencies [d08ba32]
- Updated dependencies [54046d3]
- Updated dependencies [fbffe02]
- Updated dependencies [265315f]
- Updated dependencies [d4e9dda]
  - @amykit/core@0.11.0
  - @amykit/agent-kit@0.11.0
  - @amykit/model-specs@0.11.0

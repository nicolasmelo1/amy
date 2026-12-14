---
"@amykit/core": minor
"@amykit/agent-kit": minor
"@amykit/plugin-claude": patch
"@amykit/plugin-codex": patch
"@amykit/plugin-hermes-agent": patch
"@amykit/plugin-antigravity": patch
---

**A run handed tools is held to them.**

`AskContext.tools` names the tools a step may use. Claude runs it under `dontAsk` with `--allowedTools` naming those tools and `Read`, `Grep` and `Glob`; under a read-only step it runs in `plan` naming only the readers. Codex, hermes-agent and antigravity refuse the run before it starts. The harness conformance suite asks every harness for such a run and passes it only when its own CLI was held to every tool given and to nothing beside the readers, or when it refused before starting a process.

An empty list, or one whose names are all blank, is no list: the run is unchanged.

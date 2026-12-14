---
base: a638956756cff0786c29d281043074132cb32f49
sources:
  - { id: S1, kind: friction, said: "2026-11-19: a private project's discussion step may run one read-only command and nothing else; the prompt asked the agent to keep to it, and under acceptEdits the CLI let it run any other" }
  - { id: S2, kind: code, ref: "packages/core/src/ports/Harness.ts", symbol: "AskContext", said: "a run can be marked readOnly, which a harness enforces through its own sandbox or refuses; nothing names which tools a run may use" }
  - { id: S3, kind: code, ref: "plugins/claude/src/ClaudeHarness.ts", symbol: "ClaudeHarness", said: "a run goes under --permission-mode plan when readOnly, otherwise the configured permissionMode, acceptEdits by default; no --allowedTools is ever passed" }
  - { id: S4, kind: reference, ref: "https://code.claude.com/docs/en/permission-modes", said: "under dontAsk every tool not pre-approved is denied rather than asked about; acceptEdits allows edits and common filesystem commands" }
  - { id: S5, kind: reference, ref: "https://code.claude.com/docs/en/cli-reference", said: "--allowedTools names the tools that run without asking, Bash(<prefix>:*) included" }
  - { id: S6, kind: code, ref: "plugins/codex/src/CodexHarness.ts", symbol: "CodexHarness", said: "a codex thread is started with sandbox read-only or workspace-write and approvalPolicy never; the app-server is given no list of allowed tools" }
  - { id: S7, kind: code, ref: "plugins/hermes-agent/src/HermesHarness.ts", symbol: "ask", said: "hermes -z runs with approvals bypassed and is handed no tool list; a readOnly run is refused before it starts so the relay hands it to a harness that can enforce it" }
  - { id: S8, kind: code, ref: "plugins/antigravity/src/AntigravityHarness.ts", symbol: "AntigravityHarness", said: "agy runs under --mode plan or --mode auto --dangerously-skip-permissions and has no flag to hold a run to a list of tools" }
  - { id: S9, kind: decision, said: "AskContext gains tools, a list of tool names; a harness that can hold a run to them does, and one that cannot (codex, hermes-agent, antigravity) refuses before starting. Decided 2026-11-19, updated 2026-12-13" }
  - { id: S10, kind: decision, said: "claude holds a run handed tools with --permission-mode dontAsk --allowedTools naming Read, Grep, Glob and each tool; with readOnly it runs under plan with --allowedTools naming only Read, Grep, Glob. Decided 2026-11-19, updated 2026-12-13" }
touches:
  - packages/core/src/ports/Harness.ts
  - packages/agent-kit/src/harness-conformance.ts
  - packages/agent-kit/tests/harness-conformance.test.ts
  - plugins/claude/src/ClaudeHarness.ts
  - plugins/claude/tests/ClaudeHarness.test.ts
  - plugins/codex/src/CodexHarness.ts
  - plugins/codex/tests/CodexHarness.test.ts
  - plugins/hermes-agent/src/HermesHarness.ts
  - plugins/hermes-agent/tests/HermesHarness.test.ts
  - plugins/antigravity/src/AntigravityHarness.ts
  - plugins/antigravity/tests/AntigravityHarness.test.ts
  - docs/concepts/harnesses.md
  - docs/reference/configuration.md
  - docs/reference/plugins.md
  - docs/start/installation.md
  - plugins/claude/README.md
  - plugins/codex/README.md
  - plugins/hermes-agent/README.md
  - plugins/antigravity/README.md
  - registry/core.json
  - registry/agent-kit.json
  - registry/plugin-claude.json
  - registry/plugin-codex.json
  - registry/plugin-hermes-agent.json
  - registry/plugin-antigravity.json
criteria:
  - { id: A1, statement: "a claude run handed tools runs under --permission-mode dontAsk with --allowedTools naming Read, Grep, Glob and every tool given, whatever permissionMode is configured; a run handed none is unchanged", proof: "test:plugins/claude/tests/ClaudeHarness.test.ts#tools_dont_ask", falsifiers: [claude_ignores_tools_flag], sources: [S1, S3, S4, S5, S10], done: true }
  - { id: A2, statement: "a claude run handed both tools and readOnly runs under --permission-mode plan with --allowedTools naming only Read, Grep and Glob, and no tool that writes", proof: "test:plugins/claude/tests/ClaudeHarness.test.ts#tools_with_read_only", falsifiers: [claude_passes_writing_tools_under_read_only], sources: [S3, S9, S10], done: true }
  - { id: A3, statement: "a codex run handed tools is refused before any process starts, spending nothing and saying the harness cannot hold a run to a tool list, so a relay hands the step to the next rung", proof: "test:plugins/codex/tests/CodexHarness.test.ts#codex_refuses_tools", falsifiers: [codex_runs_when_handed_tools], sources: [S6, S9], done: true }
  - { id: A4, statement: "a hermes-agent run handed tools is refused before any process starts, spending nothing and saying the harness cannot hold a run to a tool list, so a relay hands the step to the next rung", proof: "test:plugins/hermes-agent/tests/HermesHarness.test.ts#hermes_refuses_tools", falsifiers: [hermes_runs_when_handed_tools], sources: [S7, S9], done: true }
  - { id: A5, statement: "an antigravity run handed tools is refused before any process starts, spending nothing and saying the harness cannot hold a run to a tool list, so a relay hands the step to the next rung", proof: "test:plugins/antigravity/tests/AntigravityHarness.test.ts#antigravity_refuses_tools", falsifiers: [antigravity_runs_when_handed_tools], sources: [S8, S9], done: true }
  - { id: A6, statement: "the conformance suite holds a tools run to its list, no wider: every tool named and no tool outside them and Read, Grep and Glob, or a refusal with no process started", proof: "test:packages/agent-kit/tests/harness-conformance.test.ts#conformance_tools", falsifiers: [conformance_skips_tools_probe, conformance_accepts_extra_tools, conformance_trusts_the_refusal_message], sources: [S2, S9], done: true }
  - { id: A7, statement: "an empty tools list, or one with a blank name, is read as no list so the run is unchanged on claude, codex, hermes-agent and antigravity", proof: "test:packages/agent-kit/tests/harness-conformance.test.ts#blank_tools_unchanged", falsifiers: [treat_empty_tools_as_restricted], sources: [S2, S9], done: true }
crosses:
  - { mechanism: agent-replies, answer: works, proof: "deferred:A3, A4, A5; a refused run reads as failed before starting, the same reply readOnly's refusal gives" }
  - { mechanism: attempts-and-waits, answer: works, proof: "deferred:A3, A4, A5; a run refused before starting spends nothing and lets the relay hand off to the next rung", obligations: { retry: "A3, A4, A5", deferral: "n/a: refusing a tools list never parks or defers the work item", budget: "A3, A4, A5", not-a-try: "n/a: harness refusal is a rung failure, not an engine wait or rate-limit deferral" } }
  - { mechanism: tracker-and-host-writes, answer: n/a, why: "only the Harness port gains a field; no tracker or code host write changes" }
guarantee:
  - { holds: "a run handed tools uses no tool outside them and the three readers, or does not run", not_against: "a tool the CLI itself runs with no permission check, which no flag amy passes can stop" }
failures:
  - { step: ask, when: "a run handed tools reaches codex, hermes-agent or antigravity", goes_to: "refused before it starts, and the relay asks the next rung", criteria: [A3, A4, A5] }
  - { step: ask, when: "every rung refuses", goes_to: "the step fails as a ladder with no rung left does today", criteria: [A3, A4, A5, A6] }
cut:
  - "mapping a tool list onto codex's sandbox, a hermes toolset or antigravity's mode: refused until the CLI can name single tools; a coarser sandbox is not the list the step asked for"
exit: "a step that names its tools runs on claude held to them, and is refused on codex, hermes-agent and antigravity before it starts"
---

# A run handed tools is held to them

A step that may run one command and nothing else only asked nicely, in its
prompt. The harness port gains a tool list: Claude holds a run to it with
`dontAsk` and `--allowedTools` (or `plan` with the three readers when also
`readOnly`), and harnesses that cannot refuse the run before it starts.

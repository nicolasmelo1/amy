---
base: efbb41e3ae41053c3be3121f376bf03784eddbb8
sources:
  - { id: S1, kind: code, ref: "plugins/codex/src/CodexHarness.ts", symbol: "StdioCodexAppServer", said: "codex isolates HOME and CODEX_HOME, checks SKILL.md frontmatter, and sends a canonical skill input on turn/start, without SF_FALSIFIER hooks holding those guarantees" }
  - { id: S2, kind: code, ref: "plugins/hermes-agent/src/HermesHarness.ts", symbol: "HermesHarness", said: "hermes reports unknown_skill and checks profile-local copies and external_dirs, but does not check project-tier .hermes/skills copies and has no SF_FALSIFIER hooks" }
  - { id: S3, kind: code, ref: "plugins/hermes-agent/src/profile.ts", symbol: "prepareProfile", said: "prepareProfile preserves existing skills.external_dirs and checkProfile matches exact entries, but a failed skills.external_dirs write does not name the command and has no test" }
  - { id: S4, kind: reference, ref: "https://developers.openai.com/codex/skills", said: "codex reads a skill as a directory holding SKILL.md with YAML frontmatter from its user roots, $HOME/.agents/skills and $CODEX_HOME/skills" }
  - { id: S5, kind: reference, ref: "https://hermes-agent.nousresearch.com/docs/user-guide/features/skills", said: "hermes resolves -s by tier: project, then the profile's own skills, then skills.external_dirs; a same-named higher-tier copy wins" }
  - { id: S6, kind: code, ref: "packages/test-fixtures/src/contracts/codex.ts", symbol: "assertValidCodexRequest", said: "the turn/start input loop returns after the first item instead of breaking, so subsequent UserInput items are never validated" }
  - { id: S7, kind: code, ref: "packages/test-fixtures/contracts/manifest.json", said: "codex 0.166.0 app-server schemas and hermes v0.23.0 CLI help are vendored on main; the harness doubles must be held to them" }
  - { id: S8, kind: decision, said: "Decided 2026-12-15: hermes project-tier refusal checks only <cwd>/.hermes/skills/<name>/SKILL.md when canonical path differs; setup names setting and command on write failure; every criterion has a selector and SF_FALSIFIER, with no packages/core changes" }
  - { id: S9, kind: code, ref: "packages/test-fixtures/src/contracts/hermes.ts", symbol: "assertValidHermesInvocation", said: "flagsIn does not strip trailing commas after argparse metavariables like PROMPT, and MODEL,, so one-shot -z and -m arguments are rejected as positionals" }
touches:
  - packages/test-fixtures/src/contracts/codex.ts
  - packages/test-fixtures/src/contracts/hermes.ts
  - plugins/codex/src/CodexHarness.ts
  - plugins/codex/tests/skill-turn.test.ts
  - plugins/codex/tests/held-to-the-contract.test.ts
  - plugins/hermes-agent/src/HermesHarness.ts
  - plugins/hermes-agent/src/profile.ts
  - plugins/hermes-agent/tests/skill-turn.test.ts
  - plugins/hermes-agent/tests/skill-root.test.ts
  - plugins/hermes-agent/tests/held-to-the-contract.test.ts
  - registry/plugin-codex.json
  - registry/plugin-hermes-agent.json
  - docs/concepts/harnesses.md
criteria:
  - { id: A1, statement: "a codex skill turn sees only the lent skill, hides operator skills, and sends its canonical SKILL.md in an explicit turn/start skill input", proof: "test:plugins/codex/tests/skill-turn.test.ts#codex_skill_isolation", boundary: unit, falsifiers: [codex_leaks_operator_home, codex_omits_skill_input], sources: [S1, S4, S8], done: true }
  - { id: A2, statement: "codex refuses a skill turn before starting when SKILL.md is missing or lacks YAML frontmatter", proof: "test:plugins/codex/tests/skill-turn.test.ts#codex_skill_refusal", boundary: unit, falsifiers: [codex_skips_skill_validation], sources: [S1, S4, S8], done: true }
  - { id: A3, statement: "hermes reports unknown_skill as a failed run naming the skill and amy skills", proof: "test:plugins/hermes-agent/tests/skill-turn.test.ts#hermes_unknown_skill", boundary: unit, falsifiers: [hermes_ignores_unknown_skill], sources: [S2, S5, S8], done: true }
  - { id: A4, statement: "hermes refuses before running when a different copy exists in <cwd>/.hermes/skills or the profile's own skills, or when the lent directory is in no profile external_dirs root", proof: "test:plugins/hermes-agent/tests/skill-turn.test.ts#hermes_skill_refusal", boundary: unit, falsifiers: [hermes_skips_project_shadow_check, hermes_skips_profile_shadow_check, hermes_skips_external_dirs_check], sources: [S2, S5, S8], done: true }
  - { id: A5, statement: "hermes setup keeps existing skills.external_dirs beside amy's root, fails naming skills.external_dirs and the exact config set command when unwritable, and the doctor accepts only an exact entry", proof: "test:plugins/hermes-agent/tests/skill-root.test.ts#hermes_skill_root_setup_and_doctor", boundary: unit, falsifiers: [hermes_setup_skips_existing_profile, hermes_setup_drops_existing_dirs, hermes_setup_omits_command_on_write_error, hermes_doctor_matches_prefix], sources: [S3, S5, S8], done: true }
  - { id: A6, statement: "codex sends only requests accepted by the vendored app-server protocol, and assertValidCodexRequest validates every item in turn/start input", proof: "test:plugins/codex/tests/held-to-the-contract.test.ts#codex_held_to_contract", boundary: unit, falsifiers: [codex_sends_invalid_turn_input], sources: [S1, S6, S7, S8], done: true }
  - { id: A7, statement: "hermes skill turns, setup and doctor invoke only commands and flags accepted by the vendored CLI help", proof: "test:plugins/hermes-agent/tests/held-to-the-contract.test.ts#hermes_held_to_contract", boundary: unit, falsifiers: [hermes_sends_invalid_skill_flag], sources: [S2, S3, S7, S8, S9], done: true }
crosses:
  - { mechanism: agent-replies, answer: works, proof: "A3" }
  - { mechanism: profiles-and-state, answer: n/a, why: "touches only hermes profile config via its CLI, never amy's profile or daemon state files" }
  - { mechanism: attempts-and-waits, answer: n/a, why: "a refused turn never runs, so the ladder still climbs on a real failure" }
  - { mechanism: config, answer: n/a, why: "skills.external_dirs is hermes's own setting; amy's config schema does not change" }
  - { mechanism: tracker-and-host-writes, answer: n/a, why: "a harness reads a skill; nothing is written to a tracker or a host" }
guarantee:
  - { holds: "a turn addressed to a skill runs with that skill on codex and hermes, or is refused before it runs", not_against: "a third-party harness plugin that sets lendsSkill and ignores AskContext.skill, or non-.hermes project skill directories" }
  - { holds: "the codex run sees only the skill lent for the turn, and every turn/start input item is validated against the vendored protocol", not_against: "hermes, which sees every skill in amy's root through external_dirs and is told by -s which one to load" }
failures:
  - { step: ask, when: "codex or hermes cannot load the lent SKILL.md or a higher-tier copy would win", goes_to: "the turn fails before starting, naming the skill and why", criteria: [A2, A4] }
  - { step: setup, when: "skills.external_dirs cannot be written", goes_to: "setup fails and the profile check stays red, both naming skills.external_dirs and the config set command", criteria: [A5] }
cut:
  - "lending a skill to a third-party harness plugin: its own plan"
  - "non-.hermes project skill directories in HermesHarness: kept out to avoid inventing cross-harness scanning"
  - "a schema validator generated from the vendored codex schemas: the request shapes amy sends are checked by hand"
exit: "all seven skill-turn, setup and contract proofs pass with every declared SF_FALSIFIER rejected, and docs/concepts/harnesses.md links this design note"
---
# A skill turn is refused unless the harness can load it

The initial implementation landed in PR #228, leaving four gaps: `assertValidCodexRequest` returns after the first `turn/start` input item, `HermesHarness` does not refuse a shadowing `<cwd>/.hermes/skills/<name>` copy, `prepareProfile` omits the exact command when `skills.external_dirs` cannot be written, and none of the seven guarantees carry `#SELECTOR` + `SF_FALSIFIER` proofs or a link in `docs/concepts/harnesses.md`. This regrooming pins the remaining fixes and proof obligations to current `main` with no changes in `packages/core`.

---
base: 49961629a2f1bd61db223e49440f08042290c017
sources:
  - { id: S1, kind: friction, said: "2026-12-06: /action papers \"llm agents\" works only with a local commit adding papers to CHAT_COMMANDS, though the workflow's operation already spells cli: { words: [papers] }" }
  - { id: S2, kind: code, ref: "packages/cli/src/chat-action.ts", symbol: "CHAT_COMMANDS", said: "the chat's /action runs only this fixed list, whose own comment says it becomes the command line's operations when that row lands" }
  - { id: S3, kind: code, ref: "packages/cli/src/operations/commands.ts", symbol: "register", said: "a mounted operation with cli words already runs as `amy <words>`, its positional fields arguments and the rest flags; runOne's `amy --workflow <w> <argv>` reaches it unchanged" }
  - { id: S4, kind: reference, ref: "docs/design/an-operation-is-a-step.md", said: "an operation is a contract a mounted plugin offers by id; what a machine can do is what it mounted" }
  - { id: S5, kind: decision, said: "a fixed command wins over an operation spelled the same, so a plugin cannot change what `/action stop` or `/action config apply` does; decided 2026-12-07" }
  - { id: S6, kind: decision, said: "the maintainer's review of pull request #288: profiles spelling one operation id apart (papers, research) run the chat's command in the right profile or are refused; a real plugin, /action and an effect prove the offer" }
  - { id: S7, kind: decision, said: "the maintainer's second review of pull request #288: compare the syntax the command line registers, whether a flag repeats included and flag order left out, so incompatible parsers are refused and equivalent ones taken" }
touches:
  - packages/cli/src/chat-action.ts
  - packages/cli/src/operations/argv.ts
  - packages/cli/src/index.ts
  - packages/cli/src/plugin-commands.ts
  - packages/cli/tests/chat-action.test.ts
  - packages/cli/tests/plugin-commands.test.ts
  - packages/cli/tests/chat-runs-a-mounted-operation.test.ts
  - docs/guides/the-chat.md
  - registry/cli.json
  - package-lock.json
criteria:
  - { id: A1, statement: "a mounted operation that spells cli words is offered to /action and runs as `amy <words> <args>`", proof: "test:packages/cli/tests/chat-action.test.ts#mounted_operation_is_offered", falsifiers: [offer_no_operations], sources: [S1, S3], done: true }
  - { id: A2, statement: "an operation that is not mounted is not offered: the turn naming it is refused by name and nothing runs", proof: "test:packages/cli/tests/chat-action.test.ts#unmounted_operation_is_refused", falsifiers: [offer_unmounted], sources: [S4], done: true }
  - { id: A3, statement: "a fixed command wins over an operation spelled the same: one spec, the fixed one", proof: "test:packages/cli/tests/chat-action.test.ts#fixed_command_wins", falsifiers: [operation_replaces_fixed], sources: [S2, S5], done: true }
  - { id: A4, statement: "an operation's positional fields are its args and its other input fields are the flags the CLI spells, a boolean with its --no- form", proof: "test:packages/cli/tests/chat-action.test.ts#chat_spells_as_the_command_line", falsifiers: [drop_boolean_negation], sources: [S3], done: true }
  - { id: A5, statement: "two profiles registering different command syntax for one operation id (words, arguments, flags, whether a flag takes a value or repeats) are refused at load, naming both; the same flags declared in another order are taken", proof: "test:packages/cli/tests/plugin-commands.test.ts#one_syntax_per_operation", falsifiers: [accept_spelled_apart, ignore_flag_repetition, keep_flag_order], sources: [S3, S6, S7], done: true }
  - { id: A6, statement: "/action in the chat runs a mounted workflow's operation through the built command line and leaves the operation's effect: the loop's chat reader offers what its profile mounted, not the fixed list alone", proof: "test:packages/cli/tests/chat-runs-a-mounted-operation.test.ts#chat_runs_a_mounted_operation", falsifiers: [chat_reader_fixed_only], sources: [S1, S6], done: true }
crosses:
  - { mechanism: mount-and-capabilities, answer: n/a, why: "the chat reads the operations a machine already mounted and runs them through the command line; nothing is mounted, claimed or dispatched differently" }
guarantee:
  - { holds: "the chat offers a command only if it is on the fixed list or a mounted operation spells it", not_against: "what that operation does once run, which is the operation's own contract" }
  - { holds: "a fixed command is never replaced by an operation spelled the same", not_against: "an operation spelling words the fixed list does not" }
  - { holds: "a profile's chat never offers a command the command line spells otherwise for that profile: such a composition is refused when amy loads", not_against: "an operation every profile spells alike, and a profile that mounts the package alone" }
failures:
  - { step: offering, when: "a loop's workflow did not mount, so no operation is mounted", goes_to: "the chat offers the fixed list alone and still takes /action", criteria: [A2] }
  - { step: loading, when: "two profiles mount one package and spell one operation id as different commands", goes_to: "amy refuses to start, naming the id, the two profiles and the two spellings", criteria: [A5] }
cut:
  - "running an operation in the loop instead of as amy: refused; the command line already dispatches it, and runOne stays as it is"
  - "an operation spelling a name the fixed list holds: refused by dropping it from the offer (S5), not by an error at mount"
exit: "`/action papers \"llm agents\"` runs the workflow's papers operation with no local edit to CHAT_COMMANDS"
---
# The chat runs what is mounted

The chat's `/action` runs a fixed list of commands, though a mounted plugin or workflow already brings commands of its own. A person had to add theirs to the list by hand; the chat offers what the machine mounted, beside the list.

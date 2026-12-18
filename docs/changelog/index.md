---
title: News
description: What shipped, and what is about to.
group: News
order: 1
---

# News

Every release, and everything written down and not released yet.

The released half comes from the releases on GitHub, cached into this repository
so that building the documentation never needs a network. The unreleased half
comes from the changesets in the working tree, which is the only one of the two
that exists before a release does.

```sh
npm run docs:changelog     # refresh the cache from GitHub
```

## Coming next

<!-- amy:generated changelog-unreleased -->

### **A diagram is written as it is read: the core gains `writeDiagram`, and `amy workflow export --yaml` prints the shape as data.**

`minor` · `@amykit/cli`, `@amykit/core`

`writeDiagram` turns a `Diagram` back into Mermaid for the subset the reader accepts, drawing each line where it stood: a state keeps the place the first line naming it gave it, an arrow the edit added is drawn after the last transition, and a state the edit removed takes its lines with it. Every line amy does not read — front matter, comments, `classDef`, `styles`, accessibility descriptions, classes of somebody else's and notes — is carried from the text the diagram was read from, as it stood: a note is prose whole, body and all, whatever Mermaid syntax it quotes. It refuses, naming it, a state name the subset could not draw, a reserved word, a duplicated state, a class naming a state no line draws, a diagram with nowhere for the work to end, a description carrying a double quote or a newline, a label on two lines, labelled empty or with a space at either edge, and fork metadata its transitions do not draw — so an editor never writes a file the reader would refuse, or one it would read back as a different diagram. `about.ports` now prints the ports the declaration needs, not only the ones a catalogued action runs on, so a workflow that only reads through a port shows it. The printed view exists only as that output: no file is written, `workflow.mmd` stays the only authored topology, and `export --yaml` prints states with their labels and classes, the initial and terminal states, every transition with its prose label or the event it names, calls, forks and an `about` block of the workflow's name, ports, phases and brief sections.

### Complete acceptance proofs, production falsifier hooks, and delivery for the singleton update and daemon stop contract (`a-failed-update-does-not-hold-the-daemon`).

`patch` · `@amykit/cli`



### **A run handed tools is held to them.**

`minor` · `@amykit/agent-kit`, `@amykit/core`, `@amykit/plugin-antigravity`, `@amykit/plugin-claude`, `@amykit/plugin-codex`, `@amykit/plugin-hermes-agent`

`AskContext.tools` names the tools a step may use. Claude runs it under `dontAsk` with `--allowedTools` naming those tools and `Read`, `Grep` and `Glob`; under a read-only step it runs in `plan` naming only the readers. Codex, hermes-agent and antigravity refuse the run before it starts. The harness conformance suite asks every harness for such a run and passes it only when its own CLI was held to every tool given and to nothing beside the readers, or when it refused before starting a process.

An empty list, or one whose names are all blank, is no list: the run is unchanged.

### **A runner keeps the environment it is given.**

`patch` · `@amykit/core`

`NodeCommandRunner` no longer lays a caller's environment over this process's own.
A caller that builds a whole environment for a child means it: a key it left out
stays out, instead of arriving from the process that spawned the child, and only a
caller that passes none inherits this process's environment. This is what keeps one
profile's child from seeing a sibling's keys.

### **A skill turn is refused unless the harness can load it.**

`patch` · `@amykit/plugin-codex`, `@amykit/plugin-hermes-agent`

`HermesHarness` now refuses a skill turn before running when a different copy of the skill exists in `<cwd>/.hermes/skills/<name>/SKILL.md`, matching Hermes's project-tier precedence alongside profile-local and `skills.external_dirs` checks. When `hermes setup` cannot write `skills.external_dirs`, the failure now names the exact `hermes -p <profile> config set skills.external_dirs '...'` command to run. Contract validation for Codex and Hermes now inspects every `turn/start` input item and all one-shot CLI flags, and all seven skill-turn, setup and contract guarantees carry executable `SF_FALSIFIER` proofs.

### A workflow can be composed from the operations a mount offers, and a patch publishes the pair.

`minor` · `@amykit/cli`, `@amykit/core`, `@amykit/workflow-testkit`

`amy contract` now names each operation's contract fingerprint and marks the ones a profile does
not mount as unusable, `amy workflow export --json` projects the diagram, the managed bindings,
the handwritten states and a revision digest, `amy workflow patch` previews a revision-bound edit
and writes `workflow.mmd` with a generated `bindings.generated.ts` as one recoverable step under a
composition lock that rechecks the revision and reports any restore failure, and
`amy workflow check --json` reports the outcomes nothing proves. Composition lived in three
commands that each knew a different shape of the same workflow; a binding written against a moved
contract was only refused at mount, after the edit had already landed.

### Update Codex CLI protocol compatibility pin to `0.177.x` and add automated harness refresh job in `.github/workflows/contracts.yml`.

`patch` · `@amykit/plugin-codex`



### **The daemon looks at the world on a cadence it owns, and a discovery that runs out of time is one failed pass rather than the end of the loop.**

`minor` · `@amykit/cli`

A new host setting, `discoverySkipLoops`, says how many busy or idle work passes the daemon skips discovery for between two looks at the world: it looks on its first work pass and then again after that many, the shipped default looks on its first pass and every few after it, and zero looks on every pass. It is not a clock — a pass that finds nothing and a pass that moves work both spend the same skip — so nothing waits on elapsed time and there is no second scheduler, timer or persisted counter. The count belongs to the loop that is running: it starts with the process, so a restart looks on its first pass again, two loops on two machines never move each other's count, and an iteration that did no work — paused, chat-only, or a workflow that has not mounted — spends none of it. Every work pass still advances the queue exactly once, `amy tick` and `amy run` look before every move they make whatever the setting says, and the loop still waits its configured idle interval after an idle or stopped pass; a pass that skipped its look reports no missed host, and a look that reached its deadline reports it once and then waits its cadence like any other. The setting is read from the real loader: a whole number of passes or nothing, refused by name rather than defaulted or coerced when it is a quoted number, a fraction, a negative, a ceiling, a list or a mapping, with a profile's own file overriding the machine's for that profile alone. A config file `amy add` creates carries the setting with the words that explain it, and a file the operator already has is left as it was. The loop's error boundary is named rather than inlined: a turn that rejects with the recoverable deadline is said, waited on for exactly one idle interval and tried again, while an error outside that class — and a tick that rejects after a missed discovery — still reaches the caller.

### Preserve the shared daemon PID file for `after-daemon` when unqualified `amy stop` runs with a pending update, remove retired per-profile update exports and duplicated CLI helpers, and wait without a 10s ceiling in `after-daemon`.

`patch` · `@amykit/cli`



### Make the macOS LaunchAgent process type configurable per workflow profile with `macos.processType`. Set it to `Standard` for a profile that runs time-sensitive subprocesses.

`patch` · `@amykit/cli`



### Upstream `@amykit/plugin-antigravity` to drive the Antigravity CLI (`agy`) as an Amy agent harness and usage reader.

`minor` · `@amykit/plugin-antigravity`



### Allow harness plugins to contribute their skill target via `contributeSkillTarget` / `SKILL_TARGET_COLLECTION` and add Antigravity skill target discovery to `amy skills`.

`minor` · `@amykit/agent-kit`, `@amykit/cli`, `@amykit/plugin-antigravity`, `@amykit/plugin-claude`, `@amykit/plugin-codex`, `@amykit/plugin-hermes-agent`



### Test the step-folding guarantees where they are declared.

`patch` · `@amykit/core`, `@amykit/plugin-concurrent-engine`

A hook that reports an outcome the bound step also declares can neither establish
nor overwrite that step's result, and three concurrent lanes keep the folds of the
lanes beside a lane whose outcome cannot be folded.

### Support `NotATry` deferral in `foldStep()`, optional static `input` on `step()`, and explicit `anywhere` interrupt edges in `destinationsOf()`.

`patch` · `@amykit/core`



### Document proof selectors, falsifiers, proof boundaries, and mechanism obligations in the `amy-groom` skill so grooming specifies executable verification contracts before implementation.

`patch` · `@amykit/cli`



### The chat's `/action` runs what the machine mounted, not only a fixed list. Every mounted operation that spells `cli` words is a command an answer may name, its positional fields the arguments and its other input fields the flags the command line takes, so a workflow's `papers` operation runs from `/action papers "llm agents"` without a local edit to `CHAT_COMMANDS`. Before, a plugin's command was refused from the chat as "not a command amy runs" although `amy papers` ran it. A built-in command still wins over an operation spelled the same, and an operation nothing mounted is not offered.

`minor` · `@amykit/cli`



### Teach the workflow skill to prefer operation bindings and action steps before handwritten decisions, and to test each outcome against the Mermaid diagram.

`patch` · `@amykit/cli`

<!-- amy:end changelog-unreleased -->

## Released

<!-- amy:generated changelog-releases -->

No release has been cut yet. The release workflow is deliberately dormant until
somebody arms it, so this is the truth rather than a fetch that failed —
see [the release path](../development/releasing.md).

<!-- amy:end changelog-releases -->

## Per-package changelogs

Each package carries its own `CHANGELOG.md`, written by `changeset version`. The
news above is the whole workspace; a package's own file is the one to read when
you depend on exactly that package.

## How a change gets here

Every change a user would notice needs a changeset:

```sh
npm run changeset
```

Written for somebody reading it six months from now: **what changed, and why it
was wrong before.** A changelog entry that says what the diff says is one nobody
gains anything from reading.

See [Releasing](../development/releasing.md).

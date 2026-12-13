# Contributing to amy

## Before your first change

```sh
git clone https://github.com/nicolasmelo1/amy && cd amy
./scripts/setup-dev.sh
```

That is the whole setup, on a machine that has never seen this repository. It
installs the dependencies, `sf` at the version this repository locked and the
`oasdiff` the contract check needs, enables the git hooks, and builds. It is
safe to run again, which is the fastest way to find out what a machine is
missing. It needs [rust](https://rustup.rs) to build `sf`, and it will say so
rather than guess. `bun` is optional: only `npm run e2e` needs it.

The one thing worth knowing before you touch anything: **`sf` is not
optional.** It is the tool that turns this repository's rules into checks that
fail, and `npm run gate` runs it. The setup script installs it; by hand it is:

```sh
cargo install --git https://github.com/nicolasmelo1/software-factory --tag v0.4.4 --locked
```

That version is not a suggestion. The catalog ships inside the binary, so a
different `sf` enforces a different set of rules, and the mismatch is
invisible on the machine that has the newer one and red in CI. It is written
in `.software-factory/catalog.lock.json`, everything that installs `sf` is
checked against it by `npm run check:toolchain`, and the setup script reads it
rather than keeping a copy.

Then:

```sh
npm test          # the unit tests
```

If that is green, everything below is optional reading until you need it.

## The hooks

`./scripts/setup-dev.sh` points `core.hooksPath` at [`.githooks`](.githooks),
and `npm ci` does too, so a clone that installs is a clone with them on. Git
will not enable a hook out of a checkout on its own: that is a security
property rather than an oversight, and the reason this needs saying at all.

| Hook | What it runs | Cost |
| :-- | :-- | :-- |
| `pre-commit` | staged diff, build, typecheck, toolchain, docs, plans, private-reference, config, release, lint, `sf verify`, `sf check` | static and architectural checks |
| `pre-push` | `npm run gate`, which is what CI runs | the whole gate |

This repository is public and some of the work behind it is not. The
private-reference check refuses a denied name in any file, tracked or new,
and reports where without spelling the word; the names are digests, and a
short one is denied as a whole word. Why: [a short private name is a whole
word](docs/design/a-short-private-name-is-a-whole-word.md).

The RED proof and its evidence can be committed with the normal hook enabled
when the static and architectural checks pass. RED should fail by assertion;
write a type-correct proof where possible. The full test suite runs at
pre-push, not on every intermediate commit. Plan checks, including independent
RED reproduction where required, still run at pre-commit.

`pre-commit` reads the working tree rather than the staged content, so a
deliberately partial commit is checked loosely. `pre-push` has the last word.

## What has to be green

```sh
npm run gate      # build, typecheck, the repository checks, docs, coverage, lint, duplication, audit, sf check, sf verify
npm run e2e       # every scenario, driving the installed command; minutes, and needs bun
```

`npm run gate` is what CI runs, minus the scenarios. The pre-push hook runs
it on the final change before publication; do not run it a second time just
before the same push. Run it manually if you need to diagnose a failure.

Some of it is worth understanding rather than obeying:

- **`npm run typecheck`** covers the *tests*, which `npm run build` does not:
  the build compiles `src` only, and vitest strips types without checking
  them. Without this step a test can reference a field that does not exist and
  stay green.
- **`npm run check:duplication`** runs both detectors the gate keeps wired:
  `knip --production`, which reports an export or a file nothing outside a test
  reaches, and `jscpd`, which reports a block copied into another file.
  What the repository already carries is frozen by name in
  `scripts/duplication-baseline.json`, with a date it comes due; anything the
  detectors report that the file does not name fails, and a frozen finding that
  is gone is dropped from it. A copy is fixed by folding it into one helper,
  not by raising a threshold. Why, and what the ratchet holds:
  [code is written once and reached](docs/design/code-is-written-once-and-reached.md),
  and the baseline cannot grow from a change:
  [the ratchet cannot grow](docs/design/the-ratchet-cannot-grow.md).
  CI's build job runs the same step, for the same reason:
  [the build job runs the ratchet](docs/design/the-build-job-runs-the-ratchet.md).
- **`nothing-is-lost`** proves that nothing a process writes is lost to
  another and that no call waits forever: notes and tasks written at one
  instant, a look beside an engine's save, one bot behind a stale lock, a call
  to a server that never answers, and a pass of `amy run` over work sitting in the world.
  Why each fix exists, and the falsifier that replants it:
  [nothing is lost and nothing waits forever](docs/design/nothing-is-lost-and-nothing-waits-forever.md).
- **`every-claim-and-path-agrees`** proves that one claim about a piece of work
  names one path: a stale daemon update is recovered once, a tree's meta is
  never read half-written, a long Slack post arrives whole, `AMY_HOME` means
  the same to the Windows launcher and to `amy stop`, and the doctor and the
  manager read one workspace parser. Why each fix exists, and the falsifier
  that replants it:
  [every claim and every path agrees](docs/design/every-claim-and-path-agrees.md).
  A failed scheduled update after a clean rollback no longer holds a healthy
  daemon: [a failed update does not hold the daemon](docs/design/a-failed-update-does-not-hold-the-daemon.md).
- **`briefOf`** resolves the brief a unit is worked against: the one its
  project groomed under the unit's own id first, the tracker's parent
  `briefId` after. The GROOMED gate, `amy brief` and every ticket step read
  that one brief. Why: [a ticket reads the brief its project
  judged](docs/design/a-ticket-reads-the-brief-its-project-judged.md).
- **`npm run docs:check`** fails when the code moved and the generated half of
  the documentation did not, and when the written half breaks a prose rule (a
  hand-written count, a listed phrase, a page over its limit). Run
  `npm run docs:generate` and commit the result. Nobody writes a reference
  table here by hand; see
  [`docs/development/documentation.md`](docs/development/documentation.md).
- **`sf verify`** proves every enabled rule *fires*, by running it against a
  deliberately broken fixture. A rule that cannot fail is a rule that is
  lying, and this is what stops one existing.

## The gates, and the thing that will surprise you

Each **gate** pins a claim to a scenario that proves it, with the evidence
sealed by digest; [The gate](docs/development/the-gate.md) lists them and
counts them. A gate lists *activation paths*; touching one of
them makes its evidence stale, and `sf check` goes red until the scenario runs
again:

```
✗ critical L3.GATE_HAS_FRESH_EVIDENCE
    the implementation changed since gate `ticket-to-qa` was proven
```

That is not a bug: the proof was about code that no longer exists. Re-run and
re-seal:

```sh
./.software-factory/evidence/ticket-to-qa-scenario.sh
sf seal ticket-to-qa
```

Never hand-edit a digest. If the scenario cannot pass, the finding is the
product's behaviour, not the gate's.

## The one architectural rule

**The core knows no workflow and no plugin.** `packages/core` owns the
catalogue of actions and the contracts; a workflow composes them. There is a
local rule that fails the build on `from "@amykit/workflow-*"` or
`from "@amykit/plugin-*"` anywhere under `packages/core/src`, because this is the
invariant the whole plugin model rests on and it is one import away from being
lost.

Everything else follows from it:

```text
packages/core            contracts, the action catalogue, the registry
packages/workflow-testkit  the conformance kit a workflow's own suite runs
examples/workflow-*      the workflows amy ships: what happens next, and how.
                         Examples of what can be built, never needed to run
plugins/*                adapters. Depend on core, and on a workflow only for
                         the port types that workflow declares
packages/cli             the command. Nothing depends on it
```

Every package, with what it is, is in [Architecture](docs/concepts/architecture.md).

More follow from it, each a local rule that fails the build, all from
[an agent only answers](docs/design/an-agent-only-answers.md):

- **The agent port is `ask`.** A step (triage, implement, a review) is built
  on `ask` in the workflow, or with a helper from `agent-kit`. Never as a new
  method on the port.
- **An agent never touches git.** It answers. The workflow decides when the
  work is committed and when it is pushed.
- **Only the tracker speaks of tickets.** A port that is not the tracker takes
  what it needs (a workplace is `{ repo, workId }`), not a `Ticket`.
- **The core names no product and words nothing a person reads.** Linear,
  GitHub, Slack and Claude are plugins; titles and messages are the workflow's.

A run that repeats a call whose answer does not move is ended where the
repetition shows, by the harness reading its own stream: [a run that goes in
circles stops](docs/design/a-run-that-goes-in-circles-stops.md).

In the chat, only the message a person marked with `/action` lets the harness
change anything: every other turn is an ask, asked read-only, and each action is
one `chat.action` event naming where it ran and what it changed. Why the turn
writes under the harness's own writing mode rather than an amy sandbox: [an
action acts](docs/design/an-action-acts.md).

When one of these rules fires, its message says why the rule exists. Read it
before changing the code, and never loosen the rule to get past it: the rule
files are hash-locked, so loosening one shows up in the diff.

The ladder that spends a stronger model is the other half of it: a step's reply
is judged where the step is written, a round that comes back is counted by where
it came back from, and every threshold is in `config.yaml`. Why the judging and
the counting are separate: [a step escalates by where its work came back from](docs/design/a-step-escalates-by-where-its-work-came-back-from.md).
What the delivered contract was repaired to hold, and the regressions that say
so: [the escalation repair proves what it says](docs/design/the-escalation-repair-proves-what-it-says.md).

A **workflow** is a diagram, its decisions and its actions: `workflow.mmd`, the Mermaid diagram that says
*where* work can go and is the only place its states are written; `decide`, one
pure decision per drawn state that says *where it goes next*; and `actions`,
which say *how* it is done in the world. One `defineWorkflow` call joins them,
and a workflow with no diagram beside it does not mount. If you find yourself
wanting to `await` something inside a decision, the thing you want belongs in
an action. Purity is what lets a whole lifecycle be driven in a test in
milliseconds. Why it is one declaration:
[a workflow is one declaration](docs/design/a-workflow-is-one-declaration.md).
A hook may act in a step's state, before the bound action or after its result is
saved, and neither of those looks owes the step's outcome:
[a step folds only its own action](docs/design/a-step-folds-only-its-own-action.md).

Writing one is [Write a workflow](docs/guides/write-a-workflow.md), or
`/amy-workflow` for an agent, and you do not need to be in this repository to
do it: a workflow is a package, and yours can live anywhere.

## Conventions that are not negotiable

- **A comment says why, not what.** There is a rule with a line ceiling on
  comment blocks; past a handful of lines a comment stops being read and
  starts being scrolled past. Reasoning that runs longer belongs in a
  document under `plans/` or `docs/` that the comment links to.
- **A test name is a sentence about behaviour.** `refuses a second claim`,
  where `test claim()` would say nothing.
- **Every workflow has a walkthrough test** that drives the whole lifecycle
  against a fake world and asserts the states in order, that one look makes at
  most one move, and that it settles instead of spinning. It is the test that
  finds the bugs; see [Testing](docs/build/testing.md).
- **A skipped test says why.** There is a rule for that too.
- **No `any`.** The message the rule gives you names the alternative.

## Changing behaviour

Every change that a user would notice needs a changeset:

```sh
npm run changeset
```

Write it for somebody reading the changelog long after: what changed, and
*why it was wrong before*. The existing ones in `.changeset/` are the
house style.

A change big enough to have a shape (a new lifecycle state, a new port, a
phase of work) gets a plan in `plans/`, listed in
[`plans/next-steps.md`](plans/next-steps.md). A plan is a declaration: YAML
frontmatter, its title, and at most a few lines of why. Every plan there is an
example; the shape is:

```yaml
---
sources:   [{ id: S1, kind: decision, said: "..." }]   # where each requirement comes from
touches:   ["packages/core/src/calls.ts"]               # what the work changes
untouched: ["plugins/file-worktree/**"]                 # only when one looks like it must change
criteria:  [{ id: A1, statement: "...", proof: "test:PATH", sources: [S1] }]
crosses:   [{ mechanism: engines, answer: works, proof: "test:PATH" }]  # or refused + by, n/a + why
guarantee: [{ holds: "...", not_against: "..." }]
failures:  [{ step: "...", when: "...", goes_to: "..." }]
cut:       ["... : refused at mount"]
exit:      "the externally visible effect that ends it"
---
```

`L4.PLAN_IS_A_LINKED_DECLARATION` holds it: every criterion names a source and
every source is named, and every mechanism in
[`docs/mechanisms.yaml`](docs/mechanisms.yaml) whose paths `touches` reaches
is answered under `crosses`. `npm run check:plans` adds that a plan in
`plans/` answers at least one crossing and declares a `guarantee` whose every
line names what it is `not_against`: that line is the review's scope, and a
failure outside it is a question for the person, not a fix. Prefer refusing a composition the work does not
need to supporting it: that is one `cut` line and one check at mount, not a
fix found in review. When a review finds a crossing no plan asked about, add
the mechanism to the catalog rather than a paragraph to the next plan.

A criterion that is a statement over every input (a merge keeps an explicit
zero, a retry with no evidence is refused, a second run changes nothing) is
proven by a property rather than by a handful of examples: `proof:
"property:PATH#FALSIFIER"`, where PATH is a fast-check test,
`tests/<topic>.property.test.ts`, and FALSIFIER is the implementation mutation
it must reject, planted only when `SF_FALSIFIER` names it. Every property runs
from the fixed seed in `scripts/properties.setup.ts`, so it decides the same
way on every machine. `L5.EVERY_PROPERTY_HAS_A_FALSIFIER` runs it both ways and refuses a property
that passes with its mutation planted. Until the work is built the file does
not exist, so the plan says which property it will be, the way it already
says `deferred:test:PATH`: `proof: "deferred:property:PATH#FALSIFIER"`, and
delivery drops the `deferred:`.

Before work on a plan starts, `sf ready plans/<plan>.md` says whether it still
matches the code; a plan that does not is fixed first, not worked around.

Once a plan's own file is in the change, it is in flight, and every file the
change edits has to be in its `touches`, under `deviations`, or one of the
files every change carries (the changeset, the changelog, `docs/manifest.json`).
`sf check` reads that change against `main` in the pre-commit hook, and CI
reads it against the pull request's base.

A plan is held to what it said. Grooming is a commit that touches only
`plans/`, delivered notes in `docs/design/` and `docs/mechanisms.yaml`; a
delivered note reworded is groomed again, in a commit of its own. The first commit touching anything else
starts execution, and from then on a plan's declaration moves only
mechanically: to `docs/design/`, a criterion marked `done`, `deferred:`
dropped from a proof, a source pointed at a delivered note. Declared proofs,
falsifiers and boundaries are frozen during execution. Anything more (a
new `touches` entry, a `deviations` line, a reworded criterion, or a weakened
proof) is grooming again, from main. Why: [a plan is held to what it said](docs/design/a-plan-is-held-to-what-it-said.md).

Execution follows the enforced lifecycle:

1. **GROOMING**: define acceptance criteria with concrete proof selectors
   (`deferred:test:PATH#SELECTOR` or `deferred:property:PATH#FALSIFIER`),
   relevant falsifiers, proof boundaries (`supervisor`, `built-cli`, `restart`,
   `durability`, `concurrency`), and mechanism obligations in `crosses`.
2. **RED & RED GATE**: implement all declared proofs before modifying production
   code and record content-addressed RED evidence. Already-satisfied criteria
   must reject a relevant falsifier.
3. **GREEN & FALSIFY**: implement production behavior so all proofs pass, then
   exercise every declared falsifier to prove each violation fails its target
   proof for the expected reason.
4. **VERIFY & DELIVERY**: produce fresh evidence and deliver the unchanged
   contract. Push with the normal pre-push hook, which runs `npm run gate`.

A plan groomed in the change is checked at its
base too: its `touches` are exact paths, never `**` and never twice; each
proof's file exists there or is touched; and every command named in
backticks, `` `amy workflow add ./w --into mine` ``, is one the CLI declares
there, or one an operation anywhere in the repository spells, mounted or
not, its input's fields the options, unless one of its criteria builds it.
A plugin's operation counts because [a plugin's command is a command too](docs/design/a-plugin-command-is-a-command-too.md).
`npm run check:plans` reads the change against `origin/main`, else `main`
(`PLANS_BASE` names another ref), with the working tree as one more commit.

## Where to ask

Open an issue. If something got in your way while working, an error message
that did not say enough or a step that needed retrying, that is what `amy note`
is for (when the `note-to-plan` workflow is mounted), and it becomes a plan in
this repository: [friction becomes a plan](docs/design/friction-becomes-a-plan.md).

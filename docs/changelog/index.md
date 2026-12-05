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

`writeDiagram` turns a `Diagram` back into Mermaid for the subset the reader accepts: a state the edit removed takes its lines with it, an edge the edit added is drawn, and every line amy does not read — front matter, comments, `classDef`, classes of somebody else's, notes — is carried from the text the diagram was read from and put back where it stood. It refuses, naming it, a state name the subset could not draw, a reserved word, a description carrying a double quote or a newline, and a label on two lines or with a space at either edge, so an editor never writes a file the reader would refuse. The printed view exists only as that output: no file is written, `workflow.mmd` stays the only authored topology, and `export --yaml` prints states with their labels and classes, the initial and terminal states, every transition with its prose label or the event it names, calls, forks and an `about` block of the workflow's name, ports, phases and brief sections.

### A step escalates by where its work came back from, with nothing left of the two ceilings it replaced. Rounds are counted per origin, and the round that spends a level's last allowance is the one that climbs: a gate, a review thread, the self-review, the owner and a failing run each spend their own ladder, and the work escalates only when one of them has nothing left below a person. `escalation.rungs` and every `*.findingsAt` are required with no default, the annotated config teaches the whole block, and a record saved before rounds were counted per origin reads every origin at zero rather than at an attempts ceiling that no longer exists.

`patch` · `@amykit/agent-kit`, `@amykit/cli`, `@amykit/core`, `@amykit/plugin-codex`, `@amykit/plugin-github`, `@amykit/workflow-ticket-to-qa`

Around it: a reply is said where `repliesOn` names the ports (and the code host can answer on a review thread, `replyToReviewThread`); a failed run is a round its origin sent back, and one that changed nothing gives its round back; checks failing on a head the agent answered with "nothing to change" are not new work; the owner's word is new work whether the pull request is waiting on the bot, on a reviewer or on them; the second contradicting comment is a new question even after the first was settled; a `Stack base` line wins over `stackBases` and a parent in another repository cuts from base; a review verdict counts only where the review ends; and a record escalated with no resume point comes back to `HUMAN_REVIEW`, since `HUMAN_FIX` is a state this walk no longer draws.

### **A run that goes in circles stops**

`minor` · `@amykit/agent-kit`, `@amykit/plugin-claude`

Claude Code's stream is read while it prints, so a run that repeats the same
call with the same answer three times is ended at that step instead of spending
its whole turn. The run reads as failed, naming the sign and the call, and is
charged the tokens of the messages it got through. The detector is agent-kit's,
so another harness can use it. `stopInCircles` turns it off for a run waiting on
an answer that does not move.

### **An action acts: a turn starting with `/action` asks its harness to write, and is recorded as one `chat.action`.**

`minor` · `@amykit/cli`, `@amykit/core`

Under `/action` the harness is now asked with `readOnly` false, so it can edit files and run its own tools under the writing mode the operator configured for it (claude's `permissionMode`, `acceptEdits` unless set), and the prompt says it may change things and must say what it changed. The answer names the place the turn ran in, the project root or amy's home when the profile has no project, and the files git reports changed there, or says the place is no repository. Every action turn writes one `chat.action` event with its harness, place and outcome, whether the run completed, failed or was refused, and the amy commands its answer names still run afterwards from the fixed list.

A message without `/action` is unchanged: an ask, or a skill turn, is still asked read-only and still writes nothing, so only the message the person marked can change anything.

### **An edge is named for an outcome: a state marked `step` runs one action, keeps what it said, and leaves on the edge that outcome labels.**

`minor` · `@amykit/core`

A state drawn `class NAME step` declares one action and the finite outcomes that action may report; each outgoing edge carries an outcome as its label, so the diagram stays the only place a destination is written. The first look of a visit runs the action and saves its outcome on the record, keyed to that visit, and the following look advances on the labelled edge without asking the action again. Leaving the state forgets the result, so a later visit acts again, and an outcome the step does not declare fails the look and moves nothing.

A workflow that declares a step is managed: every automatic advance it makes, one proposed by a hook or a custom decision included, must be an edge its diagram draws. The move is refused before any effect runs, naming the workflow, the record and both ends, and the record stays where it was for the operator to repair and requeue. A workflow without a step keeps its logged `workflow.undrawn_transition`. A terminal state that declares no decision now settles, and a record saved before steps existed reads as a state that has not answered in this visit.

### **An operation is a step: a state marked `step` may bind a mounted operation in TypeScript, and a classifier turns its validated output into the outcome the diagram routes on.**

`minor` · `@amykit/core`

A binding names the operation, maps its input from the record, the config or the observation by JSON pointer or literal, and keeps the operation's own schema as the only contract: a mount refuses a missing operation, a streaming one, a fingerprint that does not match, a required field left unmapped, an unsupported schema construct and a write claim the binding does not carry. Bindings are declared in `defineWorkflow` beside actions and decisions, so the compiler refuses a property a binding does not carry, and `bindingsDocument` writes the same bindings as data for transport and a future UI without a destination. The validated output is saved with the visit whether or not a classifier is declared, and a classifier reads it on the next look by ordered first-match rules over equality, numeric comparison and presence, with one default; no expression language is evaluated. The declared outcomes must equal the union of what success can produce and the business errors the operation declares: an outcome the diagram routes that nothing can produce is refused, and so is a name shared by an error and a classifier outcome. A declared business error leaves on the edge labelled with its exact code, and an input or output the schema refuses, a throw, or an undeclared error fails the look without selecting one.

### Check the Claude executable only when the selected profile mounts the Claude plugin.

`patch` · `@amykit/cli`, `@amykit/plugin-claude`



### Where a reply is said, and where the owner's word is read from, is one setting named by ports (`repliesOn`) instead of a guess that preferred a chat and fell back to the ticket. It is required with no default; it refuses a product name like `slack` by naming the ports that exist; and an answer is said on every port it names and on no other. The code host gained `replyToReviewThread`, so the answer can be written on the review thread it belongs to instead of repeated where the reviewer is not looking, and `amy update` writes the setting into a machine that predates it.

`patch` · `@amykit/cli`, `@amykit/core`, `@amykit/plugin-github`, `@amykit/workflow-ticket-to-qa`



### The property that keeps every code change in IMPLEMENTING now plants the defect it rejects.

`patch` · `@amykit/workflow-ticket-to-qa`



### **A Telegram press reaches its question**

`patch` · `@amykit/plugin-telegram`

Telegram may deliver a button press with no message object. Amy resolves such a
press from the one live question its button names among the sender's topics,
saves the same answer, closes the keyboard drawn on that question, and refuses a
press that names none of them or more than one.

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

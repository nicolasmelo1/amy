---
title: MAD and BEP
description: The opinions amy does not negotiate, how one workflow is built and how a piece of work is carried from a brief to its proof.
group: How it works
order: 7
---

# MAD and BEP

amy is an opinionated state machine framework. Most of it is configured your
way, and a pair of opinions is not configurable:

- **MAD** is how **one workflow is built**: Mermaid, Act, Decide.
- **BEP** is how **one piece of work is carried**: Brief, Execute, Prove.

MAD is anatomy and BEP is lifecycle. Every phase of a BEP walk is a workflow
built the MAD way, and the walk itself is a workflow too, with a diagram amy
derives.

## MAD: Mermaid, Act, Decide

Start with the diagram and bind states as steps wherever possible. Use an
operation binding first, an action step when no operation fits, and a
handwritten Decide only when a finite outcome cannot express the next move.
MAD separates responsibilities; it does not require you to implement each
responsibility yourself. One `defineWorkflow` call joins them:

| Piece | Where | What it says |
| --- | --- | --- |
| **Mermaid** | `workflow.mmd` | where work *can* go: the states, where it starts, waits and ends, and every arrow between them |
| **Step** | `steps` in `defineWorkflow` | a state that runs one action and leaves on the arrow its outcome labels: the action's answer is saved with the visit that ran it, and the following look reads it |
| **Act** | `actions` in `defineWorkflow` | what happens in the world: an agent run, a branch, a message. Reached only through the ports the workflow `needs` |
| **Decide** | `decide` in `defineWorkflow` | where *this* piece of work goes next, given what the world says. Pure: no I/O, no clock |

A step is a decide whose input the action itself produced, kept apart because
the action's answer does not exist when the look plans. Steps are the
default authoring choice; a workflow without them still mounts. Why:
[a step acts once per visit](../design/an-edge-is-named-for-an-outcome.md).

An `operationStep` binds a mounted operation and optionally classifies its
validated output. A `step` routes a finite outcome of a custom action.
A call delegates to a workflow and routes its terminal outcome. A handwritten
Decide reads the world and policy when these forms are insufficient.
They can live in the same drawing. [Write a workflow](../guides/write-a-workflow.md)
shows how to choose and implement each.

A look still decides before running effects. In a step, the framework
supplies that decision from the saved outcome.

What amy holds you to:

- **No diagram, no workflow.** A workflow mounts only with a `workflow.mmd`
  beside it. Its states are read from that file and declared nowhere else.
  Why: [a workflow is a Mermaid diagram](../design/a-workflow-is-a-mermaid-diagram.md),
  [a workflow is drawn, or it does not mount](../design/a-workflow-is-drawn-or-it-does-not-mount.md).
- **Each state has one way to decide.** Steps, calls, forks and implicit
  terminal states need no key in `decide`. A missing handwritten decision
  where one is needed, or a key for an undrawn state, is refused at boot.
  `notWritten()` is a scaffold placeholder, not an implementation. Why:
  [the pieces of a workflow](../design/a-workflow-is-three-pieces.md).
- **A move is one the diagram draws.** The walkthrough fails an `advance` the
  diagram does not connect, naming both ends. A workflow that declares a step
  is managed, and an automatic move its diagram does not draw is refused
  before any effect runs, naming the workflow, the record and both ends. A
  workflow without a step still makes the move and logs it as
  `workflow.undrawn_transition`, because refusing it would leave somebody's
  work stuck over a drawing mistake.
- **An action is declared once.** Custom actions are declared in `actions`;
  an operation binding supplies its own handler. A plan naming an action
  with no implementation is refused before effects. Why:
  [the workflow contract changes once](../design/the-workflow-contract-changes-once.md).
- **An action uses the scope it is handed.** Each piece receives the ports,
  config, policy and checkouts as its `scope`. No workflow builds a runtime of
  its own around them.
- **Only declarations mount.** A plugin that registers a workflow by hand with
  `registry.workflow` is refused, naming it. Why:
  [a workflow is one declaration](../design/a-workflow-is-one-declaration.md).

MAD is not MVC. The view is not part of a workflow: the window draws the same
diagram, and [a view is data](../design/a-view-is-data.md). Nor is it a file
layout. `amy workflow new` writes `workflow.mmd`, `decide.ts`, `actions.ts`
and an `index.ts` that joins them in one `defineWorkflow` call. A large
workflow can split further, and the loader looks for no file by name except
the diagram. A file the loader found on its own would be a second place
declaring what the call already says. Why:
[nothing is declared twice](../design/nothing-is-declared-twice.md).

## BEP: Brief, Execute, Prove

A piece of work is briefed before it starts and proven before it ends. A
project is the folder holding its phases, and the walk amy derives from it is
`BRIEF → WORK → PROVE → DONE`, each phase a call to the workflow its folder
exports. Why:
[a project is brief, work and proof](../design/a-project-is-brief-work-and-proof.md).

| Phase | Folder | State | What it settles |
| --- | --- | --- | --- |
| **Brief** | `brief/` | `BRIEF` | the criteria: what *done* means for this work |
| **Execute** | `workflow/` | `WORK` | the change itself |
| **Prove** | `prove/` | `PROVE` | that each criterion the brief settled holds |

What amy holds you to:

- **What the brief settled is what the proof is asked to show.** What BRIEF
  returns is handed to WORK and PROVE as it is, with nothing translated in
  between. After PROVE, the walk checks every criterion was answered; one left
  unanswered sends the work back to WORK.
- **A refused proof goes back to the work**, carrying what did not hold.
- **A later phase can hold the brief.** When WORK or PROVE asks the brief for
  something, such as a scenario to prove, the walk waits in `GROOMED` after
  BRIEF until every phase's brief check is green.
- **The default is every phase.** A phase can be left out only by saying why,
  in the declaration's `phases:` member. The errand has no brief and no prove,
  and its declaration says why for each. A phase that is neither present nor
  explained is refused at mount, naming its folder.

So BEP does not force every phase on every workflow. A workflow may leave a
phase out, but it has to write the reason down, and `amy status` shows it.
For a first project, [What a project is](../guides/what-a-project-is.md) takes
an item from grooming to the proof that answers its criteria.
What a proof records, and why passing tests is not one, is in
[a phase is proven, not asserted](../design/a-phase-is-proven-not-asserted.md).

The phases keep their names in code (`brief/`, `workflow/`, `prove/`, and
`BRIEF`, `WORK`, `PROVE`). *Execute* is the E in the acronym and the `WORK`
state in the walk. *Plan* would have read better, but amy already uses that
word for the files under `plans/`, for the `Plan` a decision returns, and for
the plans `sf` holds a change to.

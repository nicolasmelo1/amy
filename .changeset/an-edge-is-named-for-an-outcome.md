---
"@amykit/core": minor
---

**An edge is named for an outcome: a state marked `step` runs one action, keeps what it said, and leaves on the edge that outcome labels.**

A state drawn `class NAME step` declares one action and the finite outcomes that action may report; each outgoing edge carries an outcome as its label, so the diagram stays the only place a destination is written. The first look of a visit runs the action and saves its outcome on the record, keyed to that visit, and the following look advances on the labelled edge without asking the action again. Leaving the state forgets the result, so a later visit acts again, and an outcome the step does not declare fails the look and moves nothing.

A workflow that declares a step is managed: every automatic advance it makes, one proposed by a hook or a custom decision included, must be an edge its diagram draws. The move is refused before any effect runs, naming the workflow, the record and both ends, and the record stays where it was for the operator to repair and requeue. A workflow without a step keeps its logged `workflow.undrawn_transition`. A terminal state that declares no decision now settles, and a record saved before steps existed reads as a state that has not answered in this visit.

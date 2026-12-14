---
title: Events
description: Every event kind and the exact shape of its detail, read from the contract the log is validated against.
group: Reference
order: 5
---

# Event reference

Read out of `packages/core/events.json`, which is the contract a validator
checks the log against and which is hash-locked so a rename cannot happen
without a reviewer seeing it.

Every line carries `at` and `kind`, and the log stamps `build`, the build that
wrote it; a line about one piece of work names its `workId` and `state`. See
[Events](../concepts/events.md), and for watching the log while it is written,
[the event log can be watched](../design/the-event-log-can-be-watched.md).

## Every kind

<!-- amy:generated event-kinds -->

| Kind | Written when | Always carries |
| :-- | :-- | :-- |
| `action.failed` | One action threw, and what it said. | `workId` |
| `action.finished` | One action finished without throwing. | `workId` |
| `action.started` | One action began. | `workId` |
| `agent.handoff` | An agent was handed over to another one, and which axis moved. | `workId` |
| `agent.run` | An agent ran: which harness, which model, what it cost. | `workId`, `state` |
| `budget.parked` | Work was parked because a budget window is nearly spent. | `workId`, `state` |
| `chat.action` | A turn starting with /action asked its harness to change things, and what changed. | `workId` |
| `notify.failed` | An announcement could not be delivered, and what it said. | `workId`, `state` |
| `progress.parked` | Work was parked because another agent run would add no evidence. | `workId`, `state` |
| `run.claimed` | The engine took an item off the queue, and why it was there. | `workId` |
| `run.idle` | Nothing was due, so the engine did nothing. | _nothing beyond `at` and `kind`_ |
| `schedule.fired` | A job came due and its operation was called, or refused, and which due time it answered. | _nothing beyond `at` and `kind`_ |
| `schedule.skipped` | A job came due while the loop was not running, and its missed setting said to skip it. | _nothing beyond `at` and `kind`_ |
| `stop.enforced` | The engine obeyed the handbrake, and what it did not start. | _nothing beyond `at` and `kind`_ |
| `stop.requested` | The operator pulled the handbrake. | _nothing beyond `at` and `kind`_ |
| `work.advanced` | The work moved to another state. | `workId`, `state` |
| `work.degraded` | This work started failing, and the engine is still retrying underneath. | `workId`, `state` |
| `work.failed` | One attempt at this work threw, and which attempt it was. | `workId`, `state` |
| `work.planned` | A workflow decided what to do next, and said why. | `workId`, `state` |
| `work.recovered` | This work is moving again, after however many attempts had failed. | `workId`, `state` |
| `work.settled` | The work reached a terminal state and left the queue. | `workId`, `state` |
| `work.waiting` | The work stayed where it was, to be looked at again later. | `workId`, `state` |
| `workflow.undrawn_transition` | The work moved between two states the workflow's diagram does not connect. The move was applied. | `workId`, `state` |
| `worktree.removed` | A worktree was removed, and why it was safe to remove. | _nothing beyond `at` and `kind`_ |
| `worktree.retained` | A worktree removal was refused, and why it was held. | _nothing beyond `at` and `kind`_ |

<!-- amy:end event-kinds -->

## What each `detail` holds

<!-- amy:generated event-detail -->

**`action.failed`**

| Field | Type |
| :-- | :-- |
| `action` | `string` |
| `error` | `string` |

**`action.finished`**

| Field | Type |
| :-- | :-- |
| `action` | `string` |

**`action.started`**

| Field | Type |
| :-- | :-- |
| `action` | `string` |

**`agent.handoff`**

| Field | Type |
| :-- | :-- |
| `action` | `string` |
| `cause` | `string` |
| `from` | `object` |
| `to` | `object` |
| `moved` | `string` |

**`agent.run`**

| Field | Type |
| :-- | :-- |
| `harness` | `string` |
| `model` | `string?` |
| `outcome` | `string` |
| `durationMs` | `number` |
| `costSource` | `string` |
| `costUsd` | `number?` |
| `tokens` | `object?` |

**`budget.parked`**

| Field | Type |
| :-- | :-- |
| `window` | `string` |
| `measure` | `string` |
| `used` | `number` |
| `limit` | `number` |
| `stopAt` | `number` |
| `retryAfterMs` | `number` |
| `pending` | `array` |

**`chat.action`**

| Field | Type |
| :-- | :-- |
| `action` | `string` |
| `harness` | `string` |
| `place` | `string` |
| `outcome` | `string` |
| `repository` | `string` |
| `files` | `array?` |
| `unread` | `string?` |

**`notify.failed`**

| Field | Type |
| :-- | :-- |
| `error` | `string` |
| `text` | `string` |

**`progress.parked`**

| Field | Type |
| :-- | :-- |
| `key` | `string` |
| `detail` | `string` |
| `maxUnchanged` | `number` |
| `pending` | `array` |

**`run.claimed`**

| Field | Type |
| :-- | :-- |
| `reason` | `string` |

**`schedule.fired`**

| Field | Type |
| :-- | :-- |
| `job` | `string` |
| `operation` | `string` |
| `due` | `string` |
| `coalesced` | `number` |
| `more` | `boolean?` |
| `error` | `string?` |

**`schedule.skipped`**

| Field | Type |
| :-- | :-- |
| `job` | `string` |
| `due` | `string` |
| `more` | `boolean?` |

**`stop.enforced`**

| Field | Type |
| :-- | :-- |
| `reason` | `string?` |
| `pending` | `string?` |

**`stop.requested`**

| Field | Type |
| :-- | :-- |
| `reason` | `string` |

**`work.advanced`**

| Field | Type |
| :-- | :-- |
| `from` | `string` |
| `why` | `string` |

**`work.degraded`**

| Field | Type |
| :-- | :-- |
| `attempt` | `number` |
| `error` | `string` |

**`work.failed`**

| Field | Type |
| :-- | :-- |
| `attempt` | `number` |
| `error` | `string` |

**`work.planned`**

| Field | Type |
| :-- | :-- |
| `plan` | `string` |
| `why` | `string` |

**`work.recovered`**

| Field | Type |
| :-- | :-- |
| `afterAttempts` | `number` |

**`work.waiting`**

| Field | Type |
| :-- | :-- |
| `from` | `string` |
| `why` | `string` |

**`workflow.undrawn_transition`**

| Field | Type |
| :-- | :-- |
| `from` | `string` |
| `to` | `string` |

**`worktree.removed`**

| Field | Type |
| :-- | :-- |
| `workId` | `string?` |
| `repo` | `string` |
| `path` | `string` |
| `reason` | `string` |

**`worktree.retained`**

| Field | Type |
| :-- | :-- |
| `workId` | `string?` |
| `repo` | `string?` |
| `reason` | `string` |

<!-- amy:end event-detail -->

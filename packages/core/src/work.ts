/**
 * An action the core knows how to dispatch.
 *
 * Deliberately open: the core owns the *catalogue* of action names, and a
 * workflow composes them. The typed payload for each one lives in the
 * workflow package that emits it, so the core never learns a domain.
 */
export type Action = { type: string } & Record<string, unknown>;

import type { StepResult } from "./steps.js";


export interface Transition {
  at: string;
  from: string;
  to: string;
  why: string;
}

/**
 * What the core remembers about one piece of work.
 *
 * A workflow extends this with whatever else it needs. The core only ever
 * reads and writes the fields declared here.
 */
export interface WorkRecord {
  id: string;
  /** The workflow enumerates its states. The core treats this as a label. */
  state: string;
  updatedAt: string;
  /** Counts only work that was actually tried, so a ceiling speaks about failures. */
  attempts: Record<string, number>;
  /**
   * Counts every look in a state. Optional while records written before this
   * field existed are still on disk; their attempts are their best-known
   * looks until the next saved move writes an explicit count.
   */
  looks?: Record<string, number>;
  /**
   * Rounds of work each origin of new work has sent back, by the name the
   * workflow calls that origin. A round sent back by a review thread never
   * counts toward the gate's.
   */
  roundsByOrigin?: Record<string, number>;
  /**
   * The highest rung each origin has earned, by the same names. Kept so a
   * round that finds less than the last one did never walks the work back
   * down to a weaker model.
   */
  climbedByOrigin?: Record<string, number>;
  /**
   * Rounds counted at the rung the work stands on, by origin. Reset when the
   * rung advances, so a level's number of rounds is always counted from the
   * rung the work reached rather than from the first attempt.
   */
  spentByOrigin?: Record<string, number>;
  /**
   * Set when the engine let this work go at its attempt ceiling. Kept on the
   * record rather than inferred from the queue, because queue history is
   * pruned and history is not: without it, a pruned item would be discovered
   * again at attempt zero and fail forever. `amy look <id>` clears it.
   */
  gaveUp?: { at: string; reason: string };
  history: Transition[];
  /**
   * Every call this record has made, by id (`PROJ-1/REVIEW#1`), each a whole
   * record of the callee's own. Kept after the call returns, so a second
   * entry into the same state never reuses the first's history.
   */
  calls?: Record<string, WorkRecord>;
  /** The call this record is waiting on, while it is in a call state. */
  calling?: string;
  /** What a callee was called with, for a record a caller started. */
  input?: Record<string, unknown>;
  /**
   * The lanes this record started at the fork it last entered, by lane state:
   * which call each one is, and once it has ended, where and with what.
   * Kept after the join, so what each lane found is still there to read.
   */
  lanes?: Record<string, Lane>;
  /**
   * The commit a caller lent this record to check, for a lane bound with
   * `revision`. It is checked in a tree detached at that commit, read-only.
   */
  revision?: string;
  /**
   * The lanes a record left running when it moved out of their fork other
   * than through the join, by their records' ids: the trees they were lent
   * go back on its next look.
   */
  abandoned?: string[];
  /**
   * What a state marked `step` last reported, kept with the visit that made
   * it. Optional and versioned, so a record written before steps existed —
   * and one written by a later version — is read as a state that has not yet
   * answered in this visit.
   */
  step?: StepResult;
}

/** One lane of a fork, as its caller holds it. */
export interface Lane {
  /** The id of the lane's own record, in the caller's `calls`. */
  readonly call: string;
  /** The terminal state the lane ended in, once it has. */
  readonly end?: string;
  /** What the lane's workflow returned at that end, if anything. */
  readonly output?: unknown;
}

export type Plan<State extends string = string, Effect extends Action = Action> =
  /**
   * Do the work, stay in this state, and look again straight away. The next
   * look sees whatever the actions recorded, which is how a pure decision
   * function drives work that takes minutes or hours.
   */
  | { kind: "act"; effects: Effect[]; why: string; attempt?: boolean }
  | { kind: "advance"; to: State; effects: Effect[]; why: string }
  /**
   * Nothing to do until the outside world moves. May still carry actions, so
   * a workflow can say why it is stuck without leaving the state.
   */
  | { kind: "wait"; retryAfterMs: number; why: string; effects: Effect[] }
  /** Terminal, do not queue anything else. */
  | { kind: "settled"; why: string };

/**
 * The move one look made, handed to the workflow's fold beside the record.
 *
 * The record the fold receives has already been advanced, so its `state` is
 * where the work went, not where the look started — the obvious reading of it
 * is the wrong one. This says both, and is `null` for a look that stayed put.
 */
export interface Moved {
  readonly from: string;
  readonly to: string;
}

/** What `plan` moved `record` by, read before the record is advanced. */
export function movedBy(record: WorkRecord, plan: Plan): Moved | null {
  return plan.kind === "advance" ? { from: record.state, to: plan.to } : null;
}

export function actionsOf(plan: Plan): readonly Action[] {
  switch (plan.kind) {
    case "act":
    case "advance":
    case "wait":
      return plan.effects;
    case "settled":
      return [];
  }
}

/** The tries a state has actually spent. */
export function attemptsIn(record: WorkRecord, state: string): number {
  return record.attempts[state] ?? 0;
}

/** Every look a state took, including waits and work that prepared a later try. */
export function looksIn(record: WorkRecord, state: string): number {
  return record.looks?.[state] ?? attemptsIn(record, state);
}

/** An action's outcome can say that the attempt charged before it ran never happened. */
export interface NotATry {
  notATry: true;
  retryAfterMs?: number;
}

/** Reads the generic outcome without learning any workflow's domain result. */
export function notATryIn(outcomes: object): NotATry | undefined {
  return Object.values(outcomes).find((outcome): outcome is NotATry =>
    !!outcome && typeof outcome === "object" && (outcome as Record<string, unknown>).notATry === true,
  );
}

/**
 * Folds a plan into the next record: the state, the attempt count and the
 * history, and nothing else.
 *
 * Whatever a workflow's actions produced is folded in by the workflow, not
 * here, because the core does not know what a triage or a gate result is.
 * Generic over the record so a workflow's richer type survives the call.
 */
export function applyPlan<R extends WorkRecord>(record: R, plan: Plan, now: Date, outcomes: object = {}): R {
  const looks = { ...(record.looks ?? record.attempts) };
  const next: R = {
    ...record,
    attempts: { ...record.attempts },
    looks,
    history: [...record.history],
    updatedAt: now.toISOString(),
  };

  // A look includes waiting and logistics. Only a real `act` spends a try;
  // transition actions are one-shot and are not retried.
  if (plan.kind === "act" || plan.kind === "wait") {
    looks[record.state] = looksIn(record, record.state) + 1;
  }
  if (plan.kind === "act" && plan.attempt !== false && !notATryIn(outcomes)) {
    next.attempts[record.state] = attemptsIn(record, record.state) + 1;
  }

  if (plan.kind === "advance") {
    next.state = plan.to;
    next.history.push({ at: now.toISOString(), from: record.state, to: plan.to, why: plan.why });
  }

  return next;
}

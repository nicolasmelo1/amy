import { describe, expect, it } from "vitest";
import { tddProblems } from "../tdd.js";
import { proofExecutionProblems } from "../proofs.js";
import { falsifierProblems } from "../falsifiers.js";
import { obligationProblems } from "../obligations.js";

describe("Dogfooding historical regressions", () => {
  it("PR #263: requires diagram round-trip, ordering, preservation and rejects relevant falsifiers", () => {
    const problems = falsifierProblems({
      planFile: "docs/design/a-diagram-is-written-as-it-is-read.md",
      criteria: [
        {
          id: "A1",
          statement: "Round-trips every accepted diagram preserving order",
          proof: "property:packages/core/tests/diagram-writer.property.test.ts#a_label_is_dropped",
          falsifiers: ["a_label_is_dropped", "an_unread_line_is_lost"],
        },
      ],
      unmodifiedPassed: true,
      runs: [
        {
          criterionId: "A1",
          falsifier: "a_label_is_dropped",
          outcome: "failed_as_expected",
          failureKind: "assertion",
          mutatedProduction: true,
        },
        {
          criterionId: "A1",
          falsifier: "an_unread_line_is_lost",
          outcome: "passed_unexpectedly",
          mutatedProduction: true,
        },
      ],
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/an_unread_line_is_lost/);
  });

  it("PR #273: already-correct implementation can start GREEN only when proofs reject falsifiers", () => {
    const planText = `---
sources: [{ id: S1, kind: decision, said: "lanes fold independently" }]
touches:
  - plugins/concurrent-engine/tests/lanes.test.ts
criteria:
  - id: C2
    statement: "A concurrent lane whose outcome cannot be folded fails the look after sibling folds are saved."
    proof: "deferred:test:plugins/concurrent-engine/tests/lanes.test.ts#C2"
    falsifiers: [discard_successful_sibling_folds, retry_already_completed_lane]
    sources: [S1]
crosses: [{ mechanism: engines, answer: works, proof: "deferred:C2" }]
guarantee: [{ holds: "sibling folds survive", not_against: "crash" }]
exit: "lanes fold independently"
---
# Step folds
`;
    // Without falsifier rejection, already-GREEN cannot claim delivery.
    const rejected = tddProblems({
      planFile: "plans/a-step-folds-only-its-own-action.md",
      planText,
      base: "e190f4c2",
      steps: [
        { id: "c1", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      ],
      redEvidence: {
        plan: "plans/a-step-folds-only-its-own-action.md",
        base: "e190f4c2",
        proofDigests: { "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:p1" },
        sourceDigests: {},
        results: [
          {
            criterionId: "C2",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#C2",
            status: "passed",
            alreadySatisfied: true,
          },
        ],
      },
      currentProofDigests: { "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:p1" },
      baseSourceDigests: {},
    });
    expect(rejected.length).toBeGreaterThan(0);
    expect(rejected.join("\n")).toMatch(/falsifier/i);

    // With falsifier rejection, already-GREEN is accepted.
    const accepted = tddProblems({
      planFile: "plans/a-step-folds-only-its-own-action.md",
      planText,
      base: "e190f4c2",
      steps: [
        { id: "c1", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      ],
      redEvidence: {
        plan: "plans/a-step-folds-only-its-own-action.md",
        base: "e190f4c2",
        proofDigests: { "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:p1" },
        sourceDigests: {},
        results: [
          {
            criterionId: "C2",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#C2",
            status: "passed",
            alreadySatisfied: true,
            falsifierRejected: "discard_successful_sibling_folds",
          },
        ],
      },
      currentProofDigests: { "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:p1" },
      baseSourceDigests: {},
    });
    expect(accepted).toEqual([]);
  });

  it("PR #275: supervised restart cannot be satisfied by detached-only fixture and rollback/lock/recovery are separate obligations", () => {
    const boundaryProblems = proofExecutionProblems({
      planFile: "plans/a-failed-update-does-not-hold-the-daemon.md",
      criteria: [
        {
          id: "A5",
          proof: "test:packages/cli/tests/auto-update.test.ts#A5",
          boundary: "supervisor",
        },
      ],
      executedTests: [
        {
          file: "packages/cli/tests/auto-update.test.ts",
          name: "A5: supervised restart loads edited setting",
          status: "passed",
        },
      ],
      requiredAssertions: new Set(),
      exists: () => true,
      evidenceDigests: { "packages/cli/tests/auto-update.test.ts": "sha256:t1" },
      currentDigests: { "packages/cli/tests/auto-update.test.ts": "sha256:t1" },
      environment: {
        ci: false,
        env: { AMY_SUPERVISOR: "none" },
        builtDist: true,
      },
    });
    expect(boundaryProblems.length).toBeGreaterThan(0);
    expect(boundaryProblems.join("\n")).toMatch(/AMY_SUPERVISOR|supervisor/i);

    const missingObligations = obligationProblems({
      planFile: "plans/a-failed-update-does-not-hold-the-daemon.md",
      touches: ["packages/cli/src/auto-update.ts", "packages/core/src/process-lock.ts"],
      criteria: [{ id: "A3", proof: "deferred:test:packages/cli/tests/auto-update.test.ts#A3" }],
      crosses: [
        {
          mechanism: "install-and-update",
          answer: "works",
          proof: "deferred:A3",
          obligations: { "partial-failure": "A3" },
        },
        {
          mechanism: "process-locks",
          answer: "works",
          proof: "deferred:A3",
          obligations: { "mutual-exclusion": "A3" },
        },
      ],
      failures: [],
      catalog: [
        {
          id: "install-and-update",
          paths: ["packages/cli/src/auto-update.ts"],
          obligations: ["partial-failure", "rollback", "installation-consistency", "recovery"],
        },
        {
          id: "process-locks",
          paths: ["packages/core/src/process-lock.ts"],
          obligations: ["mutual-exclusion", "lock-lifetime", "interruption", "release"],
        },
      ],
    });
    expect(missingObligations.join("\n")).toMatch(/rollback/);
    expect(missingObligations.join("\n")).toMatch(/recovery/);
    expect(missingObligations.join("\n")).toMatch(/lock-lifetime/);
  });
});

import { describe, expect, it } from "vitest";
import { changedPaths, isVersionOnlyManifestChange, tddProblems, type TddInput, type RedEvidence } from "../tdd.js";
import type { Step } from "../held.js";

const PLAN_TEXT = `---
sources:
  - { id: S1, kind: decision, said: "lanes fold independently" }
touches:
  - plugins/concurrent-engine/src/lanes.ts
  - plugins/concurrent-engine/tests/lanes.test.ts
criteria:
  - id: A1
    statement: "A failed lane preserves successful sibling folds."
    proof: "deferred:test:plugins/concurrent-engine/tests/lanes.test.ts#A1"
    sources: [S1]
  - id: A2
    statement: "A retry does not re-run already folded lanes."
    proof: "deferred:test:plugins/concurrent-engine/tests/lanes.test.ts#A2"
    sources: [S1]
crosses:
  - { mechanism: engines, answer: works, proof: "deferred:A1" }
guarantee:
  - { holds: "sibling folds survive", not_against: "process crash mid-write" }
exit: "lanes fold independently"
---
# Lanes
`;

function validRedEvidence(overrides: Partial<RedEvidence> = {}): RedEvidence {
  return {
    plan: "plans/lanes.md",
    base: "abc12345",
    proofDigests: {
      "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:proof-v1",
    },
    sourceDigests: {
      "plugins/concurrent-engine/src/lanes.ts": "sha256:src-base",
    },
    results: [
      {
        criterionId: "A1",
        proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
        status: "failed",
        failureKind: "assertion",
        message: "expected sibling fold to be preserved",
      },
      {
        criterionId: "A2",
        proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A2",
        status: "failed",
        failureKind: "assertion",
        message: "expected completed lane not to retry",
      },
    ],
    ...overrides,
  };
}

function makeInput(steps: Step[], redEvidence?: RedEvidence, overrides: Partial<TddInput> = {}): TddInput {
  return {
    planFile: "plans/lanes.md",
    planText: PLAN_TEXT,
    base: "abc12345",
    steps,
    redEvidence,
    currentProofDigests: {
      "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:proof-v1",
    },
    baseSourceDigests: {
      "plugins/concurrent-engine/src/lanes.ts": "sha256:src-base",
    },
    ...overrides,
  };
}

describe("TDD enforcement", () => {
  it("rejects production changes introduced before all declared proofs have been implemented", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    const problems = tddProblems(makeInput(steps));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/before.*proof/i);
  });

  it("rejects a RED phase that covers only some acceptance criteria", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    const partialRed = validRedEvidence({
      results: [validRedEvidence().results[0]!],
    });
    const problems = tddProblems(makeInput(steps, partialRed));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/A2/);
  });

  it("rejects a proof introduced after its corresponding production implementation", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
    ];
    const problems = tddProblems(makeInput(steps, validRedEvidence()));
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/after.*production|precede/i);
  });

  it("rejects a missing, skipped, pending or unexecuted required test", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    for (const status of ["skipped", "pending", "unexecuted"] as const) {
      const badRed = validRedEvidence({
        results: [
          validRedEvidence().results[0]!,
          {
            criterionId: "A2",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A2",
            status,
          },
        ],
      });
      const problems = tddProblems(makeInput(steps, badRed));
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.join("\n").toLowerCase()).toContain(status);
    }
  });

  it("rejects RED evidence belonging to a different source or proof snapshot", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    const staleProof = validRedEvidence({
      proofDigests: { "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:old-proof" },
    });
    expect(tddProblems(makeInput(steps, staleProof)).join("\n")).toMatch(/snapshot|digest|stale/i);

    const staleSource = validRedEvidence({
      sourceDigests: { "plugins/concurrent-engine/src/lanes.ts": "sha256:other-base" },
    });
    expect(tddProblems(makeInput(steps, staleSource)).join("\n")).toMatch(/snapshot|digest|stale/i);
  });

  it("rejects an infrastructure failure, timeout or unrelated assertion failure as valid RED evidence", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    for (const failureKind of ["infrastructure", "timeout", "unrelated"] as const) {
      const badRed = validRedEvidence({
        results: [
          validRedEvidence().results[0]!,
          {
            criterionId: "A2",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A2",
            status: "failed",
            failureKind,
            message: "ECONNREFUSED / timed out",
          },
        ],
      });
      const problems = tddProblems(makeInput(steps, badRed));
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.join("\n").toLowerCase()).toContain(failureKind);
    }
  });

  it("accepts a legitimate RED to GREEN sequence", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    expect(tddProblems(makeInput(steps, validRedEvidence()))).toEqual([]);
  });

  it("accepts an already-satisfied criterion when existing behavior is demonstrated and its proof rejects a falsifier", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
    ];
    const alreadySatisfiedRed = validRedEvidence({
      results: [
        {
          criterionId: "A1",
          proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
          status: "passed",
          alreadySatisfied: true,
          falsifierRejected: "discard_successful_sibling_folds",
        },
        {
          criterionId: "A2",
          proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A2",
          status: "passed",
          alreadySatisfied: true,
          falsifierRejected: "retry_already_completed_lane",
        },
      ],
    });
    expect(tddProblems(makeInput(steps, alreadySatisfiedRed))).toEqual([]);

    // Without a rejected falsifier, an already-passing RED criterion is refused.
    const unverifiedPass = validRedEvidence({
      results: [
        {
          criterionId: "A1",
          proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
          status: "passed",
          alreadySatisfied: true,
        },
        validRedEvidence().results[1]!,
      ],
    });
    expect(tddProblems(makeInput(steps, unverifiedPass)).join("\n")).toMatch(/falsifier/i);
  });

  it("handles new APIs whose initial RED is an explicitly expected compilation or missing-export failure", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
    ];
    const compileRed = validRedEvidence({
      results: [
        {
          criterionId: "A1",
          proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
          status: "failed",
          failureKind: "expected_compile_error",
          expectedSymbol: "foldIndependentLanes",
          message: "Module has no exported member 'foldIndependentLanes'",
        },
        validRedEvidence().results[1]!,
      ],
    });
    expect(tddProblems(makeInput(steps, compileRed))).toEqual([]);
  });

  it("handles mixed commits, uncommitted changes and rewritten or squashed histories without silently losing proof-order", () => {
    // Mixed commit with no RED evidence is rejected.
    const mixed: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      {
        id: "c2",
        files: ["plugins/concurrent-engine/tests/lanes.test.ts", "plugins/concurrent-engine/src/lanes.ts"],
        plans: new Map(),
      },
    ];
    expect(tddProblems(makeInput(mixed)).length).toBeGreaterThan(0);

    // Uncommitted working tree with production edit before RED evidence is rejected.
    const uncommitted: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      {
        id: "the working tree",
        files: ["plugins/concurrent-engine/src/lanes.ts"],
        plans: new Map(),
      },
    ];
    expect(tddProblems(makeInput(uncommitted)).length).toBeGreaterThan(0);

    // Squashed commit WITH valid content-addressed RED evidence anchored to base is accepted.
    expect(tddProblems(makeInput(mixed, validRedEvidence()))).toEqual([]);
  });

  it("allows resealing gate evidence manifests after production implementation", () => {
    const steps: Step[] = [
      { id: "c1", files: ["plans/lanes.md"], plans: new Map([["plans/lanes.md", PLAN_TEXT]]) },
      { id: "c2", files: ["plugins/concurrent-engine/tests/lanes.test.ts"], plans: new Map() },
      { id: "c3", files: [".software-factory/proof-evidence/lanes.red.json"], plans: new Map() },
      { id: "c4", files: ["plugins/concurrent-engine/src/lanes.ts"], plans: new Map() },
      {
        id: "c5",
        files: [
          ".software-factory/evidence/amy-update.json",
          ".software-factory/evidence/amy-update-run.json",
          "scripts/duplication-baseline.json",
        ],
        plans: new Map(),
      },
    ];
    expect(tddProblems(makeInput(steps, validRedEvidence()))).toEqual([]);
  });
});

describe("a version bump is not a plan implementation", () => {
  const manifest = (version: string, core: string, rest: Record<string, unknown> = {}) =>
    `${JSON.stringify({ name: "@amykit/cli", version, dependencies: { "@amykit/core": `^${core}` }, ...rest }, null, 2)}\n`;

  it("recognizes a manifest that only moved versions and workspace ranges", () => {
    expect(isVersionOnlyManifestChange(manifest("0.10.0", "0.10.0"), manifest("0.11.0", "0.11.0"))).toBe(true);
  });

  it("does not mistake a new dependency, a third-party range or another field for a version bump", () => {
    const before = manifest("0.10.0", "0.10.0", { dependencies: { "@amykit/core": "^0.10.0", commander: "^14.0.0" } });
    const added = manifest("0.11.0", "0.11.0", { dependencies: { "@amykit/core": "^0.11.0", commander: "^14.0.0", yaml: "^2.9.0" } });
    const thirdParty = manifest("0.11.0", "0.11.0", { dependencies: { "@amykit/core": "^0.11.0", commander: "^15.0.0" } });
    const described = manifest("0.11.0", "0.11.0", { description: "moved" });
    expect(isVersionOnlyManifestChange(before, added)).toBe(false);
    expect(isVersionOnlyManifestChange(before, thirdParty)).toBe(false);
    expect(isVersionOnlyManifestChange(before, described)).toBe(false);
    expect(isVersionOnlyManifestChange(undefined, manifest("0.11.0", "0.11.0"))).toBe(false);
  });

  it("leaves a version-only manifest commit out of what a change moved", () => {
    const steps: Step[] = [
      {
        id: "release",
        files: ["plugins/prove/package.json"],
        plans: new Map(),
        text: () => manifest("0.11.0", "0.11.0"),
        before: () => manifest("0.10.0", "0.10.0"),
      },
      { id: "code", files: ["plugins/prove/src/plugin.ts"], plans: new Map(), text: () => "changed", before: () => "old" },
    ];
    expect([...changedPaths(steps)].sort()).toEqual(["plugins/prove/src/plugin.ts"]);
  });

  it("keeps a manifest in the change when it also changed something else", () => {
    const before = manifest("0.10.0", "0.10.0");
    const after = manifest("0.11.0", "0.11.0", { description: "moved" });
    const steps: Step[] = [
      { id: "real", files: ["plugins/prove/package.json"], plans: new Map(), text: () => after, before: () => before },
    ];
    expect([...changedPaths(steps)]).toEqual(["plugins/prove/package.json"]);
  });
});

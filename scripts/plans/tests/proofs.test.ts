import { describe, expect, it } from "vitest";
import {
  proofExecutionProblems,
  type ProofExecutionInput,
  type ExecutedTest,
} from "../proofs.js";
import { heldProblems } from "../held.js";

const EXECUTED: ExecutedTest[] = [
  {
    file: "plugins/concurrent-engine/tests/lanes.test.ts",
    name: "A1: preserves successful sibling folds",
    status: "passed",
  },
  {
    file: "plugins/concurrent-engine/tests/lanes.test.ts",
    name: "A1: preserves sibling folds across multiple failures",
    status: "passed",
  },
  {
    file: "plugins/concurrent-engine/tests/lanes.test.ts",
    name: "A2: does not retry already completed lane",
    status: "passed",
  },
];

function makeProofInput(overrides: Partial<ProofExecutionInput> = {}): ProofExecutionInput {
  return {
    planFile: "docs/design/lanes.md",
    criteria: [
      {
        id: "A1",
        proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
      },
      {
        id: "A2",
        proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A2",
      },
    ],
    executedTests: EXECUTED,
    requiredAssertions: new Set(["engine.finishes_the_tick_when_a_channel_throws"]),
    exists: () => true,
    evidenceDigests: {
      "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:test-v1",
      "plugins/concurrent-engine/src/lanes.ts": "sha256:impl-v1",
    },
    currentDigests: {
      "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:test-v1",
      "plugins/concurrent-engine/src/lanes.ts": "sha256:impl-v1",
    },
    environment: {
      ci: false,
      env: {},
      builtDist: true,
    },
    ...overrides,
  };
}

describe("Criterion-level proofs", () => {
  it("rejects a delivered criterion whose proof file exists but contains no corresponding test", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        executedTests: [EXECUTED[2]!],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/A1.*no executed test|matches no/i);
  });

  it("rejects a proof selector that matches no executed test", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        criteria: [
          {
            id: "A1",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#nonexistent-selector",
          },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/nonexistent-selector/);
  });

  it("rejects duplicate or ambiguous proof references", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        criteria: [
          { id: "A1", proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1" },
          { id: "A2", proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1" },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/duplicate|ambiguous/i);
  });

  it("rejects skipped required assertions or tests", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        executedTests: [
          ...EXECUTED.slice(0, 2),
          {
            file: "plugins/concurrent-engine/tests/lanes.test.ts",
            name: "A2: does not retry already completed lane",
            status: "skipped",
          },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/skipped/i);
  });

  it("rejects evidence produced against stale implementation or test contents", () => {
    const staleImpl = proofExecutionProblems(
      makeProofInput({
        currentDigests: {
          "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:test-v1",
          "plugins/concurrent-engine/src/lanes.ts": "sha256:impl-v2",
        },
      }),
    );
    expect(staleImpl.join("\n")).toMatch(/stale|digest/i);

    const staleTest = proofExecutionProblems(
      makeProofInput({
        currentDigests: {
          "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:test-v2",
          "plugins/concurrent-engine/src/lanes.ts": "sha256:impl-v1",
        },
      }),
    );
    expect(staleTest.join("\n")).toMatch(/stale|digest/i);
  });

  it("accepts multiple tests proving one criterion", () => {
    expect(proofExecutionProblems(makeProofInput())).toEqual([]);
  });

  it("accepts existing assertion and property proof mechanisms without weakening them", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        criteria: [
          { id: "A1", proof: "assertion:engine.finishes_the_tick_when_a_channel_throws" },
          { id: "A2", proof: "property:packages/core/tests/diagram-writer.property.test.ts#a_label_is_dropped" },
        ],
      }),
    );
    expect(problems).toEqual([]);
  });
});

describe("Proof boundaries and environments", () => {
  it("rejects evidence produced in an environment incompatible with the declared proof boundary", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        criteria: [
          {
            id: "A1",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
            boundary: "supervisor",
          },
        ],
        environment: {
          ci: false,
          env: { AMY_SUPERVISOR: "none" },
          builtDist: true,
        },
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/supervisor|AMY_SUPERVISOR/i);
  });

  it("leaves CI-only obligations pending locally rather than falsely green", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        criteria: [
          {
            id: "A1",
            proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
            boundary: "supervisor",
            ciOnly: true,
          },
        ],
        executedTests: [
          {
            file: "plugins/concurrent-engine/tests/lanes.test.ts",
            name: "A1: preserves successful sibling folds",
            status: "skipped",
          },
        ],
        environment: {
          ci: false,
          env: {},
          builtDist: true,
        },
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/pending|CI-only/i);
  });
});

describe("Proof integrity", () => {
  it("rejects changes that silently weaken the required proof set during execution", () => {
    const before = `---
sources: [{ id: S1, kind: decision, said: "x" }]
touches: [packages/core/src/a.ts, packages/core/tests/a.test.ts]
criteria:
  - { id: A1, statement: "holds", proof: "deferred:property:packages/core/tests/a.property.test.ts#mut1", falsifiers: [mut1], sources: [S1] }
crosses: [{ mechanism: diagram, answer: n/a, why: "unrelated" }]
guarantee: [{ holds: "a", not_against: "b" }]
exit: "done"
---
# Plan
`;
    const weakened = before.replace(
      'proof: "deferred:property:packages/core/tests/a.property.test.ts#mut1", falsifiers: [mut1]',
      'proof: "test:packages/core/tests/a.test.ts#A1"',
    );
    const result = heldProblems({
      atBase: (file) => (file === "plans/a.md" ? before : undefined),
      steps: [
        { id: "c1", files: ["packages/core/src/a.ts"], plans: new Map() },
        {
          id: "c2",
          files: ["plans/a.md", "docs/design/a.md"],
          plans: new Map([
            ["plans/a.md", undefined],
            ["docs/design/a.md", weakened],
          ]),
        },
      ],
    });
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.problems.join("\n")).toMatch(/proof|declaration|weaken|criteria/i);
  });

  it("accepts legitimate test corrections after revalidation against the updated baseline", () => {
    const problems = proofExecutionProblems(
      makeProofInput({
        evidenceDigests: {
          "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:test-v2-revalidated",
          "plugins/concurrent-engine/src/lanes.ts": "sha256:impl-v1",
        },
        currentDigests: {
          "plugins/concurrent-engine/tests/lanes.test.ts": "sha256:test-v2-revalidated",
          "plugins/concurrent-engine/src/lanes.ts": "sha256:impl-v1",
        },
      }),
    );
    expect(problems).toEqual([]);
  });
});

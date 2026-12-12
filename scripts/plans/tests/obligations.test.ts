import { describe, expect, it } from "vitest";
import {
  obligationProblems,
  type ObligationInput,
  type MechanismCatalogEntry,
} from "../obligations.js";

const CATALOG: MechanismCatalogEntry[] = [
  {
    id: "process-locks",
    paths: ["packages/core/src/process-lock.ts"],
    obligations: ["mutual-exclusion", "lock-lifetime", "interruption", "release"],
  },
  {
    id: "install-and-update",
    paths: ["packages/cli/src/update.ts", "packages/cli/src/auto-update.ts"],
    obligations: ["partial-failure", "rollback", "installation-consistency", "recovery"],
  },
];

function makeInput(overrides: Partial<ObligationInput> = {}): ObligationInput {
  return {
    planFile: "plans/update-fix.md",
    touches: ["packages/cli/src/update.ts"],
    criteria: [
      { id: "A1", proof: "deferred:test:packages/cli/tests/update.test.ts#A1" },
      { id: "A2", proof: "deferred:test:packages/cli/tests/update.test.ts#A2" },
    ],
    crosses: [
      {
        mechanism: "install-and-update",
        answer: "works",
        proof: "deferred:A1",
        obligations: {
          "partial-failure": "A1",
          rollback: "A2",
          "installation-consistency": "A2",
          recovery: "A1",
        },
      },
    ],
    failures: [
      {
        step: "update",
        when: "boot check fails",
        goes_to: "rollback restores previous version",
        criteria: ["A2"],
      },
    ],
    catalog: CATALOG,
    ...overrides,
  };
}

describe("Mechanism crossings and obligations", () => {
  it("rejects failure declarations that reference nonexistent criteria", () => {
    const problems = obligationProblems(
      makeInput({
        failures: [
          {
            step: "update",
            when: "boot check fails",
            goes_to: "rollback",
            criteria: ["A99"],
          },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/A99/);
  });

  it("rejects applicable mechanism obligations with no corresponding proof", () => {
    const problems = obligationProblems(
      makeInput({
        crosses: [
          {
            mechanism: "install-and-update",
            answer: "works",
            proof: "deferred:A1",
            obligations: {
              "partial-failure": "A1",
            },
          },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/rollback/);
  });

  it("rejects unsupported or unexplained n/a declarations", () => {
    const emptyWhy = obligationProblems(
      makeInput({
        crosses: [
          {
            mechanism: "install-and-update",
            answer: "n/a",
            why: "   ",
          },
        ],
      }),
    );
    expect(emptyWhy.join("\n")).toMatch(/n\/a|justification|why/i);

    const genericWhy = obligationProblems(
      makeInput({
        crosses: [
          {
            mechanism: "install-and-update",
            answer: "n/a",
            why: "n/a",
          },
        ],
      }),
    );
    expect(genericWhy.join("\n")).toMatch(/n\/a|justification|why/i);
  });

  it("accepts explicitly justified non-applicable obligations", () => {
    const problems = obligationProblems(
      makeInput({
        crosses: [
          {
            mechanism: "install-and-update",
            answer: "works",
            proof: "deferred:A1",
            obligations: {
              "partial-failure": "A1",
              rollback: "A2",
              "installation-consistency": "n/a: read-only check never mutates installed files",
              recovery: "A1",
            },
          },
        ],
      }),
    );
    expect(problems).toEqual([]);
  });
});

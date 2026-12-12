import { describe, expect, it } from "vitest";
import {
  falsifierProblems,
  type FalsifierInput,
  type FalsifierRun,
} from "../falsifiers.js";

function makeInput(overrides: Partial<FalsifierInput> = {}): FalsifierInput {
  return {
    planFile: "docs/design/lanes.md",
    criteria: [
      {
        id: "A1",
        statement: "A failed lane preserves successful sibling folds.",
        proof: "test:plugins/concurrent-engine/tests/lanes.test.ts#A1",
        falsifiers: [
          "discard_successful_sibling_folds",
          "stop_folding_after_first_failure",
        ],
      },
    ],
    unmodifiedPassed: true,
    runs: [
      {
        criterionId: "A1",
        falsifier: "discard_successful_sibling_folds",
        outcome: "failed_as_expected",
        failureKind: "assertion",
        mutatedProduction: true,
      },
      {
        criterionId: "A1",
        falsifier: "stop_folding_after_first_failure",
        outcome: "failed_as_expected",
        failureKind: "assertion",
        mutatedProduction: true,
      },
    ],
    ...overrides,
  };
}

describe("Falsification", () => {
  it("rejects a falsifier that is not exercised", () => {
    const problems = falsifierProblems(
      makeInput({
        runs: [makeInput().runs[0]!],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/stop_folding_after_first_failure.*not exercised/i);
  });

  it("rejects a falsifier that leaves its target proof passing", () => {
    const problems = falsifierProblems(
      makeInput({
        runs: [
          makeInput().runs[0]!,
          {
            criterionId: "A1",
            falsifier: "stop_folding_after_first_failure",
            outcome: "passed_unexpectedly",
            mutatedProduction: true,
          },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/stop_folding_after_first_failure.*passing|passed/i);
  });

  it("rejects a mutation whose only failure is unrelated infrastructure or compilation failure unless explicitly contracted", () => {
    const infraRun: FalsifierRun = {
      criterionId: "A1",
      falsifier: "stop_folding_after_first_failure",
      outcome: "failed_as_expected",
      failureKind: "infrastructure",
      mutatedProduction: true,
    };
    expect(
      falsifierProblems(makeInput({ runs: [makeInput().runs[0]!, infraRun] })).join("\n"),
    ).toMatch(/infrastructure/i);

    const compileRun: FalsifierRun = {
      criterionId: "A1",
      falsifier: "stop_folding_after_first_failure",
      outcome: "failed_as_expected",
      failureKind: "compile_error",
      mutatedProduction: true,
    };
    expect(
      falsifierProblems(makeInput({ runs: [makeInput().runs[0]!, compileRun] })).join("\n"),
    ).toMatch(/compile_error/i);

    // Explicitly contracted compile failure is accepted.
    const contractedCompile: FalsifierRun = {
      ...compileRun,
      contractedFailureKind: "compile_error",
    };
    expect(falsifierProblems(makeInput({ runs: [makeInput().runs[0]!, contractedCompile] }))).toEqual([]);
  });

  it("rejects a falsifier that artificially fails the test rather than violating the production guarantee", () => {
    const problems = falsifierProblems(
      makeInput({
        runs: [
          makeInput().runs[0]!,
          {
            criterionId: "A1",
            falsifier: "stop_folding_after_first_failure",
            outcome: "failed_as_expected",
            failureKind: "assertion",
            mutatedProduction: false,
            artificialTestFailure: true,
          },
        ],
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/artificial|production/i);
  });

  it("accepts multiple relevant falsifiers for the same criterion", () => {
    expect(falsifierProblems(makeInput())).toEqual([]);
  });

  it("preserves the existing property falsifier guarantees", () => {
    const problems = falsifierProblems(
      makeInput({
        criteria: [
          {
            id: "A1",
            statement: "Round-trips every accepted diagram.",
            proof: "property:packages/core/tests/diagram-writer.property.test.ts#a_label_is_dropped",
          },
        ],
        runs: [
          {
            criterionId: "A1",
            falsifier: "a_label_is_dropped",
            outcome: "failed_as_expected",
            failureKind: "assertion",
            mutatedProduction: true,
          },
        ],
      }),
    );
    expect(problems).toEqual([]);

    const missingPropertyRun = falsifierProblems(
      makeInput({
        criteria: [
          {
            id: "A1",
            statement: "Round-trips every accepted diagram.",
            proof: "property:packages/core/tests/diagram-writer.property.test.ts#a_label_is_dropped",
          },
        ],
        runs: [],
      }),
    );
    expect(missingPropertyRun.join("\n")).toMatch(/a_label_is_dropped/);
  });
});

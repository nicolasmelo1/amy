/** Observed execution of a single declared falsifier against its target proof. */
export interface FalsifierRun {
  readonly criterionId: string;
  readonly falsifier: string;
  readonly outcome: "failed_as_expected" | "passed_unexpectedly";
  readonly failureKind?: "assertion" | "infrastructure" | "compile_error" | "timeout";
  readonly contractedFailureKind?: "compile_error" | "infrastructure";
  readonly mutatedProduction: boolean;
  readonly artificialTestFailure?: boolean;
}

export interface FalsifierCriterion {
  readonly id: string;
  readonly statement: string;
  readonly proof: string;
  readonly falsifiers?: readonly string[];
}

export interface FalsifierInput {
  readonly planFile: string;
  readonly criteria: readonly FalsifierCriterion[];
  readonly unmodifiedPassed: boolean;
  readonly runs: readonly FalsifierRun[];
}

const PROPERTY_FALSIFIER = /\bproperty:[^\s#,;"]*#([^\s,;"]+)/g;

function declaredFalsifiersOf(criterion: FalsifierCriterion): string[] {
  const names = new Set<string>(criterion.falsifiers ?? []);
  for (const [, name] of criterion.proof.matchAll(PROPERTY_FALSIFIER)) {
    if (name) names.add(name.replace(/[,.;]+$/, ""));
  }
  return [...names];
}

function validateRun(planFile: string, criterionId: string, name: string, run: FalsifierRun | undefined): string[] {
  if (!run) {
    return [`${planFile} ${criterionId}: falsifier ${name} was not exercised`];
  }
  if (run.outcome === "passed_unexpectedly") {
    return [`${planFile} ${criterionId}: falsifier ${name} left its target proof passing`];
  }
  if (run.artificialTestFailure || !run.mutatedProduction) {
    return [`${planFile} ${criterionId}: falsifier ${name} must violate production behavior, not artificially fail the test`];
  }
  if (run.failureKind === "infrastructure" || run.failureKind === "compile_error" || run.failureKind === "timeout") {
    if (run.contractedFailureKind !== run.failureKind) {
      return [`${planFile} ${criterionId}: falsifier ${name} failed due to ${run.failureKind} rather than the target guarantee`];
    }
  }
  return [];
}

/** Validates that unmodified proofs pass and every declared falsifier is exercised and rejected. */
export function falsifierProblems(input: FalsifierInput): string[] {
  const problems: string[] = [];
  if (!input.unmodifiedPassed) {
    problems.push(`${input.planFile}: unmodified implementation must pass before falsification`);
  }
  const byKey = new Map(input.runs.map((r) => [`${r.criterionId}:${r.falsifier}`, r]));

  for (const criterion of input.criteria) {
    for (const name of declaredFalsifiersOf(criterion)) {
      problems.push(...validateRun(input.planFile, criterion.id, name, byKey.get(`${criterion.id}:${name}`)));
    }
  }
  return problems;
}

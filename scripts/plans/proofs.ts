/** One test case observed from an actual test runner execution. */
export interface ExecutedTest {
  readonly file: string;
  readonly name: string;
  readonly status: "passed" | "failed" | "skipped" | "pending";
}

export interface ProofCriterion {
  readonly id: string;
  readonly proof: string;
  readonly boundary?: "supervisor" | "built-cli" | "restart" | "durability" | "concurrency" | "property" | "unit";
  readonly ciOnly?: boolean;
}

export interface ExecutionEnvironment {
  readonly ci: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly builtDist: boolean;
}

export interface ProofExecutionInput {
  readonly planFile: string;
  readonly criteria: readonly ProofCriterion[];
  readonly executedTests: readonly ExecutedTest[];
  readonly requiredAssertions: ReadonlySet<string>;
  readonly exists: (file: string) => boolean;
  readonly evidenceDigests: Readonly<Record<string, string>>;
  readonly currentDigests: Readonly<Record<string, string>>;
  readonly environment: ExecutionEnvironment;
}

const PROOF_TOKEN = /\b(assertion|test|property|command|deferred|unspecified):(\S+)/g;

function checkDigests(input: ProofExecutionInput): string[] {
  const problems: string[] = [];
  for (const [file, current] of Object.entries(input.currentDigests)) {
    const recorded = input.evidenceDigests[file];
    if (recorded === undefined || recorded !== current) {
      problems.push(`${input.planFile}: evidence digest for ${file} is stale (re-run proofs to refresh)`);
    }
  }
  return problems;
}

function checkBoundary(planFile: string, criterion: ProofCriterion, env: ExecutionEnvironment): string[] {
  const problems: string[] = [];
  if (criterion.boundary === "supervisor" && env.env.AMY_SUPERVISOR === "none") {
    problems.push(`${planFile} ${criterion.id}: supervisor boundary cannot be proven with AMY_SUPERVISOR=none`);
  }
  if (criterion.boundary === "built-cli" && !env.builtDist) {
    problems.push(`${planFile} ${criterion.id}: built-cli boundary requires built dist artifacts`);
  }
  if (criterion.ciOnly && !env.ci) {
    problems.push(`${planFile} ${criterion.id}: CI-only proof obligation is pending locally`);
  }
  return problems;
}

function checkTestSelector(
  planFile: string,
  criterionId: string,
  target: string,
  input: ProofExecutionInput,
): string[] {
  const hash = target.lastIndexOf("#");
  const file = hash < 0 ? target : target.slice(0, hash);
  const selector = hash < 0 ? "" : target.slice(hash + 1);

  if (!input.exists(file)) {
    return [`${planFile} ${criterionId}: proof file ${file} does not exist`];
  }
  const matches = input.executedTests.filter((t) => {
    if (t.file !== file) return false;
    return selector === "" ? true : t.name.includes(selector);
  });
  if (matches.length === 0) {
    const label = selector === "" ? file : `${file}#${selector}`;
    return [`${planFile} ${criterionId}: proof selector ${label} matches no executed test`];
  }
  const problems: string[] = [];
  for (const match of matches) {
    if (match.status === "skipped" || match.status === "pending") {
      problems.push(`${planFile} ${criterionId}: required test "${match.name}" was ${match.status}`);
    } else if (match.status === "failed") {
      problems.push(`${planFile} ${criterionId}: required test "${match.name}" failed`);
    }
  }
  return problems;
}

function checkProofToken(
  kind: string,
  target: string,
  criterionId: string,
  seenSelectors: Map<string, string>,
  input: ProofExecutionInput,
): string[] {
  if (kind === "deferred" || kind === "unspecified") {
    return [`${input.planFile} ${criterionId}: proof is still ${kind}`];
  }
  if (kind === "assertion") {
    return input.requiredAssertions.has(target)
      ? []
      : [`${input.planFile} ${criterionId}: assertion ${target} is not required by any gate`];
  }
  if (kind === "property") {
    const hash = target.lastIndexOf("#");
    const file = hash < 0 ? target : target.slice(0, hash);
    if (hash < 0 || hash === target.length - 1) return [`${input.planFile} ${criterionId}: property ${file} names no falsifier`];
    return input.exists(file) ? [] : [`${input.planFile} ${criterionId}: property file ${file} does not exist`];
  }
  if (kind === "test") {
    const prior = seenSelectors.get(target);
    const dup = prior !== undefined && prior !== criterionId
      ? [`${input.planFile} ${criterionId}: duplicate or ambiguous proof reference ${target} (already used by ${prior})`]
      : [];
    if (prior === undefined) seenSelectors.set(target, criterionId);
    return [...dup, ...checkTestSelector(input.planFile, criterionId, target, input)];
  }
  return [];
}

/** Validates criterion-level proofs against actual runner results, digests, and boundaries. */
export function proofExecutionProblems(input: ProofExecutionInput): string[] {
  const problems: string[] = [...checkDigests(input)];
  const seenSelectors = new Map<string, string>();

  for (const criterion of input.criteria) {
    problems.push(...checkBoundary(input.planFile, criterion, input.environment));
    const tokens = [...criterion.proof.matchAll(PROOF_TOKEN)];
    if (tokens.length === 0) {
      problems.push(`${input.planFile} ${criterion.id}: declares no recognized proof`);
      continue;
    }
    for (const [, kind, rawTarget] of tokens) {
      problems.push(...checkProofToken(kind!, rawTarget!.replace(/[,.;]+$/, ""), criterion.id, seenSelectors, input));
    }
  }

  return problems;
}

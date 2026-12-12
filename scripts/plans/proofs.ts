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
  readonly observedBoundaries?: readonly string[];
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
  const entries = Object.entries(input.currentDigests);
  if (entries.length === 0) {
    return [`${input.planFile}: missing current digest snapshot (empty digest map cannot bypass staleness)`];
  }
  for (const [file, current] of entries) {
    const recorded = input.evidenceDigests[file];
    if (recorded === undefined || recorded !== current) {
      problems.push(`${input.planFile}: evidence digest for ${file} is stale (re-run proofs to refresh)`);
    }
  }
  return problems;
}

function checkBoundary(planFile: string, criterion: ProofCriterion, env: ExecutionEnvironment): string[] {
  const problems: string[] = [];
  const observed = new Set(env.observedBoundaries ?? []);
  if (criterion.boundary === "supervisor") {
    if (env.env.AMY_SUPERVISOR === "none") {
      problems.push(`${planFile} ${criterion.id}: supervisor boundary cannot be proven with AMY_SUPERVISOR=none`);
    } else if (!observed.has("supervisor")) {
      problems.push(`${planFile} ${criterion.id}: supervisor boundary requires positive observed supervisor execution evidence`);
    }
  }
  if (criterion.boundary === "built-cli" && !observed.has("built-cli")) {
    problems.push(`${planFile} ${criterion.id}: built-cli boundary requires positive observed built-cli execution evidence`);
  }
  if (criterion.ciOnly && !env.ci) {
    problems.push(`${planFile} ${criterion.id}: CI-only proof obligation is pending locally`);
  }
  return problems;
}

export function matchesSelector(testName: string, selector: string): boolean {
  if (selector === "") return true;
  const idx = testName.indexOf(selector);
  if (idx < 0) return false;
  const before = idx > 0 ? testName[idx - 1]! : " ";
  const after = idx + selector.length < testName.length ? testName[idx + selector.length]! : " ";
  return !/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after);
}

function checkTestSelector(
  planFile: string,
  criterionId: string,
  target: string,
  input: ProofExecutionInput,
  claimedTests: Map<string, string>,
): string[] {
  const hash = target.lastIndexOf("#");
  const file = hash < 0 ? target : target.slice(0, hash);
  const selector = hash < 0 ? "" : target.slice(hash + 1);

  if (!input.exists(file)) {
    return [`${planFile} ${criterionId}: proof file ${file} does not exist`];
  }
  const matches = input.executedTests.filter((t) => t.file === file && matchesSelector(t.name, selector));
  if (matches.length === 0) {
    const label = selector === "" ? file : `${file}#${selector}`;
    return [`${planFile} ${criterionId}: proof selector ${label} matches no executed test`];
  }
  const problems: string[] = [];
  for (const match of matches) {
    const key = `${match.file}::${match.name}`;
    const owner = claimedTests.get(key);
    if (owner !== undefined && owner !== criterionId) {
      problems.push(`${planFile} ${criterionId}: ambiguous selector resolves to the same test "${match.name}" as ${owner}`);
    } else {
      claimedTests.set(key, criterionId);
    }
    if (match.status === "skipped" || match.status === "pending") {
      problems.push(`${planFile} ${criterionId}: required test "${match.name}" was ${match.status}`);
    } else if (match.status === "failed") {
      problems.push(`${planFile} ${criterionId}: required test "${match.name}" failed`);
    }
  }
  return problems;
}

function checkPropertyProof(planFile: string, criterionId: string, target: string, exists: (f: string) => boolean): string[] {
  const hash = target.lastIndexOf("#");
  const file = hash < 0 ? target : target.slice(0, hash);
  if (hash < 0 || hash === target.length - 1) return [`${planFile} ${criterionId}: property ${file} names no falsifier`];
  return exists(file) ? [] : [`${planFile} ${criterionId}: property file ${file} does not exist`];
}

function checkProofToken(
  kind: string,
  target: string,
  criterionId: string,
  seenSelectors: Map<string, string>,
  claimedTests: Map<string, string>,
  input: ProofExecutionInput,
): string[] {
  if (kind === "deferred" || kind === "unspecified") return [`${input.planFile} ${criterionId}: proof is still ${kind}`];
  if (kind === "assertion") {
    return input.requiredAssertions.has(target)
      ? []
      : [`${input.planFile} ${criterionId}: assertion ${target} is not required by any gate`];
  }
  if (kind === "property") return checkPropertyProof(input.planFile, criterionId, target, input.exists);
  if (kind !== "test") return [];
  const prior = seenSelectors.get(target);
  const dup = prior !== undefined && prior !== criterionId
    ? [`${input.planFile} ${criterionId}: duplicate or ambiguous proof reference ${target} (already used by ${prior})`]
    : [];
  if (prior === undefined) seenSelectors.set(target, criterionId);
  return [...dup, ...checkTestSelector(input.planFile, criterionId, target, input, claimedTests)];
}

/** Validates criterion-level proofs against actual runner results, digests, and boundaries. */
export function proofExecutionProblems(input: ProofExecutionInput): string[] {
  const problems: string[] = [...checkDigests(input)];
  const seenSelectors = new Map<string, string>();
  const claimedTests = new Map<string, string>();

  for (const criterion of input.criteria) {
    problems.push(...checkBoundary(input.planFile, criterion, input.environment));
    const tokens = [...criterion.proof.matchAll(PROOF_TOKEN)];
    if (tokens.length === 0) {
      problems.push(`${input.planFile} ${criterion.id}: declares no recognized proof`);
      continue;
    }
    for (const [, kind, rawTarget] of tokens) {
      problems.push(...checkProofToken(kind!, rawTarget!.replace(/[,.;]+$/, ""), criterion.id, seenSelectors, claimedTests, input));
    }
  }

  return problems;
}

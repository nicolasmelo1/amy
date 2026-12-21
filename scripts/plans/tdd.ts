import yaml from "yaml";
import { isPlan, type Step } from "./held.js";

/** Observed test result recorded during the RED phase for one criterion. */
export interface RedCriterionResult {
  readonly criterionId: string;
  readonly proof: string;
  readonly status: "failed" | "passed" | "skipped" | "pending" | "unexecuted";
  readonly failureKind?: "assertion" | "expected_compile_error" | "infrastructure" | "timeout" | "unrelated";
  readonly expectedSymbol?: string;
  readonly alreadySatisfied?: boolean;
  readonly falsifierRejected?: string;
  readonly message?: string;
}

/** Content-addressed RED gate evidence anchored to a base commit and proof snapshot. */
export interface RedEvidence {
  readonly plan: string;
  readonly base: string;
  readonly proofDigests: Readonly<Record<string, string>>;
  readonly sourceDigests: Readonly<Record<string, string>>;
  readonly results: readonly RedCriterionResult[];
}

export interface TddInput {
  readonly planFile: string;
  readonly planText: string;
  readonly base: string;
  readonly steps: readonly Step[];
  readonly redEvidence?: RedEvidence;
  readonly currentProofDigests: Readonly<Record<string, string>>;
  readonly baseSourceDigests: Readonly<Record<string, string>>;
}

interface DeclaredCriterion {
  readonly id: string;
  readonly proof: string;
}

const PROOF_PATH = /\b(?:test|property):([^\s#,;"]*)/g;

/** Extracts declared criteria and their referenced proof file paths from a plan. */
function parseCriteria(planText: string): { criteria: DeclaredCriterion[]; proofFiles: Set<string> } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(planText);
  if (!match) return { criteria: [], proofFiles: new Set() };
  const parsed = yaml.parse(match[1]!) as { criteria?: Array<{ id?: unknown; proof?: unknown }> } | null;
  const raw = Array.isArray(parsed?.criteria) ? parsed.criteria : [];
  const criteria: DeclaredCriterion[] = [];
  const proofFiles = new Set<string>();
  for (const item of raw) {
    if (typeof item?.id !== "string" || typeof item?.proof !== "string") continue;
    criteria.push({ id: item.id, proof: item.proof });
    for (const [, cited] of item.proof.matchAll(PROOF_PATH)) {
      if (cited) proofFiles.add(cited.replace(/[.]+$/, ""));
    }
  }
  return { criteria, proofFiles };
}

const PROOF_PREFIXES = [".software-factory/evidence/", "packages/test-fixtures/"];
const INCIDENTAL_PREFIXES = [".changeset/", "registry/", ".software-factory/locks/", ".software-factory/proof-evidence/"];
const INCIDENTAL_EXACT = new Set([
  "docs/manifest.json",
  "docs/changelog/index.md",
  ".software-factory/catalog.lock.json",
  "scripts/duplication-baseline.json",
]);

/** Sealed gate manifests and scenario run reports are generated after implementation by `sf seal`. */
function isIncidental(file: string): boolean {
  if (INCIDENTAL_EXACT.has(file)) return true;
  if (INCIDENTAL_PREFIXES.some((p) => file.startsWith(p))) return true;
  return /^\.software-factory\/evidence\/[^/]+\.json$/.test(file);
}

/** Classifies a path as grooming, proof infrastructure, incidental, or production behavior. */
export function classifyPath(file: string, declaredProofFiles: ReadonlySet<string>): "grooming" | "proof" | "incidental" | "production" {
  if (isPlan(file) || file === "plans/next-steps.md" || file === "docs/mechanisms.yaml") return "grooming";
  if (declaredProofFiles.has(file)) return "proof";
  if (isIncidental(file)) return "incidental";
  if (PROOF_PREFIXES.some((p) => file.startsWith(p))) return "proof";
  if (/(?:^|\/)tests\//.test(file) || /\.(?:test|spec)\.ts$/.test(file)) return "proof";
  return "production";
}

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;
const SEMVER_TOKEN = /\d+\.\d+\.\d+/g;

/** An object's keys in a stable order, so two manifests compare by content alone. */
function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, sortedKeys(entry)]),
  );
}

/** A manifest with the fields a version bump moves reduced to their shape. */
function withoutVersionBump(text: string): string {
  const parsed = JSON.parse(text) as unknown;
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return JSON.stringify(sortedKeys(parsed));
  const manifest: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
  delete manifest.version;
  for (const field of DEPENDENCY_FIELDS) {
    const dependencies = manifest[field];
    if (dependencies === null || typeof dependencies !== "object" || Array.isArray(dependencies)) continue;
    manifest[field] = Object.fromEntries(
      Object.entries(dependencies as Record<string, unknown>).map(([name, range]) => [
        name,
        name.startsWith("@amykit/") && typeof range === "string" ? range.replace(SEMVER_TOKEN, "v") : range,
      ]),
    );
  }
  return JSON.stringify(sortedKeys(manifest));
}

/**
 * Whether a manifest edit only moved versions: its own `version`, or the
 * range it names a workspace package by. A release bump rewrites every
 * manifest and changes nothing else; counting it as production would make
 * every in-flight plan that touches a package.json look like implementation
 * that skipped its proofs.
 */
export function isVersionOnlyManifestChange(before: string | undefined, after: string | undefined): boolean {
  if (before === undefined || after === undefined) return false;
  try {
    return withoutVersionBump(before) === withoutVersionBump(after);
  } catch {
    return false;
  }
}

/** The paths a change moved for a reason other than a version bump. */
export function changedPaths(steps: readonly Step[]): Set<string> {
  const changed = new Set<string>();
  for (const step of steps) {
    for (const file of step.files) {
      if (/(?:^|\/)package\.json$/.test(file) && isVersionOnlyManifestChange(step.before?.(file), step.text?.(file))) continue;
      changed.add(file);
    }
  }
  return changed;
}

function validateEvidenceSnapshots(input: TddInput, evidence: RedEvidence, proofFiles: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const expectedName = input.planFile.split("/").pop();
  const actualName = evidence.plan.split("/").pop();
  if (actualName !== expectedName) {
    problems.push(`${input.planFile}: RED evidence belongs to plan ${evidence.plan}, not ${input.planFile}`);
  }
  if (evidence.base !== input.base) {
    problems.push(`${input.planFile}: RED evidence base ${evidence.base} does not match current base ${input.base} (stale snapshot)`);
  }
  if (proofFiles.size > 0 && Object.keys(input.currentProofDigests).length === 0) {
    problems.push(`${input.planFile}: missing proof digest snapshot for declared proofs`);
  }
  for (const file of proofFiles) {
    const current = input.currentProofDigests[file];
    const recorded = evidence.proofDigests[file];
    if (current === undefined || recorded === undefined || recorded !== current) {
      problems.push(`${input.planFile}: RED evidence proof digest for ${file} does not match current snapshot`);
    }
  }
  for (const [file, digest] of Object.entries(input.baseSourceDigests)) {
    const recorded = evidence.sourceDigests[file];
    if (recorded === undefined || recorded !== digest) {
      problems.push(`${input.planFile}: RED evidence source digest for ${file} does not match base snapshot`);
    }
  }
  return problems;
}

const INVALID_RED_STATUSES = new Set(["skipped", "pending", "unexecuted"]);
const INVALID_RED_KINDS = new Set(["infrastructure", "timeout", "unrelated"]);

function validateCriterionResult(planFile: string, criterion: DeclaredCriterion, result: RedCriterionResult | undefined): string[] {
  if (!result) return [`${planFile}: RED evidence is missing criterion ${criterion.id}`];
  const declaredProof = criterion.proof.replace(/\bdeferred:/g, "");
  const recordedProof = result.proof.replace(/\bdeferred:/g, "");
  if (recordedProof !== declaredProof) {
    return [`${planFile}: RED evidence proof "${recordedProof}" does not match declared proof "${declaredProof}" for ${criterion.id}`];
  }
  if (INVALID_RED_STATUSES.has(result.status)) {
    return [`${planFile}: criterion ${criterion.id} has ${result.status} RED test status`];
  }
  if (result.status === "passed") {
    const verified = Boolean(result.alreadySatisfied && result.falsifierRejected?.trim());
    return verified ? [] : [`${planFile}: criterion ${criterion.id} passed in RED without rejecting a relevant falsifier`];
  }
  if (result.failureKind && INVALID_RED_KINDS.has(result.failureKind)) {
    return [`${planFile}: criterion ${criterion.id} failed due to ${result.failureKind}, which is not valid RED evidence`];
  }
  if (result.failureKind === "expected_compile_error" && !result.expectedSymbol?.trim()) {
    return [`${planFile}: criterion ${criterion.id} expected_compile_error must name expectedSymbol`];
  }
  return [];
}

interface StepScan {
  readonly firstProdIndex: number;
  readonly firstProofIndex: number;
  readonly firstRedEvidenceIndex: number;
  readonly redEvidenceModifiedAfterProd: boolean;
  readonly proofAfterProd: boolean;
  readonly seenProofsBeforeProd: ReadonlySet<string>;
}

function scanSteps(steps: readonly Step[], proofFiles: ReadonlySet<string>, redEvidenceFile: string): StepScan {
  const firstProdIndex = steps.findIndex((s) => s.files.some((f) => classifyPath(f, proofFiles) === "production"));
  const firstProofIndex = steps.findIndex((s) => s.files.some((f) => classifyPath(f, proofFiles) === "proof"));
  const firstRedEvidenceIndex = steps.findIndex((s) => s.files.includes(redEvidenceFile));
  const afterProd = firstProdIndex < 0 ? [] : steps.slice(firstProdIndex + 1);
  const beforeProd = firstProdIndex < 0 ? steps : steps.slice(0, firstProdIndex);
  const redEvidenceModifiedAfterProd = afterProd.some((s) => s.files.includes(redEvidenceFile));
  const proofAfterProd = afterProd.some((s) => s.files.some((f) => classifyPath(f, proofFiles) === "proof"));
  const seenProofsBeforeProd = new Set(beforeProd.flatMap((s) => s.files.filter((f) => proofFiles.has(f))));

  return { firstProdIndex, firstProofIndex, firstRedEvidenceIndex, redEvidenceModifiedAfterProd, proofAfterProd, seenProofsBeforeProd };
}

function productionGateProblems(planFile: string, scan: StepScan, proofFiles: ReadonlySet<string>, hasRedEvidence: boolean): string[] {
  if (scan.firstProdIndex < 0) return [];
  if (scan.firstProofIndex < 0) {
    return [`${planFile}: production changes introduced before declared proofs were implemented`];
  }
  if (!hasRedEvidence) {
    const msg = scan.firstProofIndex === scan.firstProdIndex
      ? "production and proof changes are mixed without content-addressed RED evidence"
      : "production changes require validated RED gate evidence";
    return [`${planFile}: ${msg}`];
  }
  if (scan.firstProofIndex >= scan.firstProdIndex) return [];
  return [...proofFiles]
    .filter((file) => !scan.seenProofsBeforeProd.has(file))
    .map((file) => `${planFile}: production changes began before all declared proofs were committed (missing ${file})`);
}

function orderingProblems(planFile: string, scan: StepScan, proofFiles: ReadonlySet<string>, hasRedEvidence: boolean): string[] {
  const problems: string[] = [];
  if (scan.firstRedEvidenceIndex >= 0 && scan.firstProdIndex >= 0 && scan.firstRedEvidenceIndex >= scan.firstProdIndex) {
    problems.push(`${planFile}: RED evidence must be committed strictly before production implementation`);
  }
  if (scan.redEvidenceModifiedAfterProd) {
    problems.push(`${planFile}: RED evidence was modified after production implementation; placeholder replacement is not accepted`);
  }
  if (scan.proofAfterProd) {
    problems.push(`${planFile}: proof changes were introduced after production implementation; proofs must precede production code`);
  }
  return [...problems, ...productionGateProblems(planFile, scan, proofFiles, hasRedEvidence)];
}

/** Evaluates deterministic TDD ordering and RED gate evidence for a plan in execution. */
export function tddProblems(input: TddInput): string[] {
  const { criteria, proofFiles } = parseCriteria(input.planText);
  const slug = input.planFile.split("/").pop()?.replace(/\.md$/, "") ?? "";
  const scan = scanSteps(input.steps, proofFiles, `.software-factory/proof-evidence/${slug}.red.json`);
  const problems = orderingProblems(input.planFile, scan, proofFiles, Boolean(input.redEvidence));

  if (input.redEvidence) {
    problems.push(...validateEvidenceSnapshots(input, input.redEvidence, proofFiles));
    const byId = new Map(input.redEvidence.results.map((r) => [r.criterionId, r]));
    for (const criterion of criteria) {
      problems.push(...validateCriterionResult(input.planFile, criterion, byId.get(criterion.id)));
    }
  }

  return problems;
}

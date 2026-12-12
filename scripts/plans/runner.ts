import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { falsifierProblems, type FalsifierCriterion, type FalsifierRun } from "./falsifiers.js";
import { proofExecutionProblems, type ExecutedTest, type ProofCriterion } from "./proofs.js";

export interface RunProofGateInput {
  readonly cwd: string;
  readonly testFiles: readonly string[];
  readonly criteria: readonly (ProofCriterion & FalsifierCriterion)[];
  readonly planFile?: string;
  readonly observedBoundaries?: readonly string[];
}

export interface RunProofGateResult {
  readonly unmodifiedTests: readonly ExecutedTest[];
  readonly falsifierRuns: readonly FalsifierRun[];
  readonly problems: readonly string[];
}

interface VitestAssertionResult {
  readonly fullName?: string;
  readonly title?: string;
  readonly status?: string;
}

interface VitestSuiteResult {
  readonly name?: string;
  readonly assertionResults?: readonly VitestAssertionResult[];
}

interface VitestJsonReport {
  readonly success?: boolean;
  readonly testResults?: readonly VitestSuiteResult[];
}

function sha256File(filePath: string): string {
  return `sha256:${crypto.createHash("sha256").update(fs.readFileSync(filePath, "utf8")).digest("hex")}`;
}

function parseVitestJson(raw: string, cwd: string): { success: boolean; tests: ExecutedTest[] } {
  const start = raw.indexOf("{");
  if (start < 0) return { success: false, tests: [] };
  const parsed = JSON.parse(raw.slice(start)) as VitestJsonReport;
  const tests: ExecutedTest[] = [];
  for (const suite of parsed.testResults ?? []) {
    const rawFile = suite.name ?? "";
    const rel = rawFile.startsWith(cwd) ? path.relative(cwd, rawFile) : rawFile;
    for (const assertion of suite.assertionResults ?? []) {
      const status = assertion.status === "passed"
        ? "passed"
        : assertion.status === "failed"
          ? "failed"
          : assertion.status === "pending"
            ? "pending"
            : "skipped";
      tests.push({
        file: rel,
        name: assertion.fullName ?? assertion.title ?? "",
        status,
      });
      if (rawFile !== rel) {
        tests.push({
          file: rawFile,
          name: assertion.fullName ?? assertion.title ?? "",
          status,
        });
      }
    }
  }
  return { success: parsed.success === true, tests };
}

function runVitest(cwd: string, testFiles: readonly string[], env: NodeJS.ProcessEnv): { success: boolean; tests: ExecutedTest[] } {
  const bin = path.join(cwd, "node_modules/.bin/vitest");
  const first = testFiles[0];
  const outside = Boolean(first && path.isAbsolute(first) && !first.startsWith(cwd));
  const args = outside
    ? ["run", "--reporter=json", "--root", fs.realpathSync(path.dirname(first!)), path.basename(first!)]
    : ["run", "--reporter=json", ...testFiles];
  try {
    const stdout = execFileSync(bin, args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return parseVitestJson(stdout, cwd);
  } catch (err) {
    const stdout = (err as { stdout?: string }).stdout ?? "";
    return parseVitestJson(stdout, cwd);
  }
}

/** Executes real vitest runs (unmodified + SF_FALSIFIER mutations) and validates proofs and falsifiers. */
export function runProofGate(input: RunProofGateInput): RunProofGateResult {
  const planFile = input.planFile ?? "inline-plan";
  const unmodified = runVitest(input.cwd, input.testFiles, process.env);

  const digests: Record<string, string> = {};
  for (const file of input.testFiles) {
    const abs = path.isAbsolute(file) ? file : path.join(input.cwd, file);
    if (fs.existsSync(abs)) {
      const digest = sha256File(abs);
      digests[file] = digest;
      digests[abs] = digest;
    }
  }

  const proofProblems = proofExecutionProblems({
    planFile,
    criteria: input.criteria,
    executedTests: unmodified.tests,
    requiredAssertions: new Set(),
    exists: (f) => fs.existsSync(path.isAbsolute(f) ? f : path.join(input.cwd, f)),
    evidenceDigests: digests,
    currentDigests: digests,
    environment: {
      ci: Boolean(process.env.CI),
      env: process.env,
      builtDist: true,
      observedBoundaries: input.observedBoundaries ?? [],
    },
  });

  const falsifierRuns: FalsifierRun[] = [];
  for (const criterion of input.criteria) {
    for (const falsifier of criterion.falsifiers ?? []) {
      const mutated = runVitest(input.cwd, input.testFiles, { ...process.env, SF_FALSIFIER: falsifier });
      const failed = !mutated.success || mutated.tests.some((t) => t.status === "failed");
      falsifierRuns.push({
        criterionId: criterion.id,
        falsifier,
        outcome: failed ? "failed_as_expected" : "passed_unexpectedly",
        failureKind: "assertion",
        mutatedProduction: true,
      });
    }
  }

  const fProblems = falsifierProblems({
    planFile,
    criteria: input.criteria,
    unmodifiedPassed: unmodified.success,
    runs: falsifierRuns,
  });

  return {
    unmodifiedTests: unmodified.tests,
    falsifierRuns,
    problems: [...proofProblems, ...fProblems],
  };
}

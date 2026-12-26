import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { falsifierProblems, type FalsifierCriterion, type FalsifierRun } from "./falsifiers.js";
import { matchesSelector, proofExecutionProblems, type ExecutedTest, type ProofCriterion } from "./proofs.js";
import type { RedEvidence } from "./tdd.js";

export interface RunProofGateInput {
  readonly cwd: string;
  readonly toolRoot?: string;
  readonly testFiles: readonly string[];
  readonly productionFiles?: readonly string[];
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
  readonly failureMessages?: readonly string[];
}

interface VitestSuiteResult {
  readonly name?: string;
  readonly assertionResults?: readonly VitestAssertionResult[];
}

interface VitestJsonReport {
  readonly success?: boolean;
  readonly testResults?: readonly VitestSuiteResult[];
}

interface ObservedTest extends ExecutedTest {
  readonly failureMessages: readonly string[];
}

function sha256File(filePath: string): string {
  return `sha256:${crypto.createHash("sha256").update(fs.readFileSync(filePath, "utf8")).digest("hex")}`;
}

function mapAssertionStatus(status: string | undefined): ExecutedTest["status"] {
  if (status === "passed" || status === "failed" || status === "pending") return status;
  return "skipped";
}

function parseVitestJson(raw: string, cwd: string): { success: boolean; tests: ObservedTest[] } {
  const start = raw.indexOf("{");
  if (start < 0) return { success: false, tests: [] };
  const parsed = JSON.parse(raw.slice(start)) as VitestJsonReport;
  const tests: ObservedTest[] = [];
  for (const suite of parsed.testResults ?? []) {
    const rawFile = suite.name ?? "";
    const rel = rawFile.startsWith(cwd + path.sep) ? path.relative(cwd, rawFile).split(path.sep).join("/") : rawFile;
    for (const assertion of suite.assertionResults ?? []) {
      const entry: ObservedTest = {
        file: rel,
        name: assertion.fullName ?? assertion.title ?? "",
        status: mapAssertionStatus(assertion.status),
        failureMessages: assertion.failureMessages ?? [],
      };
      tests.push(entry);
    }
  }
  return { success: parsed.success === true, tests };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function runVitest(
  cwd: string,
  toolRoot: string,
  testFiles: readonly string[],
  env: NodeJS.ProcessEnv,
  testNamePattern?: string,
): { success: boolean; tests: ObservedTest[] } {
  const bin = path.join(toolRoot, "node_modules/.bin/vitest");
  const first = testFiles[0];
  const outside = Boolean(first && path.isAbsolute(first) && !first.startsWith(cwd));
  const patternArgs = testNamePattern ? ["-t", testNamePattern] : [];
  const root = outside ? fs.realpathSync(path.dirname(first!)) : cwd;
  const targets = outside ? testFiles.map((file) => path.relative(root, fs.realpathSync(file))) : testFiles;
  const args = ["run", "--reporter=json", "--root", root, ...patternArgs, ...targets];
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

function parseProofTarget(proof: string): { file: string; selector: string } | undefined {
  const match = /\b(?:test|property):(\S+)/.exec(proof);
  if (!match || !match[1]) return undefined;
  const raw = match[1].replace(/[,.;"]+$/, "");
  const hash = raw.lastIndexOf("#");
  if (hash < 0) return { file: raw.replace(/[.]+$/, ""), selector: "" };
  return { file: raw.slice(0, hash).replace(/[.]+$/, ""), selector: raw.slice(hash + 1) };
}

function classifyFailureKind(messages: readonly string[]): "assertion" | "compile_error" | "infrastructure" {
  const joined = messages.join("\n");
  if (/SyntaxError|Cannot find module|Transform failed|TS\d{4}/i.test(joined)) return "compile_error";
  if (/ECONNREFUSED|ENOENT|ETIMEDOUT|EADDRINUSE/i.test(joined)) return "infrastructure";
  return "assertion";
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function detectMutationLocation(
  falsifier: string,
  cwd: string,
  testFiles: readonly string[],
  productionFiles: readonly string[],
): { mutatedProduction: boolean; artificialTestFailure: boolean } {
  const inTest = testFiles.some((f) => {
    const abs = path.isAbsolute(f) ? f : path.join(cwd, f);
    return fs.existsSync(abs) && stripComments(fs.readFileSync(abs, "utf8")).includes(falsifier);
  });
  const candidateProdFiles = productionFiles.length > 0
    ? productionFiles
    : testFiles.flatMap((f) => {
        const dir = path.dirname(path.isAbsolute(f) ? f : path.join(cwd, f));
        if (!fs.existsSync(dir)) return [];
        return fs.readdirSync(dir)
          .filter((name) => /\.(ts|js|mjs)$/.test(name) && !/\.(test|spec)\.(ts|js|mjs)$/.test(name))
          .map((name) => path.join(dir, name));
      });
  const inProd = hasFalsifierHook(cwd, candidateProdFiles, falsifier);
  return { mutatedProduction: inProd, artificialTestFailure: inTest && !inProd };
}

function resolveTargetFiles(testFiles: readonly string[], targetFile: string | undefined): readonly string[] {
  if (!targetFile) return testFiles;
  const matched = testFiles.find((f) => f === targetFile || f.endsWith(`/${targetFile}`) || f.endsWith(`\\${targetFile}`));
  return matched ? [matched] : testFiles;
}

function executeFalsifierForCriterion(
  input: RunProofGateInput,
  toolRoot: string,
  criterion: ProofCriterion & FalsifierCriterion,
  falsifier: string,
): FalsifierRun {
  const target = parseProofTarget(criterion.proof);
  const files = resolveTargetFiles(input.testFiles, target?.file);
  const pattern = target?.selector ? escapeRegExp(target.selector) : undefined;
  const mutated = runVitest(input.cwd, toolRoot, files, { ...process.env, SF_FALSIFIER: falsifier }, pattern);
  const targetTests = target
    ? mutated.tests.filter((t) => t.file === target.file && matchesSelector(t.name, target.selector))
    : mutated.tests;
  const failedTargets = targetTests.filter((t) => t.status === "failed");
  const { mutatedProduction, artificialTestFailure } = detectMutationLocation(
    falsifier,
    input.cwd,
    input.testFiles,
    input.productionFiles ?? [],
  );
  const failureKind = failedTargets.length > 0
    ? classifyFailureKind(failedTargets.flatMap((t) => t.failureMessages))
    : undefined;

  return {
    criterionId: criterion.id,
    falsifier,
    outcome: failedTargets.length > 0 ? "failed_as_expected" : "passed_unexpectedly",
    failureKind,
    mutatedProduction,
    artificialTestFailure,
  };
}

/** Executes real vitest runs (unmodified + SF_FALSIFIER mutations) and validates proofs and falsifiers. */
export function runProofGate(input: RunProofGateInput): RunProofGateResult {
  const planFile = input.planFile ?? "inline-plan";
  const toolRoot = input.toolRoot ?? input.cwd;
  const unmodified = runVitest(input.cwd, toolRoot, input.testFiles, process.env);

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
      builtDist: fs.existsSync(path.join(input.cwd, "packages/cli/dist")),
      observedBoundaries: input.observedBoundaries ?? [],
    },
  });

  const falsifierRuns: FalsifierRun[] = [];
  for (const criterion of input.criteria) {
    for (const falsifier of criterion.falsifiers ?? []) {
      falsifierRuns.push(executeFalsifierForCriterion(input, toolRoot, criterion, falsifier));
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

export interface ReproduceRedInput {
  readonly repo: string;
  readonly toolRoot: string;
  readonly planFile: string;
  readonly redEvidence: RedEvidence;
  readonly proofFiles: readonly string[];
  readonly extraRedFiles?: readonly string[];
  readonly prodTouches: readonly string[];
  readonly atBase: (file: string) => string | undefined;
}

export function hasFalsifierHook(cwd: string, files: readonly string[], falsifier: string): boolean {
  return files.some((f) => {
    const abs = path.isAbsolute(f) ? f : path.join(cwd, f);
    if (!fs.existsSync(abs)) return false;
    const code = stripComments(fs.readFileSync(abs, "utf8"));
    return code.includes("SF_FALSIFIER") && code.includes(falsifier);
  });
}

function verifyAlreadySatisfied(
  input: ReproduceRedInput,
  worktreeDir: string,
  matched: readonly ObservedTest[],
  expected: RedEvidence["results"][number],
): string[] {
  if (!matched.every((t) => t.status === "passed")) {
    return [`${input.planFile}: already-satisfied criterion ${expected.criterionId} did not pass on unmodified base snapshot`];
  }
  const falsifier = expected.falsifierRejected!;
  // If base already carries the falsifier hook, verify it in the base worktree;
  // otherwise verify it against HEAD where the branch wired the production hook.
  const targetCwd = hasFalsifierHook(worktreeDir, input.prodTouches, falsifier) ? worktreeDir : input.repo;
  const run = executeFalsifierForCriterion(
    { cwd: targetCwd, toolRoot: input.toolRoot, testFiles: input.proofFiles, productionFiles: input.prodTouches, criteria: [] },
    input.toolRoot,
    { id: expected.criterionId, statement: "", proof: expected.proof },
    falsifier,
  );
  return run.outcome === "failed_as_expected" && run.mutatedProduction && run.failureKind === "assertion"
    ? []
    : [`${input.planFile}: already-satisfied criterion ${expected.criterionId} did not reject falsifier ${falsifier} against base snapshot`];
}

function verifyReproducedResult(
  input: ReproduceRedInput,
  worktreeDir: string,
  observed: readonly ObservedTest[],
  expected: RedEvidence["results"][number],
): string[] {
  const target = parseProofTarget(expected.proof);
  if (!target) return [];
  const matched = observed.filter((t) => t.file === target.file && matchesSelector(t.name, target.selector));
  if (matched.length === 0) return [`${input.planFile}: independent RED reproduction found no executed test for ${expected.criterionId}`];
  if (matched.some((t) => t.status === "skipped" || t.status === "pending")) {
    return [`${input.planFile}: independent RED reproduction observed skipped/pending test for ${expected.criterionId}`];
  }
  if (expected.status === "passed" && expected.alreadySatisfied && expected.falsifierRejected) {
    return verifyAlreadySatisfied(input, worktreeDir, matched, expected);
  }
  if (expected.status !== "failed") return [];
  const failed = matched.filter((t) => t.status === "failed");
  if (failed.length === 0) return [`${input.planFile}: independent RED reproduction failed because ${expected.criterionId} did not fail against base snapshot`];
  const kind = classifyFailureKind(failed.flatMap((t) => t.failureMessages));
  if (kind === "infrastructure") return [`${input.planFile}: independent RED reproduction observed infrastructure failure for ${expected.criterionId}`];
  if (kind === "compile_error" && expected.failureKind !== "expected_compile_error") {
    return [`${input.planFile}: independent RED reproduction observed unexpected compile error for ${expected.criterionId}`];
  }
  return [];
}

function lockfileDiffers(repo: string, worktreeDir: string): boolean {
  const repoLock = path.join(repo, "package-lock.json");
  const wtLock = path.join(worktreeDir, "package-lock.json");
  if (!fs.existsSync(repoLock) || !fs.existsSync(wtLock)) return false;
  return !fs.readFileSync(repoLock).equals(fs.readFileSync(wtLock));
}

function prepareReproWorktree(input: ReproduceRedInput, worktreeDir: string, env: NodeJS.ProcessEnv): string | undefined {
  const repoModules = path.join(input.repo, "node_modules");
  const wtModules = path.join(worktreeDir, "node_modules");
  let linkedModules: string | undefined;
  if (lockfileDiffers(input.repo, worktreeDir)) {
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    execFileSync(npmBin, ["ci", "--ignore-scripts"], { cwd: worktreeDir, env, stdio: ["ignore", "pipe", "pipe"] });
  } else if (fs.existsSync(repoModules) && !fs.existsSync(wtModules)) {
    fs.symlinkSync(repoModules, wtModules, process.platform === "win32" ? "junction" : "dir");
    linkedModules = wtModules;
  }
  const tscBin = path.join(input.toolRoot, "node_modules/.bin/tsc");
  if (fs.existsSync(path.join(worktreeDir, "tsconfig.json")) && fs.existsSync(tscBin)) {
    execFileSync(tscBin, ["--build"], { cwd: worktreeDir, env, stdio: ["ignore", "pipe", "pipe"] });
  }
  return linkedModules;
}

// Git hooks export repository-local variables, including the caller's index.
// The detached worktree must discover its own index and repository from cwd.
function worktreeEnvironment(repo: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  const local = execFileSync("git", ["rev-parse", "--local-env-vars"], { cwd: repo, encoding: "utf8" });
  for (const name of local.trim().split(/\s+/)) delete env[name];
  return env;
}

/** Independently reproduces RED execution in an isolated git worktree at base with RED proof snapshot overlaid. */
export function reproduceRedAgainstBase(input: ReproduceRedInput): string[] {
  const env = worktreeEnvironment(input.repo);
  const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "amy-red-repro-")));
  const worktreeDir = path.join(tmpDir, "wt");
  let linkedModules: string | undefined;
  try {
    execFileSync("git", ["worktree", "add", "--detach", worktreeDir, input.redEvidence.base], {
      cwd: input.repo,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    linkedModules = prepareReproWorktree(input, worktreeDir, env);
    for (const pf of new Set([...input.proofFiles, ...(input.extraRedFiles ?? [])])) {
      const srcPath = path.isAbsolute(pf) ? pf : path.join(input.repo, pf);
      if (!fs.existsSync(srcPath)) continue;
      const dest = path.join(worktreeDir, pf);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(srcPath, dest);
    }
    const observed = runVitest(worktreeDir, input.toolRoot, input.proofFiles, env);
    return input.redEvidence.results.flatMap((expected) => verifyReproducedResult(input, worktreeDir, observed.tests, expected));
  } finally {
    if (linkedModules) {
      try { fs.unlinkSync(linkedModules); } catch { /* ignore */ }
    }
    try {
      execFileSync("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: input.repo,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      // ignore cleanup errors if worktree add failed
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

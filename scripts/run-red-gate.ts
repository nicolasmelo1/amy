// Executable RED gate: runs declared proofs before production implementation
// and records content-addressed RED evidence under .software-factory/proof-evidence/.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { readChange } from "./plans/history.js";
import { matchesSelector } from "./plans/proofs.js";
import { hasFalsifierHook, runProofGate } from "./plans/runner.js";
import { classifyPath, tddProblems, type RedCriterionResult, type RedEvidence } from "./plans/tdd.js";

const planArg = process.argv[2];
if (!planArg) {
  console.error("Usage: tsx scripts/run-red-gate.ts <plan-path>");
  process.exit(1);
}

const repo = process.cwd();
const toolRoot = path.resolve(import.meta.dirname, "..");
const planPath = path.isAbsolute(planArg) ? planArg : path.join(repo, planArg);
const planText = fs.readFileSync(planPath, "utf8");
const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(planText);
if (!match) {
  console.error(`${planArg}: no YAML frontmatter declaration found`);
  process.exit(1);
}

const parsed = yaml.parse(match[1]!) as {
  touches?: string[];
  criteria?: Array<{ id?: string; proof?: string; falsifiers?: string[] }>;
} | null;
const criteria = Array.isArray(parsed?.criteria) ? parsed.criteria : [];
const touches = Array.isArray(parsed?.touches) ? parsed.touches : [];
const proofFiles = new Set<string>();
const PROOF_PATH = /\b(?:test|property):([^\s#,;"]*)/g;

for (const c of criteria) {
  if (typeof c.proof !== "string") continue;
  for (const [, cited] of c.proof.matchAll(PROOF_PATH)) {
    if (cited) proofFiles.add(cited.replace(/[.]+$/, ""));
  }
}

const sha256Text = (content: string) =>
  `sha256:${crypto.createHash("sha256").update(content).digest("hex")}`;

const change = readChange(repo);
const proofDigests: Record<string, string> = {};
for (const pf of proofFiles) {
  const abs = path.isAbsolute(pf) ? pf : path.join(repo, pf);
  if (fs.existsSync(abs)) proofDigests[pf] = sha256Text(fs.readFileSync(abs, "utf8"));
}

const sourceDigests: Record<string, string> = {};
for (const t of touches) {
  if (classifyPath(t, proofFiles) !== "production") continue;
  const baseText = change.atBase(t);
  if (baseText !== undefined) sourceDigests[t] = sha256Text(baseText);
}

const vitestBin = path.join(toolRoot, "node_modules/.bin/vitest");
const vitestArgs = ["run", "--reporter=json", "--root", repo, ...proofFiles];
let rawJson: string;
try {
  rawJson = execFileSync(vitestBin, vitestArgs, {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  rawJson = (err as { stdout?: string }).stdout ?? "";
}

interface RedAssertion {
  readonly fullName?: string;
  readonly title?: string;
  readonly status?: string;
  readonly failureMessages?: readonly string[];
}

const start = rawJson.indexOf("{");
const report = start >= 0
  ? (JSON.parse(rawJson.slice(start)) as {
      testResults?: Array<{ name?: string; assertionResults?: readonly RedAssertion[] }>;
    })
  : { testResults: [] };

function classifyRedFailure(messages: readonly string[]): "assertion" | "infrastructure" | "timeout" {
  const joined = messages.join("\n");
  if (/ECONNREFUSED|ENOENT|EADDRINUSE|ENOTFOUND/i.test(joined)) return "infrastructure";
  if (/ETIMEDOUT|timed out/i.test(joined)) return "timeout";
  return "assertion";
}

function evaluateAlreadySatisfied(
  c: { id: string; proof: string; falsifiers?: string[] },
  file: string,
): RedCriterionResult {
  const falsifiers = Array.isArray(c.falsifiers) ? c.falsifiers : [];
  if (falsifiers.length === 0) return { criterionId: c.id, proof: c.proof, status: "passed" };
  const prodFiles = touches.filter((t) => classifyPath(t, proofFiles) === "production");
  if (!falsifiers.some((f) => hasFalsifierHook(repo, prodFiles, f))) {
    // Production behavior already existed on base before this plan wired its
    // SF_FALSIFIER hook; check:plans and check:proofs verify rejection on HEAD.
    return { criterionId: c.id, proof: c.proof, status: "passed", alreadySatisfied: true, falsifierRejected: falsifiers[0]! };
  }
  const gate = runProofGate({
    cwd: repo,
    toolRoot,
    planFile: planArg,
    testFiles: [file],
    productionFiles: prodFiles,
    criteria: [{ id: c.id, statement: "", proof: c.proof.replace(/\bdeferred:/g, ""), falsifiers }],
  });
  const rejected = gate.falsifierRuns.find((r) => r.outcome === "failed_as_expected" && r.mutatedProduction && r.failureKind === "assertion");
  return rejected
    ? { criterionId: c.id, proof: c.proof, status: "passed", alreadySatisfied: true, falsifierRejected: rejected.falsifier }
    : { criterionId: c.id, proof: c.proof, status: "passed" };
}

const results: RedCriterionResult[] = criteria
  .filter((c): c is { id: string; proof: string; falsifiers?: string[] } => typeof c.id === "string" && typeof c.proof === "string")
  .map((c) => {
    const m = /\b(?:test|property):(\S+)/.exec(c.proof);
    const raw = (m?.[1] ?? "").replace(/[,.;"]+$/, "");
    const hash = raw.lastIndexOf("#");
    const file = (hash < 0 ? raw : raw.slice(0, hash)).replace(/[.]+$/, "");
    const selector = hash < 0 ? "" : raw.slice(hash + 1);
    const matched = (report.testResults ?? []).flatMap((suite) => {
      const rel = suite.name?.startsWith(repo) ? path.relative(repo, suite.name) : (suite.name ?? "");
      if (rel !== file && suite.name !== file) return [];
      return (suite.assertionResults ?? []).filter((a) => matchesSelector(a.fullName ?? a.title ?? "", selector));
    });
    if (matched.length === 0) {
      return { criterionId: c.id, proof: c.proof, status: "unexecuted" as const };
    }
    const failed = matched.filter((a) => a.status === "failed");
    if (failed.length > 0) {
      return {
        criterionId: c.id,
        proof: c.proof,
        status: "failed" as const,
        failureKind: classifyRedFailure(failed.flatMap((a) => a.failureMessages ?? [])),
      };
    }
    return evaluateAlreadySatisfied(c, file);
  });

const evidence: RedEvidence = {
  plan: planArg,
  base: change.base,
  proofDigests,
  sourceDigests,
  results,
};

const problems = tddProblems({
  planFile: planArg,
  planText,
  base: change.base,
  steps: change.steps,
  redEvidence: evidence,
  currentProofDigests: proofDigests,
  baseSourceDigests: sourceDigests,
});

if (problems.length > 0) {
  console.error(`RED gate failed for ${planArg}:\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

const slug = path.basename(planArg, ".md");
const outDir = path.join(repo, ".software-factory/proof-evidence");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `${slug}.red.json`);
fs.writeFileSync(outFile, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`red gate: ${planArg} validated and recorded at .software-factory/proof-evidence/${slug}.red.json`);

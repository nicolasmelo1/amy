// Executable GREEN/FALSIFY proof gate for a plan declaration.
// Produces .software-factory/proof-evidence/<slug>.json consumed by check-delivered-plans.ts.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import type { FalsifierCriterion } from "./plans/falsifiers.js";
import type { ProofCriterion } from "./plans/proofs.js";
import { runProofGate } from "./plans/runner.js";
import { classifyPath } from "./plans/tdd.js";

const planArg = process.argv[2];
if (!planArg) {
  console.error("Usage: tsx scripts/run-proof-gate.ts <plan-path>");
  process.exit(1);
}

const repo = process.cwd();
const toolRoot = path.resolve(import.meta.dirname, "..");
const planPath = path.isAbsolute(planArg) ? planArg : path.join(repo, planArg);
const text = fs.readFileSync(planPath, "utf8");
const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
if (!match) {
  console.error(`${planArg}: no YAML frontmatter declaration found`);
  process.exit(1);
}

const parsed = yaml.parse(match[1]!) as {
  touches?: string[];
  criteria?: Array<ProofCriterion & FalsifierCriterion>;
} | null;
const rawCriteria = Array.isArray(parsed?.criteria) ? parsed.criteria : [];
const isPendingPlan = planArg.startsWith("plans/") || planPath.includes(`${path.sep}plans${path.sep}`);
const criteria = rawCriteria.map((c) =>
  isPendingPlan && typeof c.proof === "string"
    ? { ...c, proof: c.proof.replace(/\bdeferred:/g, "") }
    : c,
);
const touches = Array.isArray(parsed?.touches) ? parsed.touches : [];
const testFiles = new Set<string>();
const PROOF_PATH = /\b(?:test|property):([^\s#,;"]*)/g;

for (const c of criteria) {
  if (typeof c.proof !== "string") continue;
  for (const [, cited] of c.proof.matchAll(PROOF_PATH)) {
    if (cited) testFiles.add(cited.replace(/[.]+$/, ""));
  }
}

const productionFiles = touches.filter((t) => classifyPath(t, testFiles) === "production");

const observedBoundaries: string[] = [];
if (fs.existsSync(path.join(repo, "packages/cli/dist"))) observedBoundaries.push("built-cli");
if (process.env.AMY_SUPERVISOR_TEST === "1" && process.env.AMY_SUPERVISOR !== "none") {
  observedBoundaries.push("supervisor");
}

const result = runProofGate({
  cwd: repo,
  toolRoot,
  planFile: planArg,
  testFiles: [...testFiles],
  productionFiles,
  criteria,
  observedBoundaries,
});

if (result.problems.length > 0) {
  console.error(`Proof gate failed for ${planArg}:\n`);
  for (const problem of result.problems) console.error(`  ${problem}`);
  process.exit(1);
}

const evidenceDigests: Record<string, string> = {};
for (const file of [...testFiles, ...productionFiles]) {
  const abs = path.isAbsolute(file) ? file : path.join(repo, file);
  if (fs.existsSync(abs)) {
    evidenceDigests[file] = `sha256:${crypto.createHash("sha256").update(fs.readFileSync(abs, "utf8")).digest("hex")}`;
  }
}

const slug = path.basename(planArg, ".md");
const outDir = path.join(repo, ".software-factory/proof-evidence");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, `${slug}.json`),
  `${JSON.stringify(
    {
      plan: planArg,
      unmodifiedPassed: true,
      executedTests: result.unmodifiedTests,
      falsifierRuns: result.falsifierRuns,
      evidenceDigests,
      observedBoundaries,
    },
    null,
    2,
  )}\n`,
);

console.log(`proof gate: ${planArg} passed (${result.unmodifiedTests.length} tests, ${result.falsifierRuns.length} falsifiers)`);

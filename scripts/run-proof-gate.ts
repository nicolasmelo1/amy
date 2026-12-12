// Executable RED/GREEN/FALSIFY proof gate for a plan declaration.
// Usage: tsx scripts/run-proof-gate.ts <plans/foo.md|docs/design/foo.md>
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { runProofGate } from "./plans/runner.js";
import type { FalsifierCriterion } from "./plans/falsifiers.js";
import type { ProofCriterion } from "./plans/proofs.js";

const planArg = process.argv[2];
if (!planArg) {
  console.error("Usage: tsx scripts/run-proof-gate.ts <plan-path>");
  process.exit(1);
}

const repo = path.resolve(import.meta.dirname, "..");
const planPath = path.isAbsolute(planArg) ? planArg : path.join(repo, planArg);
const text = fs.readFileSync(planPath, "utf8");
const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
if (!match) {
  console.error(`${planArg}: no YAML frontmatter declaration found`);
  process.exit(1);
}

const parsed = yaml.parse(match[1]!) as { criteria?: Array<ProofCriterion & FalsifierCriterion> } | null;
const criteria = Array.isArray(parsed?.criteria) ? parsed.criteria : [];
const testFiles = new Set<string>();
const PROOF_PATH = /\b(?:test|property):([^\s#,;"]*)/g;

for (const c of criteria) {
  if (typeof c.proof !== "string") continue;
  for (const [, cited] of c.proof.matchAll(PROOF_PATH)) {
    if (cited) testFiles.add(cited.replace(/[.]+$/, ""));
  }
}

const result = runProofGate({
  cwd: repo,
  planFile: planArg,
  testFiles: [...testFiles],
  criteria,
});

if (result.problems.length > 0) {
  console.error(`Proof gate failed for ${planArg}:\n`);
  for (const problem of result.problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(`proof gate: ${planArg} passed (${result.unmodifiedTests.length} tests, ${result.falsifierRuns.length} falsifiers)`);

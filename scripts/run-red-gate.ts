// Executable RED gate: runs declared proofs before production implementation
// and records content-addressed RED evidence under .software-factory/proof-evidence/.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { classifyPath, tddProblems, type RedCriterionResult, type RedEvidence } from "./plans/tdd.js";
import { matchesSelector } from "./plans/proofs.js";

const planArg = process.argv[2];
if (!planArg) {
  console.error("Usage: tsx scripts/run-red-gate.ts <plan-path>");
  process.exit(1);
}

const repo = path.resolve(import.meta.dirname, "..");
const planPath = path.isAbsolute(planArg) ? planArg : path.join(repo, planArg);
const planText = fs.readFileSync(planPath, "utf8");
const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(planText);
if (!match) {
  console.error(`${planArg}: no YAML frontmatter declaration found`);
  process.exit(1);
}

const parsed = yaml.parse(match[1]!) as {
  touches?: string[];
  criteria?: Array<{ id?: string; proof?: string }>;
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

const sha256 = (filePath: string) =>
  `sha256:${crypto.createHash("sha256").update(fs.readFileSync(filePath, "utf8")).digest("hex")}`;

const proofDigests: Record<string, string> = {};
for (const pf of proofFiles) {
  const abs = path.isAbsolute(pf) ? pf : path.join(repo, pf);
  if (fs.existsSync(abs)) proofDigests[pf] = sha256(abs);
}

const sourceDigests: Record<string, string> = {};
for (const t of touches) {
  if (classifyPath(t, proofFiles) !== "production") continue;
  const abs = path.isAbsolute(t) ? t : path.join(repo, t);
  if (fs.existsSync(abs)) sourceDigests[t] = sha256(abs);
}

const vitestBin = path.join(repo, "node_modules/.bin/vitest");
let rawJson: string;
try {
  rawJson = execFileSync(vitestBin, ["run", "--reporter=json", ...proofFiles], {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  rawJson = (err as { stdout?: string }).stdout ?? "";
}

const start = rawJson.indexOf("{");
const report = start >= 0
  ? (JSON.parse(rawJson.slice(start)) as {
      testResults?: Array<{ name?: string; assertionResults?: Array<{ fullName?: string; title?: string; status?: string }> }>;
    })
  : { testResults: [] };

const results: RedCriterionResult[] = criteria
  .filter((c): c is { id: string; proof: string } => typeof c.id === "string" && typeof c.proof === "string")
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
    const anyFailed = matched.some((a) => a.status === "failed");
    return {
      criterionId: c.id,
      proof: c.proof,
      status: anyFailed ? ("failed" as const) : ("passed" as const),
      failureKind: anyFailed ? ("assertion" as const) : undefined,
    };
  });

const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
const evidence: RedEvidence = {
  plan: planArg,
  base,
  proofDigests,
  sourceDigests,
  results,
};

const problems = tddProblems({
  planFile: planArg,
  planText,
  base,
  steps: [],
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

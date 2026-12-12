// A plan in docs/design/ is delivered, so it may promise nothing it did not
// prove. Run from the root of the tree it judges: the repository, or a
// mutation fixture shaped like one.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { deliveredPromises } from "./plans/delivered.js";
import { falsifierProblems, type FalsifierCriterion, type FalsifierRun } from "./plans/falsifiers.js";
import { proofExecutionProblems, type ExecutedTest, type ProofCriterion } from "./plans/proofs.js";

const root = process.cwd();
const designDir = path.join(root, "docs/design");
const policy: { gates?: Record<string, { required_assertions?: string[] }> } =
  yaml.parse(fs.readFileSync(path.join(root, ".software-factory/policy.yaml"), "utf8")) ?? {};

const notes = Object.fromEntries(
  (fs.existsSync(designDir) ? fs.readdirSync(designDir) : [])
    .filter((name) => name.endsWith(".md"))
    .map((name) => [`docs/design/${name}`, fs.readFileSync(path.join(designDir, name), "utf8")]),
);
const requiredAssertions = new Set(Object.values(policy.gates ?? {}).flatMap((gate) => gate.required_assertions ?? []));
const problems = deliveredPromises({ notes, requiredAssertions, exists: (file) => fs.existsSync(path.join(root, file)) });

interface ProofEvidenceFile {
  readonly executedTests?: readonly ExecutedTest[];
  readonly evidenceDigests?: Readonly<Record<string, string>>;
  readonly observedBoundaries?: readonly string[];
  readonly unmodifiedPassed?: boolean;
  readonly falsifierRuns?: readonly FalsifierRun[];
}

for (const [notePath, text] of Object.entries(notes)) {
  const slug = path.basename(notePath, ".md");
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const parsed = match ? (yaml.parse(match[1]!) as { criteria?: Array<ProofCriterion & FalsifierCriterion> } | null) : null;
  const criteria = Array.isArray(parsed?.criteria) ? parsed.criteria : [];
  const requiresEvidence = criteria.some(
    (c) => (typeof c.proof === "string" && /\btest:[^\s#,;"]*#/.test(c.proof)) || (Array.isArray(c.falsifiers) && c.falsifiers.length > 0),
  );
  const evidencePath = path.join(root, `.software-factory/proof-evidence/${slug}.json`);
  if (!fs.existsSync(evidencePath)) {
    if (requiresEvidence) {
      problems.push(`${notePath}: missing mandatory GREEN/falsification proof evidence at .software-factory/proof-evidence/${slug}.json`);
    }
    continue;
  }
  const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8")) as ProofEvidenceFile;
  const currentDigests: Record<string, string> = {};
  for (const file of Object.keys(evidence.evidenceDigests ?? {})) {
    const abs = path.join(root, file);
    if (fs.existsSync(abs)) {
      currentDigests[file] = `sha256:${crypto.createHash("sha256").update(fs.readFileSync(abs, "utf8")).digest("hex")}`;
    }
  }
  problems.push(
    ...proofExecutionProblems({
      planFile: notePath,
      criteria,
      executedTests: evidence.executedTests ?? [],
      requiredAssertions,
      exists: (file) => fs.existsSync(path.join(root, file)),
      evidenceDigests: evidence.evidenceDigests ?? {},
      currentDigests,
      environment: {
        ci: Boolean(process.env.CI),
        env: process.env,
        builtDist: fs.existsSync(path.join(root, "packages/cli/dist")),
        observedBoundaries: evidence.observedBoundaries ?? [],
      },
    }),
    ...falsifierProblems({
      planFile: notePath,
      criteria,
      unmodifiedPassed: evidence.unmodifiedPassed === true,
      runs: evidence.falsifierRuns ?? [],
    }),
  );
}

if (problems.length > 0) {
  console.error("A delivered plan still promises what it did not prove:\n");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(`delivered plans: ${Object.keys(notes).length} notes, every criterion ticked and proven`);

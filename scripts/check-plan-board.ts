// Checks that delivered work is proved by durable design notes, while
// plans/ remains an honest list of unfinished work whose every plan
// declares what it crosses and what it does not hold against.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import yaml from "yaml";
import { cliFactsOf } from "./docs/sources/cli.js";
import { authoredProblems } from "./plans/authored.js";
import { COMMAND_SOURCES, COMMAND_SPELLING, commandsOf, operationsOf } from "./plans/contributed.js";
import { heldProblems } from "./plans/held.js";
import { readChange } from "./plans/history.js";
import { obligationProblems, type MechanismCatalogEntry } from "./plans/obligations.js";
import { reproduceRedAgainstBase } from "./plans/runner.js";
import { classifyPath, tddProblems, type RedEvidence } from "./plans/tdd.js";

const toolRoot = path.resolve(import.meta.dirname, "..");
const repo = process.cwd();
const file = (relative: string) => path.join(repo, relative);

interface PolicyGate {
  plan: string;
  required_assertions?: string[];
}

if (!fs.existsSync(path.join(toolRoot, "packages/cli/dist/plan-board.js"))) {
  console.error("packages/cli/dist/plan-board.js is not built. Run `npm run build` first.");
  process.exit(1);
}

const { checkPlanBoard }: typeof import("../packages/cli/src/plan-board.js") = await import(
  pathToFileURL(path.join(toolRoot, "packages/cli/dist/plan-board.js")).href
);
const policy: { gates?: Record<string, PolicyGate> } = yaml.parse(fs.readFileSync(file(".software-factory/policy.yaml"), "utf8"));
const nextSteps = fs.readFileSync(file("plans/next-steps.md"), "utf8");
const listedPlans = nextSteps.split("\n").flatMap((line) => {
  const start = line.indexOf("](");
  if (start < 0) return [];
  const end = line.indexOf(")", start + 2);
  if (end < 0) return [];
  const target = line.slice(start + 2, end).split("#", 1)[0] ?? "";
  if (!target.endsWith(".md")) return [];
  return [target.startsWith("plans/") ? target : `plans/${target}`];
});
const planFiles = fs.readdirSync(file("plans"), { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => `plans/${entry.name}`);
const designNotes = Object.fromEntries(
  fs.readdirSync(file("docs/design"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => {
      const relative = `docs/design/${entry.name}`;
      return [relative, fs.readFileSync(file(relative), "utf8")];
    }),
);
const gates = Object.entries(policy.gates ?? {}).map(([name, gate]) => ({
  name,
  plan: gate.plan,
  requiredAssertions: gate.required_assertions ?? [],
}));
const declarations = Object.fromEntries(
  planFiles
    .filter((plan) => plan !== "plans/next-steps.md")
    .map((plan) => {
      const text = fs.readFileSync(file(plan), "utf8").replaceAll("\r\n", "\n");
      const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
      return [plan, match === null ? undefined : yaml.parse(match[1] ?? "")];
    }),
);
const problems = checkPlanBoard({ gates, planFiles, listedPlans, designNotes, declarations });

if (problems.length > 0) {
  console.error("The plan board and the gate policy have drifted apart:\n");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

// A plan is held to what it said: grooming apart from execution, and a
// groomed plan checked against the code it was read at.
// See plans/a-plan-is-held-to-what-it-said.md.
const change = readChange(repo);
const held = heldProblems(change);
const cli = cliFactsOf(change.atBase("packages/cli/src/index.ts") ?? "", { required: true });
// The commands the repository's operations bring, read out of their sources
// at the base rather than any machine's mounts: a plan is about the
// repository, not one machine's config.
const operations = operationsOf(change.grepBase(COMMAND_SPELLING, COMMAND_SOURCES), change.atBase);
const catalog = (yaml.parse(fs.readFileSync(file("docs/mechanisms.yaml"), "utf8")) as { mechanisms?: MechanismCatalogEntry[] })?.mechanisms ?? [];
const authored = held.groomed.flatMap((name) => {
  const plan = [`plans/${name}`, `docs/design/${name}`].find((one) => fs.existsSync(file(one)));
  if (!plan) return [];
  const text = fs.readFileSync(file(plan), "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const parsed = match ? (yaml.parse(match[1]!) as Record<string, unknown> | null) : null;
  const obligations = parsed
    ? obligationProblems({
        planFile: plan,
        touches: Array.isArray(parsed.touches) ? (parsed.touches as string[]) : [],
        criteria: Array.isArray(parsed.criteria) ? (parsed.criteria as Array<{ id: string; proof?: string }>) : [],
        crosses: Array.isArray(parsed.crosses) ? (parsed.crosses as Array<{ mechanism: string; answer: string; proof?: string; why?: string; obligations?: Record<string, string> }>) : [],
        failures: Array.isArray(parsed.failures) ? (parsed.failures as Array<{ step: string; when: string; goes_to: string; criteria?: string[] }>) : [],
        catalog,
      })
    : [];
  return [
    ...authoredProblems({ file: plan, text, baseFiles: change.baseFiles, cli: { ...cli, commands: [...cli.commands, ...commandsOf(operations, text)] } }),
    ...obligations,
  ];
});

const SHARED_FILES = new Set(["CONTRIBUTING.md", "README.md", "package.json", "package-lock.json"]);
const isSharedFile = (file: string) => SHARED_FILES.has(file) || file.startsWith("docs/");

const changedFiles = new Set(change.steps.flatMap((step) => step.files));
const explicitNames = new Set<string>(held.groomed);
for (const step of change.steps) {
  for (const f of step.files) {
    if (f.startsWith("docs/design/") && f.endsWith(".md") && step.files.includes(`plans/${path.basename(f)}`)) {
      explicitNames.add(path.basename(f));
    }
    const redMatch = /^\.software-factory\/proof-evidence\/([^/]+)\.red\.json$/.exec(f);
    if (redMatch) explicitNames.add(`${redMatch[1]!}.md`);
  }
}
const inFlightNames = new Set<string>(explicitNames);
if (explicitNames.size === 0) {
  // Count how many pending plans list each production file in `touches`. A file
  // uniquely owned by one pending plan unambiguously identifies that plan when
  // edited without RED evidence; a shared entrypoint listed by many plans must
  // not falsely activate every unrelated plan on a non-plan fix.
  const prodOwners = new Map<string, string[]>();
  for (const plan of planFiles) {
    if (plan === "plans/next-steps.md") continue;
    const decl = declarations[plan] as { touches?: unknown } | undefined;
    const touches = Array.isArray(decl?.touches) ? decl.touches.filter((t): t is string => typeof t === "string") : [];
    for (const t of touches) {
      if (isSharedFile(t) || classifyPath(t, new Set()) !== "production") continue;
      const list = prodOwners.get(t) ?? [];
      list.push(path.basename(plan));
      prodOwners.set(t, list);
    }
  }
  for (const changed of changedFiles) {
    const owners = prodOwners.get(changed);
    if (owners?.length === 1) inFlightNames.add(owners[0]!);
  }
}

const sha256Text = (content: string) =>
  `sha256:${crypto.createHash("sha256").update(content).digest("hex")}`;

const PROOF_PATH = /\b(?:test|property):([^\s#,;"]*)/g;

function extractProofFiles(criteria: Array<{ proof?: string }>): Set<string> {
  const proofFiles = new Set<string>();
  for (const c of criteria) {
    if (typeof c?.proof !== "string") continue;
    for (const [, cited] of c.proof.matchAll(PROOF_PATH)) {
      if (cited) proofFiles.add(cited.replace(/[.]+$/, ""));
    }
  }
  return proofFiles;
}

function checkPlanTdd(name: string): string[] {
  const plan = [`plans/${name}`, `docs/design/${name}`].find((one) => fs.existsSync(file(one)));
  if (!plan) return [];
  const planText = fs.readFileSync(file(plan), "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(planText);
  const parsed = match ? (yaml.parse(match[1]!) as { touches?: string[]; criteria?: Array<{ proof?: string }> } | null) : null;
  const touches = Array.isArray(parsed?.touches) ? parsed.touches : [];
  const proofFiles = extractProofFiles(Array.isArray(parsed?.criteria) ? parsed.criteria : []);
  const prodTouches = touches.filter((t) => !isSharedFile(t) && classifyPath(t, proofFiles) === "production");
  if (!prodTouches.some((t) => changedFiles.has(t))) return [];

  const slug = path.basename(plan, ".md");
  const redPath = file(`.software-factory/proof-evidence/${slug}.red.json`);
  const redEvidence = fs.existsSync(redPath) ? (JSON.parse(fs.readFileSync(redPath, "utf8")) as RedEvidence) : undefined;
  const currentProofDigests = Object.fromEntries(
    [...proofFiles].filter((pf) => fs.existsSync(file(pf))).map((pf) => [pf, sha256Text(fs.readFileSync(file(pf), "utf8"))]),
  );
  const baseSourceDigests = Object.fromEntries(
    prodTouches.flatMap((src) => {
      const baseText = change.atBase(src);
      return baseText === undefined ? [] : [[src, sha256Text(baseText)]];
    }),
  );

  const staticProblems = tddProblems({ planFile: plan, planText, base: change.base, steps: change.steps, redEvidence, currentProofDigests, baseSourceDigests });
  if (staticProblems.length > 0 || !redEvidence) return staticProblems;
  const extraRedFiles = [...changedFiles].filter((f) => classifyPath(f, proofFiles) === "proof" && !proofFiles.has(f));
  return reproduceRedAgainstBase({ repo, toolRoot, planFile: plan, redEvidence, proofFiles: [...proofFiles], extraRedFiles, prodTouches, atBase: change.atBase });
}

const tdd = [...inFlightNames].flatMap(checkPlanTdd);

if (held.problems.length > 0 || authored.length > 0 || tdd.length > 0) {
  console.error(`A plan is not held to what it said (read against ${change.base.slice(0, 8)}):\n`);
  for (const problem of [...held.problems, ...authored, ...tdd]) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(`plan board: gates cite durable design notes, and plans list unfinished work with a declared scope; ${held.groomed.length} plan(s) groomed in this change hold`);

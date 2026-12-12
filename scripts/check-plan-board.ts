// Checks that delivered work is proved by durable design notes, while
// plans/ remains an honest list of unfinished work whose every plan
// declares what it crosses and what it does not hold against.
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

const repo = path.resolve(import.meta.dirname, "..");
const file = (relative: string) => path.join(repo, relative);

interface PolicyGate {
  plan: string;
  required_assertions?: string[];
}

if (!fs.existsSync(file("packages/cli/dist/plan-board.js"))) {
  console.error("packages/cli/dist/plan-board.js is not built. Run `npm run build` first.");
  process.exit(1);
}

const { checkPlanBoard }: typeof import("../packages/cli/src/plan-board.js") = await import(
  pathToFileURL(file("packages/cli/dist/plan-board.js")).href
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

if (held.problems.length > 0 || authored.length > 0) {
  console.error(`A plan is not held to what it said (read against ${change.base.slice(0, 8)}):\n`);
  for (const problem of [...held.problems, ...authored]) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(`plan board: gates cite durable design notes, and plans list unfinished work with a declared scope; ${held.groomed.length} plan(s) groomed in this change hold`);

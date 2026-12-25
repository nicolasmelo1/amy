// L4.EVERY_GATE_SCRIPT_IS_REGISTERED: every gate script under
// packages/services/gates/ is wired to an enabled rule in .software-factory/policy.yaml.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "yaml";
import { report, root } from "./read.js";

const IGNORED = new Set(["read.ts"]);

function isGateScript(file: string): boolean {
  return file.endsWith(".ts") && !file.endsWith(".config.ts") && !IGNORED.has(file);
}

function registeredGateScripts(rulesDir: string, enabledRules: ReadonlySet<string>): Set<string> {
  const registered = new Set<string>();
  for (const file of fs.readdirSync(rulesDir)) {
    if (!file.endsWith(".yaml")) continue;
    const content = fs.readFileSync(path.join(rulesDir, file), "utf8");
    const parsed = yaml.parse(content) as { id?: string; defaults?: { run?: string } } | null;
    if (!parsed?.id || !enabledRules.has(parsed.id)) continue;
    const run = parsed.defaults?.run ?? "";
    for (const match of run.matchAll(/packages\/services\/gates\/([\w-]+\.ts)/g)) {
      registered.add(match[1]!);
    }
  }
  return registered;
}

function main(): void {
  const gatesDir = path.join(root, "packages/services/gates");
  const policyPath = path.join(root, ".software-factory/policy.yaml");
  const rulesDir = path.join(root, ".software-factory/rules");
  const problems: string[] = [];

  if (!fs.existsSync(gatesDir) || !fs.existsSync(policyPath) || !fs.existsSync(rulesDir)) {
    report("L4.EVERY_GATE_SCRIPT_IS_REGISTERED", problems);
    return;
  }

  const policy = yaml.parse(fs.readFileSync(policyPath, "utf8")) as {
    rules?: Record<string, { enabled?: boolean }>;
  } | null;
  const enabledRules = new Set(
    Object.entries(policy?.rules ?? {})
      .filter(([, cfg]) => cfg?.enabled === true)
      .map(([id]) => id),
  );
  const registered = registeredGateScripts(rulesDir, enabledRules);

  for (const file of fs.readdirSync(gatesDir).sort()) {
    if (isGateScript(file) && !registered.has(file)) {
      problems.push(`packages/services/gates/${file} is not registered by any enabled rule in .software-factory/policy.yaml`);
    }
  }

  report("L4.EVERY_GATE_SCRIPT_IS_REGISTERED", problems);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

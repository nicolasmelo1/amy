import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const TSX_BIN = path.join(REPO_ROOT, "node_modules/.bin/tsx");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function runScript(scriptRel: string, args: string[], cwd: string): { ok: boolean; output: string } {
  try {
    const out = execFileSync(TSX_BIN, [path.join(REPO_ROOT, scriptRel), ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: out };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ""}\n${e.stderr ?? ""}` };
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("E2E CLI: mandatory delivery enforcement (check-delivered-plans.ts)", () => {
  it("rejects delivery of a selector-based criterion when GREEN/falsification evidence is missing", () => {
    const dir = makeTempDir("amy-delivered-e2e-");
    fs.mkdirSync(path.join(dir, "docs/design"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".software-factory"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".software-factory/policy.yaml"), "gates: {}\n");
    fs.writeFileSync(path.join(dir, "tests/feature.test.ts"), "export {};\n");
    fs.writeFileSync(
      path.join(dir, "docs/design/new-feature.md"),
      `---
criteria:
  - { id: A1, statement: "preserves state", proof: "test:tests/feature.test.ts#A1", falsifiers: [drop_state], done: true }
---
# New feature
`,
    );

    const res = runScript("scripts/check-delivered-plans.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/missing.*evidence|proof-evidence/i);
  });
});

describe("E2E CLI: real falsifier execution (run-proof-gate.ts)", () => {
  it("rejects a mutation that leaves the target test passing while an unrelated test fails", () => {
    const dir = makeTempDir("amy-falsifier-unrelated-");
    const prodFile = path.join(dir, "calc.ts");
    const testFile = path.join(dir, "calc.test.ts");
    const planFile = path.join(dir, "plan.md");

    fs.writeFileSync(
      prodFile,
      `export function add(a: number, b: number) { return a + b; }
export function sub(a: number, b: number) {
  if (process.env.SF_FALSIFIER === "break_unrelated_sub") return 999;
  return a - b;
}
`,
    );
    fs.writeFileSync(
      testFile,
      `import { describe, expect, it } from "vitest";
import { add, sub } from "./calc.js";

describe("calc", () => {
  it("A1: adds two numbers", () => { expect(add(2, 3)).toBe(5); });
  it("A2: subtracts two numbers", () => { expect(sub(5, 2)).toBe(3); });
});
`,
    );
    fs.writeFileSync(
      planFile,
      `---
criteria:
  - { id: A1, statement: "adds", proof: "test:${testFile}#A1", falsifiers: [break_unrelated_sub] }
---
# Plan
`,
    );

    const res = runScript("scripts/run-proof-gate.ts", [planFile], REPO_ROOT);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/break_unrelated_sub.*passing|target/i);
  });

  it("rejects a declared falsifier that does not exist in production code", () => {
    const dir = makeTempDir("amy-falsifier-missing-");
    const prodFile = path.join(dir, "calc.ts");
    const testFile = path.join(dir, "calc.test.ts");
    const planFile = path.join(dir, "plan.md");

    fs.writeFileSync(prodFile, `export function add(a: number, b: number) { return a + b; }\n`);
    fs.writeFileSync(
      testFile,
      `import { describe, expect, it } from "vitest";
import { add } from "./calc.js";
describe("calc", () => {
  it("A1: adds", () => { expect(add(2, 3)).toBe(5); });
});
`,
    );
    fs.writeFileSync(
      planFile,
      `---
criteria:
  - { id: A1, statement: "adds", proof: "test:${testFile}#A1", falsifiers: [nonexistent_mutant] }
---
# Plan
`,
    );

    const res = runScript("scripts/run-proof-gate.ts", [planFile], REPO_ROOT);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/nonexistent_mutant/i);
  });

  it("rejects a mutation that only artificially fails inside the test file", () => {
    const dir = makeTempDir("amy-falsifier-artificial-");
    const prodFile = path.join(dir, "calc.ts");
    const testFile = path.join(dir, "calc.test.ts");
    const planFile = path.join(dir, "plan.md");

    fs.writeFileSync(prodFile, `export function add(a: number, b: number) { return a + b; }\n`);
    fs.writeFileSync(
      testFile,
      `import { describe, expect, it } from "vitest";
import { add } from "./calc.js";
describe("calc", () => {
  it("A1: adds", () => {
    if (process.env.SF_FALSIFIER === "fake_test_throw") throw new Error("artificial");
    expect(add(2, 3)).toBe(5);
  });
});
`,
    );
    fs.writeFileSync(
      planFile,
      `---
criteria:
  - { id: A1, statement: "adds", proof: "test:${testFile}#A1", falsifiers: [fake_test_throw] }
---
# Plan
`,
    );

    const res = runScript("scripts/run-proof-gate.ts", [planFile], REPO_ROOT);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/artificial|production/i);
  });

  it("accepts a real production mutation that causes the exact target proof to fail", () => {
    const dir = makeTempDir("amy-falsifier-good-");
    const prodFile = path.join(dir, "calc.ts");
    const testFile = path.join(dir, "calc.test.ts");
    const planFile = path.join(dir, "plan.md");

    fs.writeFileSync(
      prodFile,
      `export function add(a: number, b: number) {
  if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") return 0;
  return a + b;
}
`,
    );
    fs.writeFileSync(
      testFile,
      `import { describe, expect, it } from "vitest";
import { add } from "./calc.js";
describe("calc", () => {
  it("A1: adds two numbers", () => { expect(add(2, 3)).toBe(5); });
});
`,
    );
    fs.writeFileSync(
      planFile,
      `---
touches:
  - calc.ts
  - calc.test.ts
criteria:
  - { id: A1, statement: "adds", proof: "test:calc.test.ts#A1", falsifiers: [return_zero_instead_of_sum] }
---
# Plan
`,
    );

    const res = runScript("scripts/run-proof-gate.ts", [planFile], dir);
    expect(res.ok, res.output).toBe(true);
    expect(res.output).toMatch(/proof gate:.*passed/i);
    const evidence = JSON.parse(fs.readFileSync(path.join(dir, ".software-factory/proof-evidence/plan.json"), "utf8")) as { executedTests: Array<{ file: string; name: string }> };
    expect(evidence.executedTests.map((test) => test.file)).toEqual(["calc.test.ts"]);
  });

  it("scopes each falsifier run to its target proof file and selector", () => {
    const dir = makeTempDir("amy-falsifier-scope-");
    const prodFile = path.join(dir, "calc.ts");
    const aTest = path.join(dir, "a.test.ts");
    const bTest = path.join(dir, "b.test.ts");
    const logFile = path.join(dir, "runs.log");
    const planFile = path.join(dir, "scope-plan.md");

    fs.writeFileSync(
      prodFile,
      `export function add(a: number, b: number) {
  if (process.env.SF_FALSIFIER === "return_zero") return 0;
  return a + b;
}
`,
    );
    fs.writeFileSync(
      aTest,
      `import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { add } from "./calc.js";
const log = (name: string) => fs.appendFileSync(${JSON.stringify(logFile)}, \`\${process.env.SF_FALSIFIER ?? "clean"}:\${name}\\n\`);
describe("a", () => {
  it("A1_add", () => { log("A1_add"); expect(add(2, 3)).toBe(5); });
  it("sibling_test", () => { log("sibling_test"); expect(true).toBe(true); });
});
`,
    );
    fs.writeFileSync(
      bTest,
      `import fs from "node:fs";
import { describe, expect, it } from "vitest";
const log = (name: string) => fs.appendFileSync(${JSON.stringify(logFile)}, \`\${process.env.SF_FALSIFIER ?? "clean"}:\${name}\\n\`);
describe("b", () => {
  it("A2_other", () => { log("A2_other"); expect(true).toBe(true); });
});
`,
    );
    fs.writeFileSync(
      planFile,
      `---
touches:
  - ${prodFile}
  - ${aTest}
  - ${bTest}
criteria:
  - { id: A1, statement: "adds", proof: "test:${aTest}#A1_add", falsifiers: [return_zero] }
  - { id: A2, statement: "other", proof: "test:${bTest}#A2_other" }
---
# Plan
`,
    );

    const evidenceFile = path.join(REPO_ROOT, ".software-factory/proof-evidence/scope-plan.json");
    try {
      const res = runScript("scripts/run-proof-gate.ts", [planFile], REPO_ROOT);
      expect(res.ok, res.output).toBe(true);
      const falsifierLines = fs.readFileSync(logFile, "utf8").trim().split("\n").filter((l) => l.startsWith("return_zero:"));
      expect(falsifierLines).toEqual(["return_zero:A1_add"]);
    } finally {
      fs.rmSync(evidenceFile, { force: true });
    }
  });
});

describe("Development hooks", () => {
  it.skipIf(process.platform === "win32")("preserves static and architectural checks on RED commits and runs the full gate on push", () => {
    const dir = makeTempDir("amy-hooks-");
    const bin = path.join(dir, "bin");
    const log = path.join(dir, "hook.log");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "npm"), '#!/bin/sh\nprintf "npm %s\\n" "$*" >> "$HOOK_LOG"\n[ "$*" != "test --silent" ] && [ "$*" != "${HOOK_FAIL:-}" ]\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "sf"), '#!/bin/sh\nprintf "sf %s\\n" "$*" >> "$HOOK_LOG"\n[ "$*" != "${HOOK_FAIL:-}" ]\n', { mode: 0o755 });
    const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, HOOK_LOG: log };
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env, stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "core.hooksPath", path.join(REPO_ROOT, ".githooks"));
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.test");
    fs.writeFileSync(path.join(dir, "red.test.ts"), "throw new Error('RED');\n");
    git("add", "red.test.ts");
    git("commit", "-m", "RED");
    execFileSync("sh", [path.join(REPO_ROOT, ".githooks/pre-push")], { cwd: dir, env, stdio: "pipe" });
    expect(fs.readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "npm run build --silent",
      "npm run typecheck --silent",
      "npm run check:toolchain --silent",
      "npm run docs:check --silent",
      "npm run check:plans --silent",
      "npm run check:private --silent",
      "npm run check:config --silent",
      "npm run check:release --silent",
      "npm run lint --silent",
      "sf verify --allow-commands",
      "sf check --allow-commands",
      "npm run gate",
    ]);
    fs.writeFileSync(path.join(dir, "red.test.ts"), "throw new Error('still RED');\n");
    git("add", "red.test.ts");
    const before = git("rev-parse", "HEAD").toString().trim();
    for (const fail of ["run typecheck --silent", "run lint --silent", "check --allow-commands"]) {
      expect(() => execFileSync("git", ["commit", "-m", "must be rejected"], {
        cwd: dir, env: { ...env, HOOK_FAIL: fail }, stdio: "pipe",
      })).toThrow();
      expect(git("rev-parse", "HEAD").toString().trim()).toBe(before);
    }
    expect(() => execFileSync("sh", [path.join(REPO_ROOT, ".githooks/pre-push")], {
      cwd: dir, env: { ...env, HOOK_FAIL: "run gate" }, stdio: "pipe",
    })).toThrow();
  });
});

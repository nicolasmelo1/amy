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

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runPublic(scriptRel: string, args: string[], cwd: string): { ok: boolean; output: string } {
  try {
    const out = execFileSync(TSX_BIN, [path.join(REPO_ROOT, scriptRel), ...args], {
      cwd,
      env: { ...process.env, AMY_REPO_ROOT: cwd, PLANS_BASE: "main" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, output: out };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ""}\n${e.stderr ?? ""}` };
  }
}

function createCanonicalRepo(): { dir: string; planText: string } {
  const dir = makeTempDir("amy-lifecycle-e2e-");
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.test");

  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.mkdirSync(path.join(dir, "plans"), { recursive: true });
  fs.mkdirSync(path.join(dir, "docs/design"), { recursive: true });
  fs.mkdirSync(path.join(dir, ".software-factory"), { recursive: true });

  fs.writeFileSync(path.join(dir, ".software-factory/policy.yaml"), "gates: {}\n");
  fs.writeFileSync(
    path.join(dir, "docs/mechanisms.yaml"),
    `mechanisms:
  - id: calc
    says: math is exact
    paths: ["src/calc.ts"]
`,
  );
  fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return 0; }\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "base");
  git(dir, "checkout", "-b", "feature/calc");

  const planText = `---
sources:
  - { id: S1, kind: decision, said: "add returns the sum of two numbers" }
touches:
  - src/calc.ts
  - tests/calc.test.ts
criteria:
  - id: A1
    statement: "add returns the exact sum of two numbers"
    proof: "deferred:test:tests/calc.test.ts#A1"
    falsifiers: [return_zero_instead_of_sum]
    sources: [S1]
crosses:
  - { mechanism: calc, answer: works, proof: "deferred:A1" }
guarantee:
  - { holds: "add returns a + b", not_against: "floating point overflow" }
failures:
  - { step: add, when: "inputs are added", goes_to: "returns exact sum", criteria: [A1] }
exit: "add returns the exact sum"
---
# Calc
`;
  return { dir, planText };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Canonical E2E lifecycle: RED -> GREEN -> FALSIFY -> DELIVERY", () => {
  it("completes the full valid lifecycle using only public commands and generated evidence", () => {
    const { dir, planText } = createCanonicalRepo();

    // 2. Commit grooming
    fs.writeFileSync(path.join(dir, "plans/calc.md"), planText);
    git(dir, "add", "plans/calc.md");
    git(dir, "commit", "-m", "plans: groom calc");

    // 3. Implement and commit every declared proof
    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";

describe("calc", () => {
  it("A1: adds two numbers", () => {
    expect(add(2, 3)).toBe(5);
  });
});
`,
    );
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: add calc RED proof");

    // 4. Execute check:red -> produces .software-factory/proof-evidence/calc.red.json
    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    expect(fs.existsSync(path.join(dir, ".software-factory/proof-evidence/calc.red.json"))).toBe(true);

    // 5. Implement production behavior
    fs.writeFileSync(
      path.join(dir, "src/calc.ts"),
      `export function add(a: number, b: number): number {
  if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") return 0;
  return a + b;
}
`,
    );
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add");

    // 7. Execute check:proofs -> produces .software-factory/proof-evidence/calc.json
    const green = runPublic("scripts/run-proof-gate.ts", ["plans/calc.md"], dir);
    expect(green.ok, green.output).toBe(true);
    expect(fs.existsSync(path.join(dir, ".software-factory/proof-evidence/calc.json"))).toBe(true);

    // 8. Deliver the plan
    const deliveredText = planText
      .replace('proof: "deferred:test:tests/calc.test.ts#A1"', 'proof: "test:tests/calc.test.ts#A1"\n    done: true')
      .replace('proof: "deferred:A1"', 'proof: "A1"');
    fs.rmSync(path.join(dir, "plans/calc.md"));
    fs.writeFileSync(path.join(dir, "docs/design/calc.md"), deliveredText);
    git(dir, "add", "-A");
    git(dir, "commit", "-m", "docs: deliver calc");

    // 9. Execute check:delivered -> succeeds!
    const delivered = runPublic("scripts/check-delivered-plans.ts", [], dir);
    expect(delivered.ok, delivered.output).toBe(true);

    // Negative: making source stale after GREEN causes check:delivered to reject!
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b + 1; }\n");
    const stale = runPublic("scripts/check-delivered-plans.ts", [], dir);
    expect(stale.ok).toBe(false);
    expect(stale.output).toMatch(/stale|digest/i);
  });

  it("rejects RED test failing due to infrastructure error (ECONNREFUSED) rather than assertion", () => {
    const { dir, planText } = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), planText);
    git(dir, "add", "plans/calc.md");
    git(dir, "commit", "-m", "plans: groom calc");

    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, it } from "vitest";
describe("calc", () => {
  it("A1: adds two numbers", () => {
    throw new Error("connect ECONNREFUSED 127.0.0.1:9999");
  });
});
`,
    );
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: infra failure in RED");

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok).toBe(false);
    expect(red.output).toMatch(/infrastructure/i);
  });

  it("rejects falsifier name appearing only in a production comment", () => {
    const { dir, planText } = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), planText);
    fs.writeFileSync(
      path.join(dir, "src/calc.ts"),
      `// return_zero_instead_of_sum
export function add(a: number, b: number): number { return a + b; }
`,
    );
    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => {
  it("A1: adds two numbers", () => {
    if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") throw new Error("fake");
    expect(add(2, 3)).toBe(5);
  });
});
`,
    );

    const res = runPublic("scripts/run-proof-gate.ts", ["plans/calc.md"], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/artificial|production/i);
  });
});

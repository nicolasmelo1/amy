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

function runPublic(scriptRel: string, args: string[], cwd: string): { ok: boolean; code: number; output: string } {
  try {
    const out = execFileSync(TSX_BIN, [path.join(REPO_ROOT, scriptRel), ...args], {
      cwd,
      env: { ...process.env, PLANS_BASE: "main" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, code: 0, output: out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { ok: false, code: e.status ?? 1, output: `${e.stdout ?? ""}\n${e.stderr ?? ""}` };
  }
}

const PLAN_TEXT = `---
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

function createCanonicalRepo(withExistingPendingPlan = false): string {
  const dir = makeTempDir("amy-lifecycle-e2e-");
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.test");

  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.mkdirSync(path.join(dir, "plans"), { recursive: true });
  fs.mkdirSync(path.join(dir, "docs/design"), { recursive: true });
  fs.mkdirSync(path.join(dir, ".software-factory"), { recursive: true });

  fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
  fs.writeFileSync(path.join(dir, ".software-factory/policy.yaml"), "gates: {}\n");
  fs.writeFileSync(
    path.join(dir, "docs/mechanisms.yaml"),
    `mechanisms:
  - id: calc
    says: math is exact
    paths: ["src/calc.ts"]
`,
  );
  fs.writeFileSync(
    path.join(dir, "plans/next-steps.md"),
    withExistingPendingPlan ? "# Next steps\n\n| 1 | [Calc](calc.md) |\n" : "# Next steps\n",
  );
  if (withExistingPendingPlan) {
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
  }
  fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return 0; }\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "base");
  git(dir, "checkout", "-b", "feature/calc");
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Canonical E2E lifecycle with check-plan-board.ts", () => {
  it("passes check:plans after grooming, after RED + GREEN, and after delivery, and fails when RED evidence is deleted", () => {
    const dir = createCanonicalRepo();

    // 1. Groom and check:plans -> must pass
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const afterGroom = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(afterGroom.ok, afterGroom.output).toBe(true);

    // 2. Commit RED proof and run check:red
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

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: record calc RED gate");

    // 3. Implement production behavior and run check:plans -> must pass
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

    const afterGreen = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(afterGreen.ok, afterGreen.output).toBe(true);

    // 4. Run check:proofs (GREEN + FALSIFY)
    const proofs = runPublic("scripts/run-proof-gate.ts", ["plans/calc.md"], dir);
    expect(proofs.ok, proofs.output).toBe(true);

    // 5. Deliver the plan and run both check:plans and check:delivered -> both must pass
    const deliveredText = PLAN_TEXT
      .replace('proof: "deferred:test:tests/calc.test.ts#A1"', 'proof: "test:tests/calc.test.ts#A1"\n    done: true')
      .replace('proof: "deferred:A1"', 'proof: "A1"');
    fs.rmSync(path.join(dir, "plans/calc.md"));
    fs.writeFileSync(path.join(dir, "docs/design/calc.md"), deliveredText);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-m", "docs: deliver calc");

    const plansAfterDelivery = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(plansAfterDelivery.ok, plansAfterDelivery.output).toBe(true);

    const delivered = runPublic("scripts/check-delivered-plans.ts", [], dir);
    expect(delivered.ok, delivered.output).toBe(true);

    // 6. Deleting RED evidence causes check:plans to fail
    fs.rmSync(path.join(dir, ".software-factory/proof-evidence/calc.red.json"));
    const afterDeleteRed = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(afterDeleteRed.ok).toBe(false);
    expect(afterDeleteRed.output).toMatch(/RED/i);
  });

  it("rejects production implementation without RED evidence via check:plans", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add without RED");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/RED|proof/i);
  });

  it("enforces TDD via check:plans when executing an existing pending plan without regrooming it", () => {
    const dir = createCanonicalRepo(true);

    // Edit production file touched by existing pending plan plans/calc.md without RED evidence
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement existing pending plan without RED");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/RED|proof/i);
  });

  it("rejects manually fabricated RED evidence via check:plans", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(5); }); });
`,
    );
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: add calc proof");

    // Fabricate RED evidence without running run-red-gate.ts (missing runner attestation / wrong digest)
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": "sha256:fabricated" },
        sourceDigests: { "src/calc.ts": "sha256:fabricated" },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" }],
      }),
    );

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "feat: implement with fabricated RED");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/digest|snapshot|RED/i);
  });
});

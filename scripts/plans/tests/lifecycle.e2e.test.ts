import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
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

function runPublic(scriptRel: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}): { ok: boolean; code: number; output: string } {
  try {
    const out = execFileSync(TSX_BIN, [path.join(REPO_ROOT, scriptRel), ...args], {
      cwd,
      env: { ...process.env, PLANS_BASE: "main", ...env },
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
  }, 30_000);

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

  it("rejects fabricated RED evidence with exact real SHA-256 digests when independent execution does not confirm failure", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    // Write a test that actually PASSES against the base implementation (add returns 0)
    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: passes on base", () => { expect(add(2, 3)).toBe(0); }); });
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: passing test on base");

    const sha256 = (s: string) => `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
    const baseSrc = fs.readFileSync(path.join(dir, "src/calc.ts"), "utf8");

    // Fabricate RED evidence with EXACT real digests claiming status: "failed"
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": sha256(testContent) },
        sourceDigests: { "src/calc.ts": sha256(baseSrc) },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" }],
      }),
    );
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: exact-digest fabricated RED");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement with exact-digest fabricated RED");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/independent|reproduc|passed|falsifier/i);
  });

  it("does not activate an unrelated pending plan sharing src/calc.ts when only calc.md is explicitly executed", () => {
    const dir = createCanonicalRepo(true);
    // Add a second unrelated pending plan on main that also touches src/calc.ts
    git(dir, "checkout", "main");
    const otherPlan = PLAN_TEXT.replace("# Calc", "# Other Calc").replace("tests/calc.test.ts", "tests/other.test.ts");
    fs.writeFileSync(path.join(dir, "plans/other.md"), otherPlan);
    fs.writeFileSync(
      path.join(dir, "plans/next-steps.md"),
      "# Next steps\n\n| 1 | [Calc](calc.md) |\n| 2 | [Other](other.md) |\n",
    );
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: add unrelated pending plan sharing src/calc.ts");
    git(dir, "checkout", "feature/calc");
    git(dir, "merge", "--ff-only", "main");

    // Execute ONLY plans/calc.md legitimately
    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds two numbers", () => { expect(add(2, 3)).toBe(5); }); });
`,
    );
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc RED proof");

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: calc RED");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement calc");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok, res.output).toBe(true);
  });

  it("rejects RED test failing due to infrastructure error (ECONNREFUSED) rather than assertion", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, it } from "vitest";
describe("calc", () => {
  it("A1: adds two numbers", () => { throw new Error("connect ECONNREFUSED 127.0.0.1:9999"); });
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
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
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

  it("reproduces RED faithfully when proof imports unchanged helper and production dependency not in touches", () => {
    const dir = createCanonicalRepo();
    git(dir, "checkout", "main");
    fs.writeFileSync(path.join(dir, "src/helper.ts"), "export const ZERO = 0;\n");
    fs.writeFileSync(path.join(dir, "src/calc.ts"), 'import { ZERO } from "./helper.js";\nexport function add(a: number, b: number): number { return ZERO; }\n');
    fs.writeFileSync(path.join(dir, "tests/test-util.ts"), "export const EXPECTED_SUM = 5;\n");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "base: add unchanged helper and test-util");
    git(dir, "checkout", "feature/calc");
    git(dir, "merge", "--ff-only", "main");

    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
import { EXPECTED_SUM } from "./test-util.js";
describe("calc", () => { it("A1: adds two numbers", () => { expect(add(2, 3)).toBe(EXPECTED_SUM); }); });
`,
    );
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc RED importing unchanged helpers");

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: calc RED");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok, res.output).toBe(true);
  });

  it("rejects skipped RED test even when fabricated RED evidence claims status failed", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it.skip("A1: skipped test", () => { expect(add(2, 3)).toBe(5); }); });
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: skipped RED test");

    const sha256 = (s: string) => `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
    const baseSrc = fs.readFileSync(path.join(dir, "src/calc.ts"), "utf8");
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": sha256(testContent) },
        sourceDigests: { "src/calc.ts": sha256(baseSrc) },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" }],
      }),
    );
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: fabricated RED for skipped test");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/skipped|did not fail|reproduc/i);
  });

  it("rejects RED evidence first introduced after production implementation", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(5); }); });
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc proof");

    const sha256 = (s: string) => `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
    const baseSrc = fs.readFileSync(path.join(dir, "src/calc.ts"), "utf8");

    // Implement production BEFORE recording RED evidence!
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add before RED evidence");

    // Retrospectively add RED evidence after production commit
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": sha256(testContent) },
        sourceDigests: { "src/calc.ts": sha256(baseSrc) },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" }],
      }),
    );
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: retrospective RED evidence");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/after production|before production|retrospective/i);
  });

  it("rejects stale GREEN evidence via check:delivered when source changes after check:proofs", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(
      path.join(dir, "src/calc.ts"),
      `export function add(a: number, b: number): number {
  if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") return 0;
  return a + b;
}
`,
    );
    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(5); }); });
`,
    );
    const proofs = runPublic("scripts/run-proof-gate.ts", ["plans/calc.md"], dir);
    expect(proofs.ok, proofs.output).toBe(true);

    const deliveredText = PLAN_TEXT
      .replace('proof: "deferred:test:tests/calc.test.ts#A1"', 'proof: "test:tests/calc.test.ts#A1"\n    done: true')
      .replace('proof: "deferred:A1"', 'proof: "A1"');
    fs.rmSync(path.join(dir, "plans/calc.md"));
    fs.writeFileSync(path.join(dir, "docs/design/calc.md"), deliveredText);

    // Mutate source after GREEN evidence was produced
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b + 1; }\n");
    const stale = runPublic("scripts/check-delivered-plans.ts", [], dir);
    expect(stale.ok).toBe(false);
    expect(stale.output).toMatch(/stale|digest/i);
  });

  it("rejects RED evidence introduced in the same commit as production implementation", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(5); }); });
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc proof");

    const sha256 = (s: string) => `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
    const baseSrc = fs.readFileSync(path.join(dir, "src/calc.ts"), "utf8");
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": sha256(testContent) },
        sourceDigests: { "src/calc.ts": sha256(baseSrc) },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" }],
      }),
    );
    // Commit RED evidence in the SAME commit as production implementation
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "feat: implement add together with RED evidence");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/strictly before|same commit|before production/i);
  });

  it("rejects RED evidence referencing selector A2 when frozen criterion requires A1", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => {
  it("A1: adds", () => { expect(add(2, 3)).toBe(5); });
  it("A2: other", () => { expect(add(2, 3)).toBe(5); });
});
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc proof");

    const sha256 = (s: string) => `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
    const baseSrc = fs.readFileSync(path.join(dir, "src/calc.ts"), "utf8");
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": sha256(testContent) },
        sourceDigests: { "src/calc.ts": sha256(baseSrc) },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A2", status: "failed", failureKind: "assertion" }],
      }),
    );
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: wrong selector in RED");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/A2|proof.*mismatch|declared/i);
  });

  it("rejects placeholder RED evidence committed before implementation and replaced afterward", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(5); }); });
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc proof");

    // Commit placeholder RED evidence before production
    fs.mkdirSync(path.join(dir, ".software-factory/proof-evidence"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".software-factory/proof-evidence/calc.red.json"), "{}\n");
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: placeholder RED");

    const sha256 = (s: string) => `sha256:${crypto.createHash("sha256").update(s).digest("hex")}`;
    const baseSrc = fs.readFileSync(path.join(dir, "src/calc.ts"), "utf8");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add");

    // Replace placeholder with valid RED evidence AFTER production
    fs.writeFileSync(
      path.join(dir, ".software-factory/proof-evidence/calc.red.json"),
      JSON.stringify({
        plan: "plans/calc.md",
        base: git(dir, "rev-parse", "main"),
        proofDigests: { "tests/calc.test.ts": sha256(testContent) },
        sourceDigests: { "src/calc.ts": sha256(baseSrc) },
        results: [{ criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" }],
      }),
    );
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: replace placeholder RED after prod");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok).toBe(false);
    expect(res.output).toMatch(/placeholder|modified after production|retrospective/i);
  });

  it("reproduces RED when proof imports a newly introduced RED helper file", () => {
    const dir = createCanonicalRepo();
    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    // Introduce a brand-new RED test helper alongside the RED proof
    fs.writeFileSync(path.join(dir, "tests/red-helper.ts"), "export const PAIR = [2, 3] as const;\n");
    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
import { PAIR } from "./red-helper.js";
describe("calc", () => { it("A1: adds", () => { expect(add(PAIR[0], PAIR[1])).toBe(5); }); });
`,
    );
    git(dir, "add", "tests/");
    git(dir, "commit", "-m", "test: add calc RED proof and new helper");

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: calc RED");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: implement add");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok, res.output).toBe(true);
  });

  it("verifies already-satisfied criterion passes on base and rejects its declared falsifier", () => {
    const dir = createCanonicalRepo();
    git(dir, "checkout", "main");
    fs.writeFileSync(
      path.join(dir, "src/calc.ts"),
      `export function add(a: number, b: number): number {
  if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") return 0;
  return a + b;
}
`,
    );
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "base: add already works with falsifier");
    git(dir, "checkout", "feature/calc");
    git(dir, "merge", "--ff-only", "main");

    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    const testContent = `import { describe, expect, it } from "vitest";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(5); }); });
`;
    fs.writeFileSync(path.join(dir, "tests/calc.test.ts"), testContent);
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc proof for already-satisfied behavior");

    // Run actual check:red — observes passing base, executes falsifier, produces already-satisfied RED evidence
    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: already-satisfied RED with falsifier");

    fs.writeFileSync(
      path.join(dir, "src/calc.ts"),
      `export function add(a: number, b: number): number {
  if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") return 0;
  return a + b; // touched
}
`,
    );
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: touch calc");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok, res.output).toBe(true);
  }, 30_000);

  it("does not falsely activate a pending plan when only incidental lock or registry files change, but still enforces TDD on production edits", () => {
    const dir = createCanonicalRepo();
    git(dir, "checkout", "main");
    fs.mkdirSync(path.join(dir, ".software-factory/locks"), { recursive: true });
    fs.mkdirSync(path.join(dir, "registry"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".software-factory/locks/dependencies.lock.json"), "{}\n");
    fs.writeFileSync(path.join(dir, "registry/cli.json"), "{}\n");
    const pendingWithIncidental = PLAN_TEXT.replace(
      "  - tests/calc.test.ts",
      "  - tests/calc.test.ts\n  - .software-factory/locks/dependencies.lock.json\n  - registry/cli.json",
    );
    fs.writeFileSync(path.join(dir, "plans/calc.md"), pendingWithIncidental);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "base: add pending plan with lock and registry touches");
    git(dir, "checkout", "feature/calc");
    git(dir, "merge", "--ff-only", "main");

    // Touching only incidental lock and registry files must NOT falsely activate plans/calc.md
    fs.writeFileSync(path.join(dir, ".software-factory/locks/dependencies.lock.json"), '{"v":2}\n');
    fs.writeFileSync(path.join(dir, "registry/cli.json"), '{"v":2}\n');
    git(dir, "add", ".");
    git(dir, "commit", "-m", "chore: update lock and registry only");

    const incidentalOnly = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(incidentalOnly.ok, incidentalOnly.output).toBe(true);

    // Touching the actual production file MUST still enforce TDD and reject without RED evidence
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: edit production without RED");

    const withProd = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(withProd.ok).toBe(false);
    expect(withProd.output).toMatch(/RED|proof/i);
  });

  it("does not falsely activate multiple unrelated pending plans when a non-plan change edits a shared entrypoint", () => {
    const dir = createCanonicalRepo(true);
    git(dir, "checkout", "main");
    const otherPlan = PLAN_TEXT.replace("# Calc", "# Other Calc").replace("tests/calc.test.ts", "tests/other.test.ts");
    fs.writeFileSync(path.join(dir, "plans/other.md"), otherPlan);
    fs.writeFileSync(
      path.join(dir, "plans/next-steps.md"),
      "# Next steps\n\n| 1 | [Calc](calc.md) |\n| 2 | [Other](other.md) |\n",
    );
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: add second pending plan sharing src/calc.ts");
    git(dir, "checkout", "feature/calc");
    git(dir, "merge", "--ff-only", "main");

    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "fix: hotfix shared entrypoint without executing either plan");

    const res = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(res.ok, res.output).toBe(true);
  });

  it("verifies already-satisfied criterion whose falsifier hook is wired on the branch rather than pre-planted on base", () => {
    const dir = createCanonicalRepo();
    git(dir, "checkout", "main");
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "base: add already works without pre-planted falsifier");
    git(dir, "checkout", "feature/calc");
    git(dir, "merge", "--ff-only", "main");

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
    git(dir, "commit", "-m", "test: calc proof");

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: calc RED");

    // Without wiring the production falsifier hook, check:plans must reject it.
    fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number): number { return a + b; }\n// touched\n");
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: touch without falsifier");
    const withoutHook = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(withoutHook.ok).toBe(false);

    // Once the branch wires the production falsifier hook, check:plans and check:proofs pass.
    fs.writeFileSync(
      path.join(dir, "src/calc.ts"),
      `export function add(a: number, b: number): number {
  if (process.env.SF_FALSIFIER === "return_zero_instead_of_sum") return 0;
  return a + b;
}
`,
    );
    git(dir, "add", "src/calc.ts");
    git(dir, "commit", "-m", "feat: wire falsifier hook");

    const withHook = runPublic("scripts/check-plan-board.ts", [], dir);
    expect(withHook.ok, withHook.output).toBe(true);
    const proofs = runPublic("scripts/run-proof-gate.ts", ["plans/calc.md"], dir);
    expect(proofs.ok, proofs.output).toBe(true);
  }, 30_000);

  it("reproduces RED with repo node_modules without changing the hook index", () => {
    const dir = createCanonicalRepo();
    fs.mkdirSync(path.join(dir, "node_modules/fake-dep"), { recursive: true });
    fs.writeFileSync(path.join(dir, "node_modules/fake-dep/package.json"), '{"name":"fake-dep","type":"module","main":"./index.js"}\n');
    fs.writeFileSync(path.join(dir, "node_modules/fake-dep/index.js"), "export const EXPECTED = 5;\n");

    fs.writeFileSync(path.join(dir, "plans/calc.md"), PLAN_TEXT);
    fs.writeFileSync(path.join(dir, "plans/next-steps.md"), "# Next steps\n\n| 1 | [Calc](calc.md) |\n");
    git(dir, "add", "plans/");
    git(dir, "commit", "-m", "plans: groom calc");

    fs.writeFileSync(
      path.join(dir, "tests/calc.test.ts"),
      `import { describe, expect, it } from "vitest";
import { EXPECTED } from "fake-dep";
import { add } from "../src/calc.js";
describe("calc", () => { it("A1: adds", () => { expect(add(2, 3)).toBe(EXPECTED); }); });
`,
    );
    git(dir, "add", "tests/calc.test.ts");
    git(dir, "commit", "-m", "test: calc proof using node_modules");

    const red = runPublic("scripts/run-red-gate.ts", ["plans/calc.md"], dir);
    expect(red.ok, red.output).toBe(true);
    git(dir, "add", ".software-factory/proof-evidence/calc.red.json");
    git(dir, "commit", "-m", "evidence: calc RED");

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

    const index = path.join(git(dir, "rev-parse", "--absolute-git-dir"), "index");
    const stagedBefore = git(dir, "write-tree");
    const board = runPublic("scripts/check-plan-board.ts", [], dir, { GIT_INDEX_FILE: index });
    expect(board.ok, board.output).toBe(true);
    expect(git(dir, "write-tree")).toBe(stagedBefore);
    expect(git(dir, "status", "--porcelain")).toBe("");
  }, 30_000);
});

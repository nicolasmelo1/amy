import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deliveredPromises } from "../delivered.js";
import { obligationProblems } from "../obligations.js";
import { proofExecutionProblems } from "../proofs.js";
import { tddProblems } from "../tdd.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function sha256(content: string): string {
  return `sha256:${crypto.createHash("sha256").update(content).digest("hex")}`;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initTempRepo(): { dir: string; base: string } {
  const dir = makeTempDir("amy-tdd-repo-");
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.test");
  fs.writeFileSync(path.join(dir, "README.md"), "# test\n");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.mkdirSync(path.join(dir, "plans"), { recursive: true });
  fs.mkdirSync(path.join(dir, "docs/design"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src/calc.ts"), "export function add(a: number, b: number) { return 0; }\n");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "base");
  const base = git(dir, "rev-parse", "HEAD");
  return { dir, base };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("RED integration: criterion proof execution and selector precision", () => {
  it("rejects selector A1 accidentally matching test A10", () => {
    const problems = proofExecutionProblems({
      planFile: "docs/design/sample.md",
      criteria: [{ id: "A1", proof: "test:tests/sample.test.ts#A1" }],
      executedTests: [
        { file: "tests/sample.test.ts", name: "A10: unrelated tenth criterion", status: "passed" },
      ],
      requiredAssertions: new Set(),
      exists: () => true,
      evidenceDigests: { "tests/sample.test.ts": "sha256:a" },
      currentDigests: { "tests/sample.test.ts": "sha256:a" },
      environment: { ci: false, env: {}, builtDist: true },
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/A1.*matches no executed test/i);
  });

  it("rejects different selectors resolving ambiguously to the same test", () => {
    const problems = proofExecutionProblems({
      planFile: "docs/design/sample.md",
      criteria: [
        { id: "A1", proof: "test:tests/sample.test.ts#A1" },
        { id: "A2", proof: "test:tests/sample.test.ts#preserves" },
      ],
      executedTests: [
        { file: "tests/sample.test.ts", name: "A1: preserves sibling folds", status: "passed" },
      ],
      requiredAssertions: new Set(),
      exists: () => true,
      evidenceDigests: { "tests/sample.test.ts": "sha256:a" },
      currentDigests: { "tests/sample.test.ts": "sha256:a" },
      environment: { ci: false, env: {}, builtDist: true },
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/ambiguous|same test/i);
  });

  it("rejects unsupported proof types in deliveredPlans instead of silently passing", () => {
    const note = `---
criteria:
  - { id: A1, statement: "holds", proof: "manual:checked-by-hand", done: true }
---
# Note
`;
    const problems = deliveredPromises({
      notes: { "docs/design/note.md": note },
      requiredAssertions: new Set(),
      exists: () => true,
    });
    expect(problems.length).toBeGreaterThan(0);
  });

  it("rejects empty caller-provided digest maps instead of bypassing staleness checks", () => {
    const problems = proofExecutionProblems({
      planFile: "docs/design/sample.md",
      criteria: [{ id: "A1", proof: "test:tests/sample.test.ts#A1" }],
      executedTests: [
        { file: "tests/sample.test.ts", name: "A1: holds", status: "passed" },
      ],
      requiredAssertions: new Set(),
      exists: () => true,
      evidenceDigests: {},
      currentDigests: {},
      environment: { ci: false, env: {}, builtDist: true },
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/digest|missing/i);
  });
});

describe("RED integration: execution boundaries require positive evidence", () => {
  it("does not treat unset AMY_SUPERVISOR as positive evidence of supervisor execution", () => {
    const problems = proofExecutionProblems({
      planFile: "docs/design/sample.md",
      criteria: [{ id: "A5", proof: "test:tests/supervisor.test.ts#A5", boundary: "supervisor" }],
      executedTests: [
        { file: "tests/supervisor.test.ts", name: "A5: supervised restart", status: "passed" },
      ],
      requiredAssertions: new Set(),
      exists: () => true,
      evidenceDigests: { "tests/supervisor.test.ts": "sha256:a" },
      currentDigests: { "tests/supervisor.test.ts": "sha256:a" },
      environment: { ci: false, env: {}, builtDist: true },
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/supervisor/i);
  });

  it("does not treat an existing dist directory as positive evidence that the built CLI was exercised", () => {
    const problems = proofExecutionProblems({
      planFile: "docs/design/sample.md",
      criteria: [{ id: "A1", proof: "test:tests/cli.test.ts#A1", boundary: "built-cli" }],
      executedTests: [
        { file: "tests/cli.test.ts", name: "A1: cli runs", status: "passed" },
      ],
      requiredAssertions: new Set(),
      exists: () => true,
      evidenceDigests: { "tests/cli.test.ts": "sha256:a" },
      currentDigests: { "tests/cli.test.ts": "sha256:a" },
      environment: { ci: false, env: {}, builtDist: true },
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/built-cli/i);
  });
});

describe("RED integration: mechanism obligations completeness", () => {
  it("rejects failure declarations with missing or empty criteria mappings", () => {
    const problems = obligationProblems({
      planFile: "plans/update.md",
      touches: ["packages/cli/src/update.ts"],
      criteria: [{ id: "A1", proof: "deferred:test:packages/cli/tests/update.test.ts#A1" }],
      crosses: [
        {
          mechanism: "install-and-update",
          answer: "works",
          proof: "deferred:A1",
          obligations: {
            "partial-failure": "A1",
            rollback: "A1",
            "installation-consistency": "A1",
            recovery: "A1",
          },
        },
      ],
      failures: [
        { step: "update", when: "boot fails", goes_to: "rollback" },
      ],
      catalog: [
        {
          id: "install-and-update",
          paths: ["packages/cli/src/update.ts"],
          obligations: ["partial-failure", "rollback", "installation-consistency", "recovery"],
        },
      ],
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/failure.*criteria/i);
  });

  it("rejects obligations mapped to criteria without valid proofs", () => {
    const problems = obligationProblems({
      planFile: "plans/update.md",
      touches: ["packages/cli/src/update.ts"],
      criteria: [{ id: "A1", proof: "" }],
      crosses: [
        {
          mechanism: "install-and-update",
          answer: "works",
          proof: "deferred:A1",
          obligations: {
            "partial-failure": "A1",
            rollback: "A1",
            "installation-consistency": "A1",
            recovery: "A1",
          },
        },
      ],
      failures: [
        { step: "update", when: "boot fails", goes_to: "rollback", criteria: ["A1"] },
      ],
      catalog: [
        {
          id: "install-and-update",
          paths: ["packages/cli/src/update.ts"],
          obligations: ["partial-failure", "rollback", "installation-consistency", "recovery"],
        },
      ],
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/A1.*proof/i);
  });
});

describe("RED integration: real git repo TDD ordering and fabricated evidence rejection", () => {
  it("rejects production code committed after only some required proofs exist", () => {
    const { base } = initTempRepo();
    const planText = `---
sources: [{ id: S1, kind: decision, said: "add works" }]
touches:
  - src/calc.ts
  - tests/calc-a1.test.ts
  - tests/calc-a2.test.ts
criteria:
  - { id: A1, statement: "adds positives", proof: "deferred:test:tests/calc-a1.test.ts#A1", sources: [S1] }
  - { id: A2, statement: "adds negatives", proof: "deferred:test:tests/calc-a2.test.ts#A2", sources: [S1] }
crosses: [{ mechanism: config, answer: n/a, why: "pure math fixture" }]
guarantee: [{ holds: "sum is exact", not_against: "overflow" }]
exit: "add works"
---
# Calc
`;
    const problems = tddProblems({
      planFile: "plans/calc.md",
      planText,
      base,
      steps: [
        { id: "c1", files: ["plans/calc.md"], plans: new Map([["plans/calc.md", planText]]) },
        // Only tests/calc-a1.test.ts committed before production!
        { id: "c2", files: ["tests/calc-a1.test.ts"], plans: new Map() },
        { id: "c3", files: ["src/calc.ts"], plans: new Map() },
      ],
      redEvidence: {
        plan: "plans/calc.md",
        base,
        proofDigests: {
          "tests/calc-a1.test.ts": sha256("a1"),
          "tests/calc-a2.test.ts": sha256("a2"),
        },
        sourceDigests: { "src/calc.ts": sha256("base") },
        results: [
          { criterionId: "A1", proof: "test:tests/calc-a1.test.ts#A1", status: "failed", failureKind: "assertion" },
          { criterionId: "A2", proof: "test:tests/calc-a2.test.ts#A2", status: "failed", failureKind: "assertion" },
        ],
      },
      currentProofDigests: {
        "tests/calc-a1.test.ts": sha256("a1"),
        "tests/calc-a2.test.ts": sha256("a2"),
      },
      baseSourceDigests: { "src/calc.ts": sha256("base") },
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/calc-a2\.test\.ts|all declared proofs/i);
  });

  it("rejects RED evidence belonging to another plan or criterion proof", () => {
    const { base } = initTempRepo();
    const planText = `---
sources: [{ id: S1, kind: decision, said: "add works" }]
touches: [src/calc.ts, tests/calc.test.ts]
criteria:
  - { id: A1, statement: "adds", proof: "deferred:test:tests/calc.test.ts#A1", sources: [S1] }
crosses: [{ mechanism: config, answer: n/a, why: "pure math fixture" }]
guarantee: [{ holds: "sum is exact", not_against: "overflow" }]
exit: "add works"
---
# Calc
`;
    const wrongPlan = tddProblems({
      planFile: "plans/calc.md",
      planText,
      base,
      steps: [
        { id: "c1", files: ["plans/calc.md"], plans: new Map([["plans/calc.md", planText]]) },
        { id: "c2", files: ["tests/calc.test.ts"], plans: new Map() },
        { id: "c3", files: ["src/calc.ts"], plans: new Map() },
      ],
      redEvidence: {
        plan: "plans/other-plan.md",
        base,
        proofDigests: { "tests/calc.test.ts": sha256("a1") },
        sourceDigests: { "src/calc.ts": sha256("base") },
        results: [
          { criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" },
        ],
      },
      currentProofDigests: { "tests/calc.test.ts": sha256("a1") },
      baseSourceDigests: { "src/calc.ts": sha256("base") },
    });
    expect(wrongPlan.length).toBeGreaterThan(0);
    expect(wrongPlan.join("\n")).toMatch(/plan.*other-plan/i);
  });

  it("rejects empty source and proof digest sets in TDD validation", () => {
    const { base } = initTempRepo();
    const planText = `---
sources: [{ id: S1, kind: decision, said: "add works" }]
touches: [src/calc.ts, tests/calc.test.ts]
criteria:
  - { id: A1, statement: "adds", proof: "deferred:test:tests/calc.test.ts#A1", sources: [S1] }
crosses: [{ mechanism: config, answer: n/a, why: "pure math fixture" }]
guarantee: [{ holds: "sum is exact", not_against: "overflow" }]
exit: "add works"
---
# Calc
`;
    const problems = tddProblems({
      planFile: "plans/calc.md",
      planText,
      base,
      steps: [
        { id: "c1", files: ["plans/calc.md"], plans: new Map([["plans/calc.md", planText]]) },
        { id: "c2", files: ["tests/calc.test.ts"], plans: new Map() },
        { id: "c3", files: ["src/calc.ts"], plans: new Map() },
      ],
      redEvidence: {
        plan: "plans/calc.md",
        base,
        proofDigests: {},
        sourceDigests: {},
        results: [
          { criterionId: "A1", proof: "test:tests/calc.test.ts#A1", status: "failed", failureKind: "assertion" },
        ],
      },
      currentProofDigests: {},
      baseSourceDigests: {},
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(/digest/i);
  });
});

describe("RED integration: actual falsifier execution against real vitest fixture", () => {
  it("executes unmodified and SF_FALSIFIER-mutated runs via the proof runner", async () => {
    const { runProofGate } = await import("../runner.js");
    const dir = makeTempDir("amy-falsifier-fixture-");
    const prodFile = path.join(dir, "fold.ts");
    const testFile = path.join(dir, "fold.test.ts");

    fs.writeFileSync(
      prodFile,
      `export function foldLanes(lanes: Array<{ id: string; ok: boolean }>) {
  if (process.env.SF_FALSIFIER === "discard_sibling_folds") {
    return [];
  }
  if (process.env.SF_FALSIFIER === "noop_mutation") {
    return lanes.filter((l) => l.ok).map((l) => l.id);
  }
  return lanes.filter((l) => l.ok).map((l) => l.id);
}
`,
    );

    fs.writeFileSync(
      testFile,
      `import { describe, expect, it } from "vitest";
import { foldLanes } from "./fold.js";

describe("foldLanes", () => {
  it("A1: preserves successful sibling folds", () => {
    expect(foldLanes([{ id: "a", ok: true }, { id: "b", ok: false }])).toEqual(["a"]);
  });
});
`,
    );

    // Meaningful mutation passes falsification
    const good = runProofGate({
      cwd: REPO_ROOT,
      testFiles: [testFile],
      criteria: [
        {
          id: "A1",
          statement: "preserves successful sibling folds",
          proof: `test:${testFile}#A1`,
          falsifiers: ["discard_sibling_folds"],
        },
      ],
    });
    expect(good.problems).toEqual([]);

    // No-op mutation that leaves test passing is rejected
    const weak = runProofGate({
      cwd: REPO_ROOT,
      testFiles: [testFile],
      criteria: [
        {
          id: "A1",
          statement: "preserves successful sibling folds",
          proof: `test:${testFile}#A1`,
          falsifiers: ["noop_mutation"],
        },
      ],
    });
    expect(weak.problems.length).toBeGreaterThan(0);
    expect(weak.problems.join("\n")).toMatch(/noop_mutation.*passing/i);
  });
});

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import yaml from "yaml";

/**
 * The surface this row delivers. It lives in a file of its own rather than
 * beside the registry's proofs: a red proof in that file would take a delivered
 * contract's evidence down with it until this row lands.
 */
const repository = path.resolve(import.meta.dirname, "../../..");
const tsx = path.join(repository, "node_modules/.bin/tsx");
const gateScript = path.join(repository, "packages/services/gates/the-surface-is-the-registry.ts");
const surfaceFile = path.join(repository, "packages/services/surface.yaml");

/** Every built-in this row moves, by the words a person types (S30). */
const MOVED: readonly string[] = [
  "status",
  "look",
  "tick",
  "run",
  "brief show",
  "brief sections",
  "brief write",
  "brief check",
  "budget",
  "add",
  "update",
  "doctor",
  "skills",
  "plugin list",
  "config explain",
  "workflow new",
  "workflow add",
  "workflow check",
  "workflow patch",
  "workflow list",
  "queue prune",
  "queue recover",
  "start",
  "stop",
  "contract",
  "mount-check",
  "discover",
];

describe("the surface this row delivers", () => {
  it("delivers every operation this row moves", () => {
    const text = fs.existsSync(surfaceFile) ? fs.readFileSync(surfaceFile, "utf8") : "";
    expect(text).not.toBe("");
    const parsed = yaml.parse(text) as {
      operations?: { id: string; cli?: readonly string[]; status?: string; plan?: string }[];
    } | null;
    const rows = parsed?.operations ?? [];
    expect(rows.length).toBeGreaterThan(0);

    const byWords = new Map(rows.map((one) => [(one.cli ?? []).join(" "), one] as const));
    const missing = MOVED.filter((words) => byWords.get(words) === undefined);
    const pending = MOVED.filter((words) => byWords.get(words)?.status !== "delivered").map((words) => ({ words, status: byWords.get(words)?.status }));
    const undrawn = MOVED.filter((words) => byWords.get(words)?.plan === undefined);
    expect({ missing, pending, undrawn }).toEqual({ missing: [], pending: [], undrawn: [] });

    // And the gate that keeps the surface and the contract agreeing is green.
    const run = spawnSync(tsx, [gateScript], { cwd: repository, encoding: "utf8" });
    expect({ status: run.status, said: run.stderr?.slice(-400) }).toEqual({ status: 0, said: "" });
  });
});

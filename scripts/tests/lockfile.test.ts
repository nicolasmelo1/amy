import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const LOCK = path.join(ROOT, "package-lock.json");

/** The lockfile as npm writes it: one entry per installed package, and one per workspace. */
interface Lockfile {
  lockfileVersion: number;
  packages: Record<string, { version?: string; resolved?: string; integrity?: string; link?: boolean }>;
}

const lock = JSON.parse(fs.readFileSync(LOCK, "utf8")) as Lockfile;

/** A version as the numbers it is compared by, which is all a `major.minor.patch` needs. */
function numbers(version: string): number[] {
  return version.split("-")[0]!.split(".").map((one) => Number(one));
}

/** Whether `a` is a later version than `b`. */
function later(a: string, b: string): boolean {
  const [one, other] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(one.length, other.length); i += 1) {
    const [left, right] = [one[i] ?? 0, other[i] ?? 0];
    if (left !== right) return left > right;
  }
  return false;
}

describe("the lockfile this repository ships", () => {
  it("resolves every cross-spawn above the version its advisory names", () => {
    // GHSA-ghv9-86vm-4v8m: command injection through 7.0.6, fixed in 7.0.7.
    const copies = Object.entries(lock.packages).filter(([at]) => at === "node_modules/cross-spawn" || at.endsWith("/node_modules/cross-spawn"));
    expect(copies.length).toBeGreaterThan(0);
    for (const [at, entry] of copies) {
      expect(entry.version, at).toBeDefined();
      expect(later(entry.version!, "7.0.6"), `${at} is ${entry.version}`).toBe(true);
    }
  });

  it("names a registry tarball with its integrity for every package it installs", () => {
    // A workspace is a link to a directory in this repository, and resolves to no tarball.
    const installed = Object.entries(lock.packages).filter(([at, entry]) => at !== "" && entry.link !== true && entry.resolved !== undefined);
    expect(installed.length).toBeGreaterThan(0);
    const hand = installed.filter(([, entry]) => !entry.resolved!.startsWith("https://registry.npmjs.org/") || !entry.integrity);
    expect(hand.map(([at]) => at)).toEqual([]);
  });

  it("describes every workspace at the version its own package.json declares", () => {
    const workspaces = Object.entries(lock.packages).filter(([at, entry]) => at !== "" && (entry.link === true || at.startsWith("packages/") || at.startsWith("plugins/") || at.startsWith("examples/") || at.startsWith("scripts/")) && fs.existsSync(path.join(ROOT, at, "package.json")));
    expect(workspaces.length).toBeGreaterThan(0);
    const moved = workspaces.filter(([at, entry]) => {
      const declared = JSON.parse(fs.readFileSync(path.join(ROOT, at, "package.json"), "utf8")) as { version?: string };
      return declared.version !== undefined && entry.version !== undefined && declared.version !== entry.version;
    });
    expect(moved.map(([at]) => at)).toEqual([]);
  });
});

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const LOCK = path.join(ROOT, "package-lock.json");

interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface LockEntry {
  version?: string;
  resolved?: string;
  link?: boolean;
  hasInstallScript?: boolean;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface Lockfile {
  packages: Record<string, LockEntry>;
}

const lock = JSON.parse(fs.readFileSync(LOCK, "utf8")) as Lockfile;

function workspaceManifests(): string[] {
  const manifests: string[] = [];
  for (const group of ["packages", "plugins"]) {
    const dir = path.join(ROOT, group);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = path.join(dir, entry.name, "package.json");
      if (fs.existsSync(manifest)) manifests.push(manifest);
    }
  }
  return manifests;
}

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(full));
    else if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(entry.name)) files.push(full);
  }
  return files;
}

/** Walks the runtime dependency closure of a workspace package in package-lock.json. */
function runtimeClosure(workspacePath: string): Map<string, LockEntry> {
  const visited = new Map<string, LockEntry>();
  const queue = [workspacePath];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    const entry = lock.packages[current];
    if (!entry) continue;
    visited.set(current, entry);
    const deps = { ...entry.dependencies, ...entry.optionalDependencies };
    for (const dep of Object.keys(deps)) {
      const candidates = [
        `${current}/node_modules/${dep}`,
        `node_modules/${dep}`,
      ];
      for (const candidate of candidates) {
        const target = lock.packages[candidate];
        if (!target) continue;
        if (target.link && target.resolved) {
          queue.push(target.resolved);
        } else {
          queue.push(candidate);
        }
        break;
      }
    }
  }
  return visited;
}

describe("no native compiler on install", () => {
  it("declares no fs-ext in any package or plugin manifest", () => {
    const offenders: string[] = [];
    for (const manifest of workspaceManifests()) {
      const pkg = JSON.parse(fs.readFileSync(manifest, "utf8")) as PackageJson;
      const sections = [
        pkg.dependencies,
        pkg.devDependencies,
        pkg.optionalDependencies,
        pkg.peerDependencies,
      ];
      for (const section of sections) {
        if (!section) continue;
        for (const name of Object.keys(section)) {
          if (name === "fs-ext" || name === "@types/fs-ext") {
            offenders.push(`${path.relative(ROOT, manifest)} -> ${name}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("carries no fs-ext entry in package-lock.json", () => {
    const offenders = Object.keys(lock.packages).filter(
      (at) =>
        at === "node_modules/fs-ext" ||
        at.endsWith("/node_modules/fs-ext") ||
        at === "node_modules/@types/fs-ext" ||
        at.endsWith("/node_modules/@types/fs-ext"),
    );
    expect(offenders).toEqual([]);
  });

  it("imports no fs-ext under packages/ or plugins/", () => {
    const offenders: string[] = [];
    for (const group of ["packages", "plugins"]) {
      for (const file of sourceFiles(path.join(ROOT, group))) {
        const text = fs.readFileSync(file, "utf8");
        if (/\bfrom\s+["']fs-ext["']|\bimport\s*\(\s*["']fs-ext["']\s*\)|\brequire\s*\(\s*["']fs-ext["']\s*\)/.test(text)) {
          offenders.push(`${path.relative(ROOT, file)} imports fs-ext`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("ships @amykit/cli with no runtime dependency that runs an install script", () => {
    const closure = runtimeClosure("packages/cli");
    expect(closure.size).toBeGreaterThan(0);
    const offenders = [...closure.entries()]
      .filter(([, entry]) => entry.hasInstallScript === true)
      .map(([at]) => at);
    expect(offenders).toEqual([]);
  });
});

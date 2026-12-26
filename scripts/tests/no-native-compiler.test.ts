import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const LOCK = path.join(ROOT, "package-lock.json");

interface PackageJson {
  name?: string;
  private?: boolean;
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
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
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

/** Resolves a dependency from a package path in package-lock.json by walking up node_modules scopes. */
function resolveDependency(from: string, dep: string): string | undefined {
  let dir = from;
  while (true) {
    const candidate = dir ? `${dir}/node_modules/${dep}` : `node_modules/${dep}`;
    const target = lock.packages[candidate];
    if (target) {
      return target.link && target.resolved ? target.resolved : candidate;
    }
    if (!dir) return undefined;
    const idx = dir.lastIndexOf("/node_modules/");
    dir = idx !== -1 ? dir.slice(0, idx) : "";
  }
}

function entryDependencies(entry: LockEntry): { required: string[]; optional: string[] } {
  const required = Object.keys(entry.dependencies ?? {});
  const optional = Object.keys(entry.optionalDependencies ?? {});
  for (const peer of Object.keys(entry.peerDependencies ?? {})) {
    if (entry.peerDependenciesMeta?.[peer]?.optional) optional.push(peer);
    else required.push(peer);
  }
  return { required, optional };
}

/** Walks the runtime dependency closure of a workspace package in package-lock.json, failing on unresolved required dependencies. */
function runtimeClosure(workspacePath: string): { visited: Map<string, LockEntry>; unresolved: string[] } {
  const visited = new Map<string, LockEntry>();
  const unresolved: string[] = [];
  const queue = [workspacePath];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    const entry = lock.packages[current];
    if (!entry) {
      unresolved.push(`${workspacePath}: missing lockfile entry for ${current}`);
      continue;
    }
    visited.set(current, entry);
    const { required, optional } = entryDependencies(entry);
    for (const dep of required) {
      const resolved = resolveDependency(current, dep);
      if (resolved) queue.push(resolved);
      else unresolved.push(`${workspacePath}: ${current} -> ${dep}`);
    }
    for (const dep of optional) {
      const resolved = resolveDependency(current, dep);
      if (resolved) queue.push(resolved);
    }
  }
  return { visited, unresolved };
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

  it("ships every published package with no runtime dependency that runs an install script", () => {
    const published = workspaceManifests()
      .map((manifest) => ({
        dir: path.relative(ROOT, path.dirname(manifest)),
        pkg: JSON.parse(fs.readFileSync(manifest, "utf8")) as PackageJson,
      }))
      .filter(({ pkg }) => !pkg.private);

    expect(published.length).toBeGreaterThan(0);

    const unresolvedAll: string[] = [];
    const offenders: string[] = [];
    for (const { dir } of published) {
      const { visited, unresolved } = runtimeClosure(dir);
      expect(visited.size).toBeGreaterThan(0);
      unresolvedAll.push(...unresolved);
      for (const [at, entry] of visited.entries()) {
        if (entry.hasInstallScript === true) {
          offenders.push(`${dir} -> ${at}`);
        }
      }
    }
    expect(unresolvedAll).toEqual([]);
    expect(offenders).toEqual([]);
  });
});

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import yaml from "yaml";
import { ScriptedRunner, whenArgsInclude } from "@amykit/test-fixtures";
import {
  compareVersions,
  firstPartyCopies,
  globalPrefix,
  Held,
  held,
  isRange,
  line,
  manifestOf,
  migrateSettingsFile,
  move,
  oneVersion,
  restore,
  Root,
  roots,
  survey,
  updateRangeOf,
  versionIn,
} from "../src/update.js";
import { readSkills, recordWrite, writeSkills } from "../src/skills-record.js";
import { DEFAULT_CONFIG, type AmyConfig } from "../src/config.js";
import { beginInstallationUpdate, clearVerifiedInstallation, incompleteInstallation, installationJournal, markIncompleteMutation, recordUnsafeInstallation, repairIncompleteInstallation, ROLLBACK_FAILED, unsafeInstallation, UPDATE_INCOMPLETE } from "../src/auto-update.js";

/**
 * A package on disk, laid out the way npm lays one out under a root.
 */
function packageAt(
  root: string,
  name: string,
  version: string,
  body: string,
  bin?: Record<string, string>,
): string {
  const directory = path.join(root, "node_modules", ...name.split("/"));
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, "package.json"),
    `${JSON.stringify({ name, version, type: "module", main: "./index.js", ...(bin ? { bin } : {}) })}\n`,
    "utf-8",
  );
  fs.writeFileSync(path.join(directory, "index.js"), body);
  return directory;
}

/** A private npm root holding one package, the way `ensurePluginsRoot` writes one. */
function rootWith(home: string, dependencies: Record<string, string>): string {
  const root = path.join(home, "plugins");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    `${JSON.stringify({ name: "amy-plugins", private: true, dependencies })}\n`,
    "utf-8",
  );
  return root;
}

describe("what a manifest range is", () => {
  it("moves a bare name, a semver range and latest, and pins everything else", () => {
    expect(isRange("@acme/workflow-oncall")).toBe(true);
    expect(isRange("workflow-oncall")).toBe(true);
    expect(isRange("^1.0.0")).toBe(true);
    expect(isRange("latest")).toBe(true);
    expect(isRange("~2.1.0")).toBe(true);
    expect(isRange("git")).toBe(true);
    expect(isRange("gitlab-tool")).toBe(true);
    expect(isRange(">=1.0.0 <2.0.0")).toBe(true);

    expect(isRange("file:../registry/workflow-oncall")).toBe(false);
    expect(isRange("https://example.test/workflow.tgz")).toBe(false);
    expect(isRange("git+https://github.com/acme/workflow.git")).toBe(false);
    expect(isRange("/absolute/path/to/pkg")).toBe(false);
    expect(isRange("./relative")).toBe(false);
    expect(isRange("~/home-relative")).toBe(false);
    expect(isRange("~")).toBe(false);
    expect(isRange("git+https://example.test/owner/repo.git")).toBe(false);
  });
});

describe("what npm view answered", () => {
  it("is the one version when npm said one", () => {
    expect(oneVersion('"2.0.0"\n')).toBe("2.0.0");
  });

  it("is the newest of the several a wide range matched", () => {
    expect(oneVersion('["1.0.0", "1.5.0", "2.0.0"]')).toBe("2.0.0");
  });

  it("is nothing when npm said nothing a version could be read from", () => {
    expect(oneVersion("")).toBeUndefined();
    expect(oneVersion("not json")).toBeUndefined();
    expect(oneVersion('{"error": "not found"}')).toBeUndefined();
  });
});

describe("the roots this machine keeps", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  /** The URL a CLI's `dist/update.js` resolves from, under one `node_modules`. */
  function cliUnder(modules: string): URL {
    fs.mkdirSync(path.join(modules, "@amykit", "cli", "dist"), { recursive: true });
    return pathToFileURL(path.join(modules, "@amykit", "cli", "dist", "update.js"));
  }

  it("are the plugins root alone when this is a checkout, and npm is never asked", async () => {
    // `packages/cli/src/update.ts` in a checkout: three up is the repository
    // root, whose parent is not a `node_modules`.
    const from = pathToFileURL(path.join(home, "packages", "cli", "src", "update.ts"));
    const runner = new ScriptedRunner();
    expect(await roots(home, runner, from)).toEqual({ plugins: path.join(home, "plugins") });
    expect(runner.calls).toHaveLength(0);
  });

  it("are both when the CLI resolved from an install root, and npm is never asked", async () => {
    const install = path.join(home, "lib", "amy");
    const from = cliUnder(path.join(install, "node_modules"));
    fs.writeFileSync(path.join(install, "package.json"), "{}", "utf-8");
    const runner = new ScriptedRunner();

    expect(await roots(home, runner, from)).toEqual({
      plugins: path.join(home, "plugins"),
      install: { kind: "local", dir: install, modules: path.join(install, "node_modules") },
    });
    expect(runner.calls).toHaveLength(0);
  });

  it("take npm's global prefix as the install root when the CLI lives in it", async () => {
    // `npm install -g` on Unix: `<prefix>/lib/node_modules`, no manifest beside it.
    const prefix = path.join(home, "global");
    const modules = path.join(prefix, "lib", "node_modules");
    const from = cliUnder(modules);
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("root", "--global"), result: { stdout: `${modules}\n` } },
    ]);

    expect(await roots(home, runner, from, "darwin")).toEqual({
      plugins: path.join(home, "plugins"),
      install: { kind: "global", dir: prefix, modules },
    });
    // The global-root question is asked once, and only because no manifest
    // sat beside the CLI.
    expect(runner.callsTo("npm")).toHaveLength(1);
  });

  it("take the prefix from npm's path when the global root is a symlink", async () => {
    // `<prefix>/lib/node_modules` linked to a shared directory elsewhere: the
    // CLI resolves under the target, but npm installs under the prefix.
    const prefix = path.join(home, "global");
    const shared = path.join(home, "shared", "node_modules");
    fs.mkdirSync(shared, { recursive: true });
    fs.mkdirSync(path.join(prefix, "lib"), { recursive: true });
    fs.symlinkSync(shared, path.join(prefix, "lib", "node_modules"));
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("root", "--global"), result: { stdout: `${path.join(prefix, "lib", "node_modules")}\n` } },
    ]);

    const found = await roots(home, runner, cliUnder(shared), "darwin");
    expect(found.install).toMatchObject({ kind: "global", dir: prefix });
  });

  it("are the plugins root alone when the CLI sits in a node_modules that is neither", async () => {
    const modules = path.join(home, "lib", "amy", "node_modules");
    const from = cliUnder(modules);
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("root", "--global"), result: { stdout: `${path.join(home, "elsewhere")}\n` } },
    ]);

    expect(await roots(home, runner, from)).toEqual({ plugins: path.join(home, "plugins") });
  });

  it("are the plugins root alone when npm cannot say where its global root is", async () => {
    const from = cliUnder(path.join(home, "lib", "amy", "node_modules"));
    expect(await roots(home, new ScriptedRunner(), from)).toEqual({ plugins: path.join(home, "plugins") });
  });

  it("know both platforms' global layouts", () => {
    expect(globalPrefix("/usr/local/lib/node_modules", "linux")).toBe("/usr/local");
    expect(globalPrefix("/opt/homebrew/lib/node_modules", "darwin")).toBe("/opt/homebrew");
    // Windows puts `node_modules` straight under the prefix.
    expect(globalPrefix("C:\\Users\\op\\AppData\\Roaming\\npm\\node_modules", "win32")).toBe(
      "C:\\Users\\op\\AppData\\Roaming\\npm",
    );
  });
});

describe("versions compared", () => {
  it("by their numbers, a prerelease before its release", () => {
    expect(compareVersions("0.7.0", "0.6.9")).toBeGreaterThan(0);
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
  });
});

describe("what the roots hold", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-held-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("names every package, its version, and what the range now points at", async () => {
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@acme/workflow-oncall@^1.0.0"), result: { stdout: '"2.0.0"\n' } },
    ]);
    const root = rootWith(home, {
      "@acme/workflow-oncall": "^1.0.0",
      "@acme/plugin-extra": "file:../somewhere",
    });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");
    packageAt(root, "@acme/plugin-extra", "0.3.0", "export {};");

    const found = await held(runner, home);

    const oncall = found.find((one) => one.name === "@acme/workflow-oncall");
    expect(oncall).toMatchObject({ have: "1.0.0", want: "2.0.0", root: "plugins", range: "^1.0.0" });

    // A pin is held without a target: nothing about a `file:` spec can move,
    // and saying "unknown" would read as a registry question that failed.
    const pinned = found.find((one) => one.name === "@acme/plugin-extra");
    expect(pinned).toMatchObject({ have: "0.3.0", want: undefined });
  });

  it("leaves the target unset when npm could not be asked", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    // No script answers `npm view`, so the runner reports failure.
    const found = await held(new ScriptedRunner(), home);
    expect(found[0]?.want).toBeUndefined();
  });

  it("reads the install root too, which is where the CLI itself is held", async () => {
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
    ]);
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export {};");

    const found = await held(runner, home, install);
    expect(found.find((one) => one.name === "@amykit/cli")).toMatchObject({
      have: "0.4.0",
      want: "0.5.0",
      root: "install",
    });
  });

  it("keeps a registry intent for the installed CLI while its dependency is a bootstrap tarball", async () => {
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
    ]);
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({
        dependencies: { "@amykit/cli": "file:/cache/amykit-cli-0.4.0.tgz" },
        amyUpdateRanges: { "@amykit/cli": "latest" },
      })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export {};");

    expect(updateRangeOf(install, "@amykit/cli", "file:/cache/cli.tgz")).toBe("latest");
    const found = await held(runner, home, install);
    expect(found).toContainEqual(expect.objectContaining({ name: "@amykit/cli", range: "latest", want: "0.5.0" }));
  });
});

describe("the release", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-release-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("moves every first-party package across the minor its caret holds", async () => {
    // What `amy init` leaves: npm saved `^0.5.0`, and on 0.x a caret never
    // reaches 0.6.0 — the range alone would answer 0.5.0 forever.
    const root = rootWith(home, { "@amykit/plugin-file-log": "^0.5.0", "@acme/workflow-young": "^0.1.0" });
    packageAt(root, "@amykit/plugin-file-log", "0.5.0", "export {};");
    packageAt(root, "@acme/workflow-young", "0.1.0", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
      { match: whenArgsInclude("view", "@amykit/plugin-file-log@^0.5.0"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("view", "@acme/workflow-young@^0.1.0"), result: { stdout: '"0.1.0"\n' } },
    ]);

    const { held: found, release } = await survey(runner, home);

    expect(release).toEqual({ version: "0.6.0", intent: "latest" });
    expect(found.find((one) => one.name === "@amykit/plugin-file-log")).toMatchObject({ have: "0.5.0", want: "0.6.0" });
    // A third-party 0.x range is the operator's call, and stays where it is.
    expect(found.find((one) => one.name === "@acme/workflow-young")).toMatchObject({ have: "0.1.0", want: "0.1.0" });
    // The release is asked once, not once per first-party package.
    expect(runner.callsTo("npm").filter((call) => call.args[1] === "@amykit/cli@latest")).toHaveLength(1);
  });

  it("never moves a first-party copy backwards", async () => {
    const root = rootWith(home, { "@amykit/plugin-file-log": "^0.7.0" });
    packageAt(root, "@amykit/plugin-file-log", "0.7.0", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
    ]);

    const { held: found } = await survey(runner, home);
    expect(found[0]).toMatchObject({ have: "0.7.0", want: "0.7.0" });
  });

  it("asks nothing of the registry about a release when no first-party package is held", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@acme/workflow-oncall@^1.0.0"), result: { stdout: '"1.1.0"\n' } },
    ]);

    const { release } = await survey(runner, home);
    expect(release).toBeUndefined();
    expect(runner.callsTo("npm").map((call) => call.args[1])).toEqual(["@acme/workflow-oncall@^1.0.0"]);
  });

  it("is what the operator's intent allows, naming the newer one it holds the machine below", async () => {
    const root = path.join(home, "plugins");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(
      path.join(root, "package.json"),
      `${JSON.stringify({ dependencies: { "@amykit/plugin-file-log": "^0.5.0" }, amyUpdateRanges: { "@amykit/cli": "0.5.x" } })}\n`,
    );
    packageAt(root, "@amykit/plugin-file-log", "0.5.0", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@0.5.x"), result: { stdout: '"0.5.3"\n' } },
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
    ]);

    const { held: found, release } = await survey(runner, home);
    expect(release).toEqual({ version: "0.5.3", intent: "0.5.x", newest: "0.6.0" });
    expect(found[0]).toMatchObject({ want: "0.5.3" });
  });

  it("holds the global CLI under the release, with no manifest to read", async () => {
    rootWith(home, {});
    const modules = path.join(home, "global", "lib", "node_modules");
    const cli = path.join(modules, "@amykit", "cli");
    fs.mkdirSync(cli, { recursive: true });
    fs.writeFileSync(path.join(cli, "package.json"), '{"name":"@amykit/cli","version":"0.5.0"}');
    const install: Root = { kind: "global", dir: path.join(home, "global"), modules };
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
    ]);

    const { held: found } = await survey(runner, home, install);
    expect(found).toEqual([{ name: "@amykit/cli", range: "latest", root: "install", have: "0.5.0", want: "0.6.0" }]);
  });
});

describe("one line of the report", () => {
  it("names the move a range would make", () => {
    const one: Held = {
      name: "@acme/workflow-oncall",
      range: "^1.0.0",
      root: "plugins",
      have: "1.0.0",
      want: "2.0.0",
    };
    expect(line(one)).toBe(
      "@acme/workflow-oncall  1.0.0 -> 2.0.0  (plugins, ^1.0.0)",
    );
  });

  it("says pinned rather than unknown, for a spec that cannot move", () => {
    const one: Held = {
      name: "@acme/plugin-extra",
      range: "file:../somewhere",
      root: "plugins",
      have: "0.3.0",
    };
    expect(line(one)).toBe(
      "@acme/plugin-extra  0.3.0  (plugins, pinned: file:../somewhere)",
    );
  });

  it("says unknown when the range could not be asked", () => {
    const one: Held = {
      name: "@acme/workflow-oncall",
      range: "^1.0.0",
      root: "plugins",
      have: "1.0.0",
      want: undefined,
    };
    expect(line(one)).toContain("-> unknown");
  });
});

describe("the move", () => {
  let home: string;
  let root: string;
  let runner: ScriptedRunner;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-move-"));
    root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    runner = new ScriptedRunner();
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("installs the exact version the range pointed at, not the range", async () => {
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    const outcome = await move(runner, root, "@acme/workflow-oncall", "^1.0.0", "1.1.0");

    expect(outcome.ok).toBe(true);
    expect(runner.argvFor("npm").slice(0, -1)).toEqual([
      "install",
      "--prefix",
      root,
      "--no-audit",
      "--no-fund",
      "--install-links",
      "--",
    ]);
    // The version, not the range: npm is free to answer a range with what
    // already satisfies it, which on a machine holding the old version is
    // the old version — a no-op that reads as success.
    expect(runner.argvFor("npm").at(-1)).toBe("@acme/workflow-oncall@1.1.0");
    expect(manifestOf(root)["@acme/workflow-oncall"]).toBe("^1.0.0");
  });

  it("restores the manifest entry a move away rewrote", async () => {
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    await move(runner, root, "@acme/workflow-oncall", "^1.0.0", "1.1.0");

    // npm rewrites the entry to the exact thing it installed; the move puts
    // the operator's range back, so the next `update --check` reads the
    // same intention this one did.
    expect(manifestOf(root)["@acme/workflow-oncall"]).toBe("^1.0.0");
  });

  it("reports a failed install rather than moving the manifest", async () => {
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");
    const failing = new ScriptedRunner([
      { match: whenArgsInclude("install"), result: { ok: false, exitCode: 1, stderr: "no such version" } },
    ]);

    const outcome = await move(failing, root, "@acme/workflow-oncall", "^1.0.0", "1.1.0");

    expect(outcome.ok).toBe(false);
    expect(outcome.output).toContain("no such version");
    expect(manifestOf(root)["@acme/workflow-oncall"]).toBe("^1.0.0");
  });

  it("fails the move when it cannot put the operator's range back", async () => {
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");
    const manifest = path.join(root, "package.json");
    fs.chmodSync(manifest, 0o444);

    const outcome = await move(runner, root, "@acme/workflow-oncall", "^1.0.0", "1.1.0");

    fs.chmodSync(manifest, 0o644);
    expect(outcome.ok).toBe(false);
    expect(outcome.output).toContain("could not restore its manifest range");
  });
});

describe("the move into a global prefix", () => {
  it("installs with --global under the prefix, and writes no manifest", async () => {
    const runner = new ScriptedRunner();
    const install: Root = { kind: "global", dir: "/opt/amy", modules: "/opt/amy/lib/node_modules" };

    const outcome = await move(runner, install, "@amykit/cli", undefined, "0.6.0");

    expect(outcome.ok).toBe(true);
    expect(runner.argvFor("npm")).toEqual([
      "install", "--global", "--prefix", "/opt/amy", "--no-audit", "--no-fund", "--", "@amykit/cli@0.6.0",
    ]);
  });
});

describe("the rollback", () => {
  let home: string;
  let root: string;
  let runner: ScriptedRunner;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-rollback-"));
    root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    runner = new ScriptedRunner();
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("installs the exact version that was on disk, and puts the range back", async () => {
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    const outcome = await restore(runner, root, "@acme/workflow-oncall", "1.0.0");

    expect(outcome.ok).toBe(true);
    expect(runner.argvFor("npm").at(-1)).toBe("@acme/workflow-oncall@1.0.0");
    expect(manifestOf(root)["@acme/workflow-oncall"]).toBe("^1.0.0");
  });

  it("restores into the plugins root as a copy, so a workflow added from a path is not turned back into a link", async () => {
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    await restore(runner, root, "@acme/workflow-oncall", "1.0.0");

    expect(runner.argvFor("npm")).toContain("--install-links");
  });
});

describe("the version on disk", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-version-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("is read off the copy in the root, and nothing when there is none", () => {
    const root = rootWith(home, {});
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");

    expect(versionIn(root, "@acme/workflow-oncall")).toBe("1.0.0");
    expect(versionIn(root, "@acme/plugin-nowhere")).toBeUndefined();
  });
});

describe("the skills record", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-skills-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("is empty on a machine amy skills never ran on", () => {
    expect(readSkills(home)).toEqual({ harnesses: [], directories: [] });
  });

  it("records each harness the skills were written into, once, in order", () => {
    recordWrite(home, { harness: "claude" });
    recordWrite(home, { harness: "hermes" });
    recordWrite(home, { harness: "claude" });

    expect(readSkills(home)).toEqual({ harnesses: ["claude", "hermes"], directories: [] });
  });

  it("records a directory `--dir` named beside the harnesses", () => {
    recordWrite(home, { directory: path.join(home, "somewhere") });

    expect(readSkills(home).directories).toEqual([path.join(home, "somewhere")]);
  });

  it("rewrites into amy's own root and every recorded harness and directory, and nowhere else", () => {
    const into = path.join(home, "harness", "skills");
    fs.mkdirSync(into, { recursive: true });
    recordWrite(home, { harness: "claude" });
    recordWrite(home, { directory: path.join(home, "mine") });
    fs.mkdirSync(path.join(home, "mine"), { recursive: true });

    const wrote = writeSkills(
      home,
      (target: string, skills: readonly [string, string][]) => {
        fs.mkdirSync(path.join(target, skills[0]![0]), { recursive: true });
        fs.writeFileSync(path.join(target, skills[0]![0], "SKILL.md"), skills[0]![1], "utf-8");
        return [path.join(target, skills[0]![0], "SKILL.md")];
      },
      () => [["amy", "# the new version\n"]],
      (name: string) => (name === "claude" ? into : undefined),
    );

    // amy's own copy travels with every update, whether or not a harness was chosen.
    expect(wrote).toHaveLength(3);
    expect(fs.readFileSync(path.join(home, "skills", "amy", "SKILL.md"), "utf-8")).toBe("# the new version\n");
    expect(fs.readFileSync(path.join(into, "amy", "SKILL.md"), "utf-8")).toBe("# the new version\n");
    expect(fs.readFileSync(path.join(home, "mine", "amy", "SKILL.md"), "utf-8")).toBe("# the new version\n");

    // A harness the record never named is not written to now, even when it
    // is installed on the machine.
    const never = path.join(home, "harness", "hermes-skills");
    expect(fs.existsSync(never)).toBe(false);
  });

  it("restores every recorded target if a later skills write fails", () => {
    const first = path.join(home, "first");
    const second = path.join(home, "second");
    fs.mkdirSync(first, { recursive: true });
    fs.mkdirSync(second, { recursive: true });
    recordWrite(home, { directory: first });
    recordWrite(home, { directory: second });
    fs.mkdirSync(path.join(first, "amy"), { recursive: true });
    fs.writeFileSync(path.join(first, "amy", "SKILL.md"), "# old\n", "utf-8");
    // amy's own root is a target of the same transaction, so its body is
    // put back with the rest rather than left describing a release that
    // never survived.
    fs.mkdirSync(path.join(home, "skills", "amy"), { recursive: true });
    fs.writeFileSync(path.join(home, "skills", "amy", "SKILL.md"), "# own old\n", "utf-8");

    expect(() => writeSkills(
      home,
      (target, skills) => {
        const file = path.join(target, skills[0]![0], "SKILL.md");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, skills[0]![1], "utf-8");
        if (target === second) throw new Error("disk full");
        return [file];
      },
      () => [["amy", "# new\n"]],
      () => undefined,
    )).toThrow("disk full");

    expect(fs.readFileSync(path.join(first, "amy", "SKILL.md"), "utf-8")).toBe("# old\n");
    expect(fs.readFileSync(path.join(home, "skills", "amy", "SKILL.md"), "utf-8")).toBe("# own old\n");
    expect(fs.existsSync(path.join(second, "amy"))).toBe(false);
  });

  it("puts a harness's link back as a link, not a copy, if a later skills write fails", () => {
    const harness = path.join(home, "claude-skills", "northwind-code-review");
    fs.mkdirSync(harness, { recursive: true });
    fs.writeFileSync(path.join(harness, "SKILL.md"), "# the harness's own\n", "utf-8");
    fs.mkdirSync(path.join(home, "skills"), { recursive: true });
    fs.symlinkSync(harness, path.join(home, "skills", "northwind-code-review"), "dir");
    const second = path.join(home, "second");
    fs.mkdirSync(second, { recursive: true });
    recordWrite(home, { directory: second });

    expect(() => writeSkills(
      home,
      (target, skills) => {
        if (target === second) throw new Error("disk full");
        // As install does: a link of the same name is replaced, never written through.
        const directory = path.join(target, skills[0]![0]);
        if (fs.lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(directory);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, "SKILL.md"), skills[0]![1], "utf-8");
        return [path.join(directory, "SKILL.md")];
      },
      () => [["northwind-code-review", "# amy ships one now\n"]],
      () => undefined,
    )).toThrow("disk full");

    const at = path.join(home, "skills", "northwind-code-review");
    expect(fs.lstatSync(at).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(at)).toBe(harness);
    expect(fs.readFileSync(path.join(harness, "SKILL.md"), "utf-8")).toBe("# the harness's own\n");
  });

  it("skips a recorded directory that is gone, rather than recreating it", () => {
    recordWrite(home, { directory: path.join(home, "deleted") });

    const wrote = writeSkills(
      home,
      (target: string, skills: readonly [string, string][]) => [path.join(target, skills[0]![0])],
      () => [["amy", "# body\n"]],
      () => undefined,
    );

    // amy's own root is written; the directory the record names is not recreated.
    expect(wrote).toEqual([path.join(home, "skills", "amy")]);
    expect(fs.existsSync(path.join(home, "deleted"))).toBe(false);
  });
});

describe("the running loop", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-live-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("refuses the update, naming the pid", async () => {
    const { writeDaemon } = await import("../src/daemon.js");
    writeDaemon(path.join(home, "daemon.pid"), {
      pid: process.pid,
      workflow: "oncall",
      startedAt: new Date().toISOString(),
    });

    // The refusal is the first thing that happens, before anything is read:
    // the runner is one whose every call would fail, and the move never
    // reaches it.
    const runner = new ScriptedRunner([
      { match: () => true, result: { ok: false, exitCode: 1, stderr: "must not be reached" } },
    ]);
    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, true, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(1);
    expect(runner.calls).toHaveLength(0);
  });

  it("refuses an update while a renamed phase daemon remains live on disk", async () => {
    const { writeDaemon } = await import("../src/daemon.js");
    writeDaemon(path.join(home, "profiles", "renamed-away", "daemon.pid"), {
      pid: process.pid,
      workflow: "renamed-away",
      startedAt: new Date().toISOString(),
    });
    const runner = new ScriptedRunner([
      { match: () => true, result: { ok: false, exitCode: 1, stderr: "must not be reached" } },
    ]);
    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, true, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(1);
    expect(runner.calls).toHaveLength(0);
  });

  it("leaves legacy phase profiles intact when a live phase daemon refuses the update", async () => {
    const project = path.join(home, "invoices");
    for (const phase of ["brief", "workflow", "test"]) fs.mkdirSync(path.join(project, phase), { recursive: true });
    const original = `workflows:\n  grooming:\n    workflow: ${path.join(project, "brief")}\n  execution:\n    workflow: ${path.join(project, "workflow")}\n  proving:\n    workflow: ${path.join(project, "test")}\n`;
    fs.writeFileSync(path.join(home, "config.yaml"), original, "utf-8");
    const { writeDaemon } = await import("../src/daemon.js");
    writeDaemon(path.join(home, "profiles", "grooming", "daemon.pid"), {
      pid: process.pid,
      workflow: "grooming",
      startedAt: new Date().toISOString(),
    });

    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, new ScriptedRunner(), undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(1);
    expect(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")).toBe(original);
    expect(fs.existsSync(path.join(home, "config.yaml.moved"))).toBe(false);
  });

  it("moves nothing while `--check` only names what would move", async () => {
    rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("install"), result: { ok: false, exitCode: 1, stderr: "must not install" } },
    ]);

    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, true, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(0);
    // `npm view` was asked; `npm install` never ran.
    expect(runner.callsTo("npm").every((call) => call.args[0] === "view")).toBe(true);
  });

  it("refuses an unresolved registry range rather than calling it a no-op", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {}; ");

    const { updateCommand } = await import("../src/index.js");
    const runner = new ScriptedRunner();
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(1);
    expect(runner.argvFor("npm").slice(0, 2)).toEqual(["view", "@acme/workflow-oncall@^1.0.0"]);
  });

  it("fails a hung module probe within its bounded deadline", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "await new Promise(() => {}); export const plugin = {}; ");

    const { moduleProbe } = await import("../src/index.js");
    const outcome = await moduleProbe(root, "@acme/workflow-oncall", true, 25);

    expect(outcome).toMatchObject({ ok: false });
    // Node exits with status 13 for an unsettled top-level await on some
    // platforms before our timer fires; either result is a bounded refusal.
    if (!outcome.ok) expect(outcome.problems.join(" ")).toMatch(/timed out|status 13/);
  });

  it("rolls back a version the profiles will not boot on", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = { name: '@acme/workflow-oncall', version: '1.0.0', register() {} };");

    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
    ]);

    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({
        ok: false as const,
        problems: ["oncall: action `triage`: needs the `agent` port, which nothing mounted"],
      }),
      skillsInto: () => [],
    });

    expect(code).toBe(1);
    // The move installed the range; the rollback installed the version that
    // was on disk — `1.0.0` — and both carried the package name.
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install");
    expect(installs.map((call) => call.args.at(-1))).toEqual([
      "@acme/workflow-oncall@2.0.0",
      "@acme/workflow-oncall@1.0.0",
    ]);
    // The manifest keeps the range the operator wrote, not the version npm
    // was asked for on the way back.
    expect(manifestOf(root)["@acme/workflow-oncall"]).toBe("^1.0.0");
  });

  it("refuses a name neither root holds", async () => {
    rootWith(home, {});
    const { updateCommand } = await import("../src/index.js");

    const code = await updateCommand(
      home,
      new ScriptedRunner(),
      "@acme/workflow-nowhere",
      false,
      { mountProfiles: async () => ({ ok: true as const }), skillsInto: () => [] },
    );

    expect(code).toBe(1);
  });

  it("rewrites the skills through the new CLI when the CLI itself moved", async () => {
    // The CLI lives in the install root on a real machine, so this drives
    // the same shape: the plugins root holds nothing but its own manifest
    // and the install root holds the CLI at a range npm can move.
    const plugins = rootWith(home, {});
    void plugins;
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export const plugin = {};", { amy: "./index.js" });
    // The scripted npm's move changes no files; what the probe runs is the
    // copy on disk — a module that exits 0, so the move stands.
    fs.writeFileSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), "export const plugin = {};");

    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "up to date\n" } },
    ]);

    const { updateCommand } = await import("../src/index.js");
    let asked = 0;
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => {
        asked += 1;
        return ["claude: 6 skill(s) rewritten"];
      },
      installRoot: install,
    });

    expect(code).toBe(0);
    expect(asked).toBe(1);
  });

  it("fails the update and rolls the CLI back when the skills rewrite says nothing", async () => {
    const plugins = rootWith(home, {});
    void plugins;
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export const plugin = {};", { amy: "./index.js" });
    // The scripted npm's move changes no files; what the probe runs is the
    // copy on disk — a module that exits 0, so the move stands.
    fs.writeFileSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), "export const plugin = {};");

    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("install", "@amykit/cli@0.5.0"), result: { stdout: "up to date\n" } },
      { match: whenArgsInclude("install", "@amykit/cli@0.4.0"), result: { stdout: "up to date\n" } },
    ]);

    const { updateCommand } = await import("../src/index.js");
    let asked = 0;
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => {
        asked += 1;
        return [];
      },
      installRoot: install,
    });

    // The rewrite is a postcondition of the move: it is refused, the CLI
    // move goes back, and the update is not called done.
    expect(code).toBe(1);
    expect(asked).toBe(1);
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install");
    expect(installs.map((call) => call.args.at(-1))).toEqual(["@amykit/cli@0.5.0", "@amykit/cli@0.4.0"]);
  });

  it("writes the skills before the boot check, so a deleted own root a chat skill needs is repaired", async () => {
    rootWith(home, {});
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export const plugin = {};", { amy: "./index.js" });
    fs.writeFileSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), "export const plugin = {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "up to date\n" } },
    ]);
    const { updateCommand } = await import("../src/index.js");
    // The chat's ladder names a skill only ~/.amy/skills holds: the config
    // mounts only once the skills are back.
    let written = false;

    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => (written ? { ok: true as const } : { ok: false as const, problems: ["chat: amy-groom is not installed"] }),
      skillsInto: () => {
        written = true;
        return ["amy: 7 skill(s) rewritten"];
      },
      installRoot: install,
    });

    expect(code).toBe(0);
  });

  it("rewrites the skills through the rolled-back CLI when the moved one does not boot", async () => {
    rootWith(home, {});
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export const plugin = {};", { amy: "./index.js" });
    fs.writeFileSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), "export const plugin = {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "up to date\n" } },
    ]);
    const { updateCommand } = await import("../src/index.js");
    const order: string[] = [];

    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => (order.push("mount"), { ok: false as const, problems: ["oncall: broken"] }),
      skillsInto: () => (order.push(`skills after ${runner.callsTo("npm").filter((call) => call.args[0] === "install").length} install(s)`), ["amy: 7 skill(s) rewritten"]),
      installRoot: install,
    });

    // The moved CLI's skills are written, the boot check refuses, the move
    // goes back, and the CLI that is installed again writes its own.
    expect(code).toBe(1);
    expect(order).toEqual(["skills after 1 install(s)", "mount", "skills after 2 install(s)"]);
  });

  it("takes away a skill only the rejected release shipped when the moved CLI does not boot", async () => {
    rootWith(home, {});
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export const plugin = {};", { amy: "./index.js" });
    fs.writeFileSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), "export const plugin = {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "up to date\n" } },
    ]);
    const mine = path.join(home, "mine");
    fs.mkdirSync(mine, { recursive: true });
    recordWrite(home, { directory: mine });
    const write = (into: string, name: string, body: string) => {
      fs.mkdirSync(path.join(into, name), { recursive: true });
      fs.writeFileSync(path.join(into, name, "SKILL.md"), body, "utf-8");
    };
    for (const into of [path.join(home, "skills"), mine]) write(into, "amy", "# 0.4\n");
    let calls = 0;
    const { updateCommand } = await import("../src/index.js");

    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: false as const, problems: ["oncall: broken"] }),
      // The moved CLI ships one skill more; the one installed again does not know it.
      skillsInto: () => {
        calls += 1;
        for (const into of [path.join(home, "skills"), mine]) {
          write(into, "amy", calls === 1 ? "# 0.5\n" : "# 0.4\n");
          if (calls === 1) write(into, "amy-new", "# only in 0.5\n");
        }
        return ["rewritten"];
      },
      installRoot: install,
    });

    expect(code).toBe(1);
    for (const into of [path.join(home, "skills"), mine]) {
      expect(fs.existsSync(path.join(into, "amy-new"))).toBe(false);
      expect(fs.readFileSync(path.join(into, "amy", "SKILL.md"), "utf-8")).toBe("# 0.4\n");
    }
  });

  it("probes the moved CLI by running its own bin, and rolls a broken one back", async () => {
    const plugins = rootWith(home, {});
    void plugins;
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "latest" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.4.0", "export const plugin = {};", { amy: "./index.js" });
    // The scripted npm's move changes no files; what the probe runs is the
    // copy on disk — a module that exits failing, a CLI that cannot run.
    fs.writeFileSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), "process.exit(3);");
    fs.chmodSync(path.join(install, "node_modules", "@amykit", "cli", "index.js"), 0o755);

    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "up to date\n" } },
    ]);

    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => ["claude: 6 skill(s) rewritten"],
      installRoot: install,
    });

    expect(code).toBe(1);
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install");
    expect(installs.map((call) => call.args.at(-1))).toEqual(["@amykit/cli@0.5.0", "@amykit/cli@0.4.0"]);
  });

  it("rolls back the earlier moves when a later package refuses to move", async () => {
    const root = rootWith(home, {
      "@acme/workflow-oncall": "^1.0.0",
      "@acme/workflow-later": "^1.0.0",
    });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    packageAt(root, "@acme/workflow-later", "1.0.0", "export const plugin = {};");

    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@acme/workflow-oncall"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("view", "@acme/workflow-later"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"), result: { stdout: "ok\n" } },
      { match: whenArgsInclude("install", "@acme/workflow-later@2.0.0"), result: { ok: false, exitCode: 1, stderr: "EACCES" } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@1.0.0"), result: { stdout: "back\n" } },
    ]);

    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(1);
    // The move that landed is undone before the command reports its failure.
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install");
    expect(installs.map((call) => call.args.at(-1))).toEqual([
      "@acme/workflow-oncall@2.0.0",
      "@acme/workflow-later@2.0.0",
      "@acme/workflow-oncall@1.0.0",
    ]);
  });

  it("counts an installed-but-unrestorable move as rollback work", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");

    // The scripted npm answers the move and then destroys the manifest, the
    // way a real install that cannot be read back leaves the root: the
    // restore cannot put the range anywhere, so the move is installed but
    // unrestorable — and the update must roll the package back.
    let destroyed = false;
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
      {
        match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"),
        result: {
          ok: true,
          exitCode: 0,
          stdout: "ok\n",
        },
      },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@1.0.0"), result: { stdout: "back\n" } },
    ]);
    const originalRun = runner.run.bind(runner);
    runner.run = async (command, args, options) => {
      const result = await originalRun(command, args, options);
      if (!destroyed && args[0] === "install" && args.at(-1) === "@acme/workflow-oncall@2.0.0") {
        destroyed = true;
        // After npm's install, the restore's read-and-write finds a
        // manifest it cannot put the range back into.
        fs.rmSync(path.join(root, "package.json"));
        fs.writeFileSync(path.join(root, "package.json"), "{ broken");
      }
      return result;
    };

    const { updateCommand } = await import("../src/index.js");
    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => [],
    });

    expect(code).toBe(ROLLBACK_FAILED);
    expect(unsafeInstallation(home)).toMatchObject({
      reason: "a rollback failed",
      restore: ["npm install @acme/workflow-oncall@1.0.0"],
    });
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install");
    expect(installs.map((call) => call.args.at(-1))).toEqual([
      "@acme/workflow-oncall@2.0.0",
      "@acme/workflow-oncall@1.0.0",
    ]);
  });

  /** A machine on 0.5.0: its CLI in a global prefix, one first-party plugin at the caret npm saved. */
  function globalMachine(): Root {
    const root = rootWith(home, { "@amykit/plugin-file-log": "^0.5.0" });
    packageAt(root, "@amykit/plugin-file-log", "0.5.0", "export const plugin = {};");
    const modules = path.join(home, "global", "lib", "node_modules");
    packageAt(path.dirname(modules), "@amykit/cli", "0.5.0", "process.exit(0);", { amy: "./index.js" });
    return { kind: "global", dir: path.join(home, "global"), modules };
  }

  function said(spy: { mock: { calls: unknown[][] } }): string {
    return spy.mock.calls.map((call) => call.join(" ")).join("\n");
  }

  it("names the release `--check` would move to, in one line", async () => {
    const install = globalMachine();
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, true, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => [],
        installRoot: install,
      });
      expect(code).toBe(0);
      expect(said(log)).toContain("release 0.5.0 -> 0.6.0  (every @amykit/* package, @amykit/cli latest)");
      expect(said(log)).toContain("the CLI's is npm's global prefix");
    } finally {
      log.mockRestore();
    }
  });

  it("names the operator's intent that holds the CLI below the release, not `nothing to move`", async () => {
    const install = globalMachine();
    const manifest = path.join(home, "plugins", "package.json");
    fs.writeFileSync(manifest, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest, "utf-8")), amyUpdateRanges: { "@amykit/cli": "0.5.x" } })}\n`);
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@0.5.x"), result: { stdout: '"0.5.0"\n' } },
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, true, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => [],
        installRoot: install,
      });
      expect(code).toBe(0);
      expect(said(log)).toContain("held below the release by its registry intent 0.5.x: 0.6.0 is published");
      expect(said(log)).not.toContain("nothing to move");
    } finally {
      log.mockRestore();
    }
  });

  it("moves the global CLI and the plugins to the release, and names it in the manifest", async () => {
    const install = globalMachine();
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "ok\n" } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, false, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => ["claude: 6 skill(s) rewritten"],
        installRoot: install,
      });
      expect(code).toBe(0);
    } finally {
      log.mockRestore();
    }
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install").map((call) => call.args);
    expect(installs).toEqual([
      ["install", "--prefix", path.join(home, "plugins"), "--no-audit", "--no-fund", "--install-links", "--", "@amykit/plugin-file-log@0.6.0"],
      ["install", "--global", "--prefix", install.dir, "--no-audit", "--no-fund", "--", "@amykit/cli@0.6.0"],
    ]);
    // The root names the release it is on, not a caret that never reaches the next.
    expect(manifestOf(path.join(home, "plugins"))["@amykit/plugin-file-log"]).toBe("^0.6.0");
  });

  it("rolls the whole release back, the global CLI included, when a plugin refuses", async () => {
    const install = globalMachine();
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "ok\n" } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, false, {
        mountProfiles: async () => ({ ok: false as const, problems: ["oncall: @amykit/plugin-file-log: refused"] }),
        skillsInto: () => [],
        installRoot: install,
      });
      expect(code).toBe(1);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install").map((call) => call.args.at(-1));
    expect(installs).toEqual([
      "@amykit/plugin-file-log@0.6.0",
      "@amykit/cli@0.6.0",
      "@amykit/plugin-file-log@0.5.0",
      "@amykit/cli@0.5.0",
    ]);
    // One version on disk: the old one, and the manifest says so.
    expect(manifestOf(path.join(home, "plugins"))["@amykit/plugin-file-log"]).toBe("^0.5.0");
  });

  it("moves the whole release when the name given is one first-party package", async () => {
    const install = globalMachine();
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "ok\n" } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, "@amykit/cli", false, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => ["claude: 6 skill(s) rewritten"],
        installRoot: install,
      });
      expect(code).toBe(0);
    } finally {
      log.mockRestore();
    }
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install").map((call) => call.args.at(-1));
    expect(installs).toEqual(["@amykit/plugin-file-log@0.6.0", "@amykit/cli@0.6.0"]);
  });

  it("rolls the release back when a move leaves a first-party copy past it", async () => {
    const install = globalMachine();
    // What a caret does inside the release's minor: a workflow from elsewhere
    // carries its own core, and npm answered its `^0.6.0` with 0.6.1.
    const root = path.join(home, "plugins");
    packageAt(path.join(root, "node_modules", "@acme", "workflow-oncall"), "@amykit/core", "0.6.1", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "ok\n" } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, false, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => ["claude: 6 skill(s) rewritten"],
        installRoot: install,
      });
      expect(code).toBe(1);
      expect(said(error)).toContain("@amykit/core@0.6.1");
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
    const installs = runner.callsTo("npm").filter((call) => call.args[0] === "install").map((call) => call.args.at(-1));
    expect(installs).toEqual([
      "@amykit/plugin-file-log@0.6.0",
      "@amykit/cli@0.6.0",
      "@amykit/plugin-file-log@0.5.0",
      "@amykit/cli@0.5.0",
    ]);
  });

  it("names a first-party copy a third-party package holds below the release, and still moves", async () => {
    const install = globalMachine();
    const root = path.join(home, "plugins");
    const workflow = packageAt(root, "@acme/workflow-oncall", "1.0.0", "export {};");
    packageAt(workflow, "@amykit/core", "0.5.0", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.6.0"\n' } },
      { match: whenArgsInclude("install"), result: { stdout: "ok\n" } },
    ]);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, false, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => ["claude: 6 skill(s) rewritten"],
        installRoot: install,
      });
      expect(code).toBe(0);
      expect(said(log)).toContain("@amykit/core@0.5.0  inside @acme/workflow-oncall");
    } finally {
      log.mockRestore();
    }
  });
});

describe("versions compared by prerelease", () => {
  it("orders successive prereleases, so a prerelease tag moves", () => {
    expect(compareVersions("0.7.0-rc.2", "0.7.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("0.7.0-rc.10", "0.7.0-rc.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-alpha", "1.0.0-alpha.1")).toBeLessThan(0);
    expect(compareVersions("1.0.0-alpha.1", "1.0.0-alpha.beta")).toBeLessThan(0);
    expect(compareVersions("1.0.0-beta", "1.0.0-alpha.beta")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.1+build.2", "1.0.0-rc.1+build.1")).toBe(0);
  });
});

describe("the first-party copies on disk", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-copies-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("include one nested under a third-party package", () => {
    packageAt(home, "@amykit/core", "0.6.0", "export {};");
    const workflow = packageAt(home, "@acme/workflow-oncall", "1.0.0", "export {};");
    packageAt(workflow, "@amykit/core", "0.5.0", "export {};");
    packageAt(home, "left-pad", "1.0.0", "export {};");

    const copies = firstPartyCopies(path.join(home, "node_modules")).map((copy) => `${copy.name}@${copy.version}`);
    expect(copies.sort()).toEqual(["@amykit/core@0.5.0", "@amykit/core@0.6.0"]);
  });
});

describe("the CLI's registry intent in a local install root", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-intent-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("is latest when the dependency is a caret npm or a previous update saved", async () => {
    const install = path.join(home, "lib", "amy");
    fs.mkdirSync(install, { recursive: true });
    fs.writeFileSync(
      path.join(install, "package.json"),
      `${JSON.stringify({ name: "amy-install", private: true, dependencies: { "@amykit/cli": "^0.7.0" } })}\n`,
      "utf-8",
    );
    packageAt(install, "@amykit/cli", "0.7.0", "export {};");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view", "@amykit/cli@latest"), result: { stdout: '"0.8.0"\n' } },
    ]);

    const { held: found, release } = await survey(runner, home, { kind: "local", dir: install, modules: path.join(install, "node_modules") });

    expect(release).toEqual({ version: "0.8.0", intent: "latest" });
    expect(found.find((one) => one.name === "@amykit/cli")).toMatchObject({ have: "0.7.0", want: "0.8.0" });
  });
});

describe("one project's phase profiles, as the update folds them", () => {
  let home: string;
  let project: string;

  const configFor = (base: string): string => `workflows:
  grooming:
    workflow: ${path.join(base, "brief")}
    agent:
      ladder: [claude:opus]
  execution:
    workflow: ${path.join(base, "workflow")}
    agent:
      ladder: [claude:haiku]
  proving:
    workflow: ${path.join(base, "test")}
`;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-phases-"));
    project = path.join(home, "invoices");
    fs.mkdirSync(path.join(project, "brief"), { recursive: true });
    fs.mkdirSync(path.join(project, "workflow"), { recursive: true });
    fs.mkdirSync(path.join(project, "test"), { recursive: true });
    fs.writeFileSync(path.join(home, "config.yaml"), configFor(project), "utf-8");
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("turns three phase profiles into the one project profile, says what it folded, and moves nothing the second time", () => {
    const said = migrateSettingsFile(home);

    expect(said.ok).toBe(true);
    expect(said.said.some((line) => line.includes("grooming") && line.includes("folded into `execution`"))).toBe(true);
    expect(said.said.some((line) => line.includes("proving") && line.includes("folded into `execution`"))).toBe(true);
    // The kept entry is the work phase's, naming the folder the walk runs,
    // and the other two are gone with their settings carried or said.
    const rewritten = fs.readFileSync(path.join(home, "config.yaml"), "utf-8");
    expect(rewritten).toContain(path.join(project, "workflow"));
    expect(rewritten).not.toContain(path.join(project, "brief"));
    expect(rewritten).not.toContain(path.join(project, "test"));
    expect((yaml.parse(rewritten) as { workflows: Record<string, unknown> }).workflows).toStrictEqual({
      execution: {
        workflow: path.join(project, "workflow"),
        agent: { ladder: ["claude:haiku"] },
      },
    });
    // The file as it was is kept, for the person and the rollback.
    expect(fs.existsSync(path.join(home, "config.yaml.moved"))).toBe(true);

    // The second run moves nothing: one profile per project is the shape.
    expect(migrateSettingsFile(home).said).toEqual([]);
  });

  it("keeps the survivor's relative work-phase spelling when its plugin names the same phase", () => {
    const relative = "./invoices/workflow";
    fs.writeFileSync(path.join(home, "config.yaml"), `workflows:
  grooming:
    workflow: ${path.join(project, "brief")}
  execution:
    workflow: ${relative}
    plugins: [${relative}]
  proving:
    workflow: ${path.join(project, "test")}
`, "utf-8");

    expect(migrateSettingsFile(home).ok).toBe(true);
    const rewritten = yaml.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")) as { workflows: Record<string, { workflow: string; plugins?: string[] }> };
    expect(rewritten.workflows.execution?.workflow).toBe(relative);
    expect(rewritten.workflows.execution?.plugins).toContain(relative);
  });

  it("points the config's own selector at the profile that survived the fold", () => {
    const base = path.join(home, "invoices");
    fs.writeFileSync(path.join(home, "config.yaml"), `defaultWorkflow: grooming\n${configFor(base)}`, "utf-8");
    const said = migrateSettingsFile(home);

    expect(said.ok).toBe(true);
    const rewritten = yaml.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")) as { defaultWorkflow?: string; workflows: Record<string, unknown> };
    expect(rewritten.defaultWorkflow).toBe("execution");
    expect(Object.keys(rewritten.workflows)).toEqual(["execution"]);
    expect(said.said.some((move) => move.includes("default workflow `grooming` folded into `execution`"))).toBe(true);
  });

  it("mounts what a folded phase carried even when the survivor said nothing about plugins", () => {
    const base = path.join(home, "invoices");
    fs.writeFileSync(path.join(home, "config.yaml"), `workflows:
  grooming:
    workflow: ${path.join(base, "brief")}
  execution:
    workflow: ${path.join(base, "workflow")}
  proving:
    workflow: ${path.join(base, "test")}
    plugins: ["@amykit/plugin-file-tasks"]
`, "utf-8");
    const said = migrateSettingsFile(home);

    expect(said.ok).toBe(true);
    const rewritten = yaml.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")) as { workflows: Record<string, { plugins?: string[] }> };
    const plugins = rewritten.workflows.execution?.plugins ?? [];
    expect(plugins).toContain("@amykit/plugin-file-tasks");
    // The survivor's own recommendation list is written down first, so the
    // carried plugin rides beside what the boot would have picked anyway.
    expect(plugins).toContain("@amykit/plugin-file-queue");
    expect(new Set(plugins).size).toBe(plugins.length);
  });

  it("leaves a flag the survivor wrote by hand standing, said instead of thrown over", () => {
    const base = path.join(home, "invoices");
    fs.writeFileSync(path.join(home, "config.yaml"), `workflows:
  grooming:
    workflow: ${path.join(base, "brief")}
    notes: true
  execution:
    workflow: ${path.join(base, "workflow")}
    notes: false
  proving:
    workflow: ${path.join(base, "test")}
`, "utf-8");
    const said = migrateSettingsFile(home);

    expect(said.ok).toBe(true);
    const rewritten = yaml.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")) as { workflows: Record<string, { notes?: boolean }> };
    expect(rewritten.workflows.execution?.notes).toBe(false);
    expect(said.said.some((move) => move.includes("keeps `notes` off by hand"))).toBe(true);
  });

  it("reads an explicit zero, an empty string and a false as settings the survivor wrote, not gaps to fill", () => {
    const base = path.join(home, "invoices");
    fs.writeFileSync(path.join(home, "config.yaml"), `workflows:
  grooming:
    workflow: ${path.join(base, "brief")}
    settings:
      retries: 2
  execution:
    workflow: ${path.join(base, "workflow")}
    settings:
      retries: 0
      name: ""
`, "utf-8");
    const said = migrateSettingsFile(home);

    expect(said.ok).toBe(true);
    const rewritten = yaml.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")) as { workflows: Record<string, { settings?: Record<string, unknown> }> };
    expect(rewritten.workflows.execution?.settings).toEqual({ retries: 0, name: "" });
    expect(said.said.some((move) => move.includes("grooming: folded into `execution`"))).toBe(true);
  });

  it("carries an unset nested policy leaf without replacing the survivor's explicit leaf", () => {
    const base = path.join(home, "invoices");
    fs.writeFileSync(path.join(home, "config.yaml"), `workflows:
  grooming:
    workflow: ${path.join(base, "brief")}
    settings:
      policy:
        pollBackoffMs: 200
  execution:
    workflow: ${path.join(base, "workflow")}
    settings:
      policy:
        maxAttempts: 0
  proving:
    workflow: ${path.join(base, "test")}
`, "utf-8");

    expect(migrateSettingsFile(home).ok).toBe(true);
    const rewritten = yaml.parse(fs.readFileSync(path.join(home, "config.yaml"), "utf-8")) as { workflows: Record<string, { settings?: { policy?: Record<string, unknown> } }> };
    expect(rewritten.workflows.execution?.settings?.policy).toEqual({ maxAttempts: 0, pollBackoffMs: 200 });
  });
});


describe("the workspace's keys, as the update folds them", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-workspace-"));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const config = () => path.join(home, "config.yaml");

  const write = (text: string) => fs.writeFileSync(config(), text, "utf-8");

  /** A machine an older release made: the workspace's seven keys at the top. */
  const machine = [
    "repos:",
    "  - acme/widgets",
    "workspaceRoot: ~/work",
    "checkouts:",
    "  acme/widgets: ~/work/widgets",
    "defaultBranch: dev",
    "baseBranch:",
    "  acme/front: trunk",
    "gate:",
    "  acme/widgets: [npm test]",
    "worktrees:",
    "  root: ~/trees",
    "  retentionDays: 9",
    "",
    "plugins:",
    '  "@amykit/plugin-command-gate":',
    "    commands:",
    "      default: [echo gated]",
    "",
    "workflows:",
    "  tickets:",
    '    workflow: "@amykit/workflow-ticket-to-qa"',
    "    settings:",
    "      qaStatusName: In QA",
    "",
  ].join("\n");

  it("moves the seven keys under the plugin whose slice reads each, one said, and keeps the original", async () => {
    write(machine);
    const original = fs.readFileSync(config(), "utf-8");
    const said = migrateSettingsFile(home);

    expect(said.ok).toBe(true);
    const moved = yaml.parse(fs.readFileSync(config(), "utf-8")) as { plugins: Record<string, Record<string, unknown>> };
    // The workspace's vocabulary, whole: repositories, the checkout root and
    // map, the two branch settings, and the worktrees split into the answers
    // the slice spells.
    expect(moved.plugins!["@amykit/plugin-file-worktree"]).toEqual({
      repos: ["acme/widgets"],
      workspaceRoot: "~/work",
      checkouts: { "acme/widgets": "~/work/widgets" },
      defaultBranch: "dev",
      baseBranch: { "acme/front": "trunk" },
      root: "~/trees",
      retentionDays: 9,
    });
    // The gate moved under the command-gate's slice, and the slice an older
    // install wrote as `commands:` is carried onto `gate:`, left whole.
    expect(moved.plugins!["@amykit/plugin-command-gate"]).toEqual({
      gate: { "acme/widgets": ["npm test"], default: ["echo gated"] },
    });
    expect(said.said.some((line) => line.includes("repos") && line.includes("file-worktree"))).toBe(true);
    expect(said.said.some((line) => line.includes("gate") && line.includes("command-gate"))).toBe(true);
    // The file as it was is kept, for the person reading and the rollback.
    expect(fs.existsSync(`${config()}.moved`)).toBe(true);
    expect(fs.readFileSync(`${config()}.moved`, "utf-8")).toBe(original);
    // Nothing is left at the top level for a second update to move.
    const top = yaml.parse(fs.readFileSync(config(), "utf-8")) as Record<string, unknown>;
    for (const key of ["repos", "workspaceRoot", "checkouts", "defaultBranch", "baseBranch", "gate", "worktrees"]) {
      expect(top, key).not.toHaveProperty(key);
    }
  });

  it("moves nothing the second time", async () => {
    write(machine);
    migrateSettingsFile(home);
    const after = fs.readFileSync(config(), "utf-8");

    expect(migrateSettingsFile(home).said).toEqual([]);
    expect(fs.readFileSync(config(), "utf-8")).toBe(after);
  });

  it("names the ports a reply is said on, for a machine that predates the setting", () => {
    write(machine);
    const said = migrateSettingsFile(home);

    const moved = yaml.parse(fs.readFileSync(config(), "utf-8")) as {
      workflows: Record<string, { settings: Record<string, unknown> }>;
    };
    // Both places a reply went before the setting existed: the work's thread
    // where a chat was mounted, the ticket where one was not.
    expect(moved.workflows.tickets!.settings.repliesOn).toEqual(["conversation", "tracker"]);
    expect(said.said.some((line) => line.includes("repliesOn"))).toBe(true);
    expect(migrateSettingsFile(home).said).toEqual([]);
  });

  /** A command-gate slice an older install wrote, with no top-level gate to move into it. */
  const gateSliceOnly = (checkouts: string[]) => [
    "plugins:",
    '  "@amykit/plugin-file-worktree":',
    "    repos: [acme/widgets]",
    "    checkouts:",
    "      acme/widgets: ~/mine/widgets",
    '  "@amykit/plugin-command-gate":',
    ...checkouts,
    "    commands:",
    "      default: [npm test]",
    "",
    "workflows:",
    "  tickets:",
    '    workflow: "@amykit/workflow-ticket-to-qa"',
    "    settings:",
    "      qaStatusName: In QA",
    "",
  ].join("\n");

  it("renames a command-gate slice's commands to gate when no top-level gate moves into it, and keeps the original", () => {
    write(gateSliceOnly([]));
    const original = fs.readFileSync(config(), "utf-8");
    const said = migrateSettingsFile(home);

    const moved = yaml.parse(fs.readFileSync(config(), "utf-8")) as { plugins: Record<string, Record<string, unknown>> };
    expect(moved.plugins["@amykit/plugin-command-gate"]).toEqual({ gate: { default: ["npm test"] } });
    expect(said.said.some((line) => line.includes("commands") && line.includes("gate"))).toBe(true);
    expect(fs.readFileSync(`${config()}.moved`, "utf-8")).toBe(original);
    expect(migrateSettingsFile(home).said).toEqual([]);
  });

  it("moves a command-gate slice's checkouts into the file-worktree slice, whose own entries win", () => {
    write(gateSliceOnly(["    checkouts:", "      acme/widgets: ~/old/widgets", "      acme/front: ~/old/front"]));
    const said = migrateSettingsFile(home);

    const moved = yaml.parse(fs.readFileSync(config(), "utf-8")) as { plugins: Record<string, Record<string, unknown>> };
    expect(moved.plugins["@amykit/plugin-command-gate"]).not.toHaveProperty("checkouts");
    expect(moved.plugins["@amykit/plugin-file-worktree"]!.checkouts).toEqual({ "acme/widgets": "~/mine/widgets", "acme/front": "~/old/front" });
    expect(said.said.some((line) => line.includes("checkouts") && line.includes("file-worktree"))).toBe(true);
    expect(migrateSettingsFile(home).said).toEqual([]);
  });

  it("drops an empty command-gate checkouts, and the machine it leaves boots", async () => {
    write(gateSliceOnly(["    checkouts: {}"]));
    migrateSettingsFile(home);

    const moved = yaml.parse(fs.readFileSync(config(), "utf-8")) as { plugins: Record<string, Record<string, unknown>> };
    expect(moved.plugins["@amykit/plugin-command-gate"]).toEqual({ gate: { default: ["npm test"] } });
    const { loadConfig } = await import("../src/config.js");
    expect(() => loadConfig(home)).not.toThrow();
  });

  it("refuses a workspace key put back, naming the plugin whose slice carries it", async () => {
    write(machine);
    migrateSettingsFile(home);
    fs.appendFileSync(config(), "\nrepos:\n  - acme/again\n");

    // Import the loader fresh so the update's own module graph is not used.
    const { loadConfig } = await import("../src/config.js");
    expect(() => loadConfig(home)).toThrow(/@amykit\/plugin-file-worktree/);
  });
});

describe("an update that has nothing to move still writes the skills (A1)", () => {
  it("writes them before the boot check, so a deleted own root a chat skill needs is repaired", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-nothing-"));
    try {
      rootWith(home, {});
      const { updateCommand } = await import("../src/index.js");
      let written = false;

      const code = await updateCommand(home, new ScriptedRunner(), undefined, false, {
        mountProfiles: async () => (written ? { ok: true as const } : { ok: false as const, problems: ["chat: amy-groom is not installed"] }),
        skillsInto: () => {
          written = true;
          return ["amy: 7 skill(s) rewritten"];
        },
      });

      expect(code).toBe(0);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("rewrites them, and fails the update when it cannot", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-update-nothing-"));
    try {
      rootWith(home, {});
      const { updateCommand } = await import("../src/index.js");
      const deps = { mountProfiles: async () => ({ ok: true as const }) };
      let asked = 0;

      const code = await updateCommand(home, new ScriptedRunner(), undefined, false, {
        ...deps,
        skillsInto: () => {
          asked += 1;
          return ["amy: 7 skill(s) rewritten"];
        },
      });

      expect(code).toBe(0);
      expect(asked).toBe(1);

      const failing = await updateCommand(home, new ScriptedRunner(), undefined, false, {
        ...deps,
        skillsInto: () => [],
      });

      expect(failing).toBe(1);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("the boot check's real subprocess chain", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-boot-chain-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const twoProfiles = (): AmyConfig => ({
    ...DEFAULT_CONFIG,
    workflows: {
      oncall: { workflow: "@acme/workflow-oncall" },
      work: { workflow: "@acme/workflow-work" },
    },
    defaultWorkflow: "oncall",
  });

  const writeEnv = (profile: string, text: string) => {
    const file = path.join(home, "profiles", profile, ".env");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${text}\n`);
  };

  it("runs a real child per profile with that profile's credentials and no sibling's (A1)", async () => {
    const probe = path.join(home, "probe.mjs");
    fs.writeFileSync(probe, [
      'import fs from "node:fs";',
      'const out = process.env.AMY_PROBE_OUT;',
      'if (out) fs.writeFileSync(out, JSON.stringify(process.env));',
      'process.exit(0);',
      "",
    ].join("\n"));
    writeEnv("oncall", `SHARED=oncall\nONCALL_ONLY=oncall\nAMY_PROBE_OUT=${path.join(home, "oncall.json")}`);
    writeEnv("work", `SHARED=work\nWORK_ONLY=work\nAMY_PROBE_OUT=${path.join(home, "work.json")}`);
    fs.writeFileSync(path.join(home, ".env"), "PROJECT_KEY=project\n");
    const previous = process.env.ONCALL_ONLY;
    // A key the parent picked up from the active profile's file. The real
    // runner must not merge it back into a sibling's child.
    process.env.ONCALL_ONLY = "leaked-from-the-parent";

    try {
      const { NodeCommandRunner } = await import("@amykit/core");
      const { bootCheckProfiles } = await import("../src/index.js");
      const checked = await bootCheckProfiles({
        home,
        config: twoProfiles(),
        runner: new NodeCommandRunner(),
        executable: process.execPath,
        entry: probe,
        base: { SHARED: "active", ONCALL_ONLY: "active", EXPORTED: "shell" },
        fromFiles: ["SHARED", "ONCALL_ONLY"],
        cwd: home,
      });

      expect(checked).toEqual({ ok: true });
      const oncall = JSON.parse(fs.readFileSync(path.join(home, "oncall.json"), "utf-8")) as Record<string, string>;
      const work = JSON.parse(fs.readFileSync(path.join(home, "work.json"), "utf-8")) as Record<string, string>;
      expect(oncall.SHARED).toBe("oncall");
      expect(oncall.EXPORTED).toBe("shell");
      expect(oncall.PROJECT_KEY).toBe("project");
      expect(work.SHARED).toBe("work");
      expect(work.WORK_ONLY).toBe("work");
      expect(work.ONCALL_ONLY).toBeUndefined();
      expect(work.EXPORTED).toBe("shell");
      expect(work.PROJECT_KEY).toBe("project");
    } finally {
      if (previous === undefined) delete process.env.ONCALL_ONLY;
      else process.env.ONCALL_ONLY = previous;
    }
  });

  it("uses the names a parent carried across the spawn (A1)", async () => {
    const probe = path.join(home, "probe.mjs");
    fs.writeFileSync(probe, [
      'import fs from "node:fs";',
      'const out = process.env.AMY_PROBE_OUT;',
      'if (out) fs.writeFileSync(out, JSON.stringify(process.env));',
      'process.exit(0);',
      "",
    ].join("\n"));
    writeEnv("oncall", `ONCALL_ONLY=oncall\nAMY_PROBE_OUT=${path.join(home, "oncall.json")}`);
    writeEnv("work", `AMY_PROBE_OUT=${path.join(home, "work.json")}`);
    const previousCarry = process.env.AMY_ENV_FROM_FILES;
    const previousKey = process.env.ONCALL_ONLY;
    process.env.ONCALL_ONLY = "leaked-from-the-parent";
    process.env.AMY_ENV_FROM_FILES = JSON.stringify(["ONCALL_ONLY"]);

    try {
      const { NodeCommandRunner } = await import("@amykit/core");
      const { bootCheckProfiles } = await import("../src/index.js");
      const checked = await bootCheckProfiles({
        home,
        config: twoProfiles(),
        runner: new NodeCommandRunner(),
        executable: process.execPath,
        entry: probe,
        base: { ONCALL_ONLY: "active" },
        cwd: home,
      });

      expect(checked).toEqual({ ok: true });
      const work = JSON.parse(fs.readFileSync(path.join(home, "work.json"), "utf-8")) as Record<string, string>;
      expect(work.ONCALL_ONLY).toBeUndefined();
    } finally {
      if (previousCarry === undefined) delete process.env.AMY_ENV_FROM_FILES;
      else process.env.AMY_ENV_FROM_FILES = previousCarry;
      if (previousKey === undefined) delete process.env.ONCALL_ONLY;
      else process.env.ONCALL_ONLY = previousKey;
    }
  });

  it("fails by name when the child cannot be spawned at all (A2)", async () => {
    const { bootCheckProfiles } = await import("../src/index.js");
    const runner = {
      run: async () => {
        throw new Error("spawn EACCES");
      },
    } as never;

    const checked = await bootCheckProfiles({
      home,
      config: twoProfiles(),
      runner,
      executable: "/no/such/node",
      entry: "/no/such/cli.js",
      cwd: home,
    });

    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.problems).toHaveLength(2);
      expect(checked.problems[0]).toMatch(/^oncall: the mount check could not run: .*ENOENT/);
      expect(checked.problems[1]).toMatch(/^work: the mount check could not run: .*ENOENT/);
    }
  });
});

describe("the install boundary", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-boundary-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("does not publish a refusal over the outcome of the update that holds it (A1)", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    const result = path.join(home, "installation-result.json");
    const active = { id: "active", at: new Date().toISOString(), outcome: "updated" };
    fs.writeFileSync(result, `${JSON.stringify(active)}\n`);
    const { claimDaemonBoundary } = await import("../src/daemon.js");
    // The updater that owns the installation, and the evidence of what it left.
    const release = claimDaemonBoundary(path.join(home, "daemon.pid"));
    expect(release).toBeDefined();

    try {
      const { updateCommand } = await import("../src/index.js");
      await expect(updateCommand(home, new ScriptedRunner(), undefined, false, {
        mountProfiles: async () => ({ ok: true as const }),
        skillsInto: () => [],
      })).rejects.toThrow(/amy update is already running/);
    } finally {
      release?.();
    }

    // A competing updater that never took the boundary says nothing: the
    // outcome on disk is the active transaction's, not a refusal written over it.
    expect(JSON.parse(fs.readFileSync(result, "utf-8"))).toEqual(active);
  });

  it("installation_boundary_covers_update", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    fs.writeFileSync(
      path.join(home, "config.yaml"),
      'workflows:\n  oncall:\n    workflow: "@acme/workflow-oncall"\ndefaultWorkflow: oncall\n',
    );
    let started!: () => void;
    const moving = new Promise<void>((resolve) => { started = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"), result: { stdout: "ok\n" } },
    ]);
    const original = runner.run.bind(runner);
    runner.run = async (command, args, options) => {
      if (command === "npm" && args[0] === "install" && args.includes("@acme/workflow-oncall@2.0.0")) {
        started();
        await gate;
      }
      return original(command, args, options);
    };
    const { updateCommand } = await import("../src/index.js");
    const running = updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    });

    await moving;
    const lock = path.join(home, "daemon.pid.lock");
    expect(fs.existsSync(lock)).toBe(true);

    const cli = path.resolve(import.meta.dirname, "../dist/index.js");
    const blocked = spawnSync(process.execPath, [cli, "start"], {
      env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
      encoding: "utf-8",
      timeout: 60_000,
      input: "",
    });
    expect(blocked.status).toBe(1);
    expect(`${blocked.stdout}${blocked.stderr}`).toContain("amy update is running");

    release();
    expect(await running).toBe(0);
    expect(fs.existsSync(lock)).toBe(false);
  }, 120_000);
});

describe("the unsafe installation", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-unsafe-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const unsafeMachine = (version: string, range: string) => {
    const root = rootWith(home, { "@acme/workflow-oncall": range });
    packageAt(root, "@acme/workflow-oncall", version, "export const plugin = {};");
    beginInstallationUpdate(home, [{ name: "@acme/workflow-oncall", have: "1.0.0", root: "plugins" }]);
    recordUnsafeInstallation(home, "the update did not finish");
    fs.writeFileSync(
      path.join(home, "config.yaml"),
      'workflows:\n  oncall:\n    workflow: "@acme/workflow-oncall"\n  work:\n    workflow: "@acme/workflow-oncall"\ndefaultWorkflow: oncall\n',
    );
    return root;
  };

  it("refuses every profile's start while the installation is unsafe (A4)", () => {
    unsafeMachine("2.0.0", "2.0.0");
    const cli = path.resolve(import.meta.dirname, "../dist/index.js");
    for (const profile of ["oncall", "work"]) {
      const started = spawnSync(process.execPath, [cli, "--workflow", profile, "start"], {
        env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
        encoding: "utf-8",
        timeout: 60_000,
        input: "",
      });
      expect(started.status).toBe(1);
      expect(`${started.stdout}${started.stderr}`).toContain("the installation is unsafe: the update did not finish");
      expect(fs.existsSync(path.join(home, "daemon.pid"))).toBe(false);
    }
  });

  it("does not clear unsafe on a no-op update that cannot verify the packages (A4)", async () => {
    unsafeMachine("2.0.0", "2.0.0");
    const { updateCommand } = await import("../src/index.js");
    const runner = new ScriptedRunner([{ match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } }]);

    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    });

    expect(code).toBe(ROLLBACK_FAILED);
    expect(unsafeInstallation(home)).toMatchObject({ reason: "the update did not finish" });
    expect(installationJournal(home)).toBeDefined();
  });

  it("clears unsafe only after every touched package is back and the machine boots (A4)", async () => {
    unsafeMachine("2.0.0", "2.0.0");
    const root = rootWith(home, { "@acme/workflow-oncall": "1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    const { updateCommand } = await import("../src/index.js");

    const code = await updateCommand(home, new ScriptedRunner([{ match: whenArgsInclude("view"), result: { stdout: '"1.0.0"\n' } }]), undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    });

    expect(code).toBe(0);
    expect(unsafeInstallation(home)).toBeUndefined();
    expect(installationJournal(home)).toBeUndefined();
  });

  it("rolls back an exception after the move, and reports unsafe only when that rollback fails (A4)", async () => {
    const run = async (restore: { ok: boolean; exitCode?: number }) => {
      const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
      packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
      const runner = new ScriptedRunner([
        { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
        { match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"), result: { stdout: "ok\n" } },
        { match: whenArgsInclude("install", "@acme/workflow-oncall@1.0.0"), result: restore },
      ]);
      const { updateCommand } = await import("../src/index.js");
      const code = await updateCommand(home, runner, undefined, false, {
        mountProfiles: async () => { throw new Error("the mount blew up"); },
        skillsInto: () => ["amy: 7 skill(s) rewritten"],
      });
      const restored = runner.callsTo("npm").some((call) => call.args.at(-1) === "@acme/workflow-oncall@1.0.0");
      return { code, restored };
    };

    const clean = await run({ ok: true, exitCode: 0 });
    expect(clean).toEqual({ code: 1, restored: true });
    expect(unsafeInstallation(home)).toBeUndefined();
    clearVerifiedInstallation(home);

    const half = await run({ ok: false, exitCode: 1 });
    expect(half).toEqual({ code: ROLLBACK_FAILED, restored: true });
    expect(unsafeInstallation(home)?.reason).toContain("could not roll back");
  });
});

describe("the install boundary around the boot check and rollback", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-boundary-boot-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("stays held while the boot check runs, and while a rollback puts packages back (A6)", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    let bootStarted!: () => void;
    const booting = new Promise<void>((resolve) => { bootStarted = resolve; });
    let releaseBoot!: () => void;
    const bootGate = new Promise<void>((resolve) => { releaseBoot = resolve; });
    let restoreStarted!: () => void;
    const restoring = new Promise<void>((resolve) => { restoreStarted = resolve; });
    let releaseRestore!: () => void;
    const restoreGate = new Promise<void>((resolve) => { releaseRestore = resolve; });
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"), result: { stdout: "ok\n" } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@1.0.0"), result: { ok: false, exitCode: 1, stderr: "cannot restore" } },
    ]);
    const original = runner.run.bind(runner);
    runner.run = async (command, args, options) => {
      if (command === "npm" && args[0] === "install" && args.includes("@acme/workflow-oncall@1.0.0")) {
        restoreStarted();
        await restoreGate;
      }
      return original(command, args, options);
    };
    const { updateCommand } = await import("../src/index.js");
    const lock = path.join(home, "daemon.pid.lock");
    const running = updateCommand(home, runner, undefined, false, {
      mountProfiles: async () => {
        bootStarted();
        await bootGate;
        return { ok: false as const, problems: ["oncall: does not mount"] };
      },
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    });

    await booting;
    expect(fs.existsSync(lock)).toBe(true);
    releaseBoot();
    await restoring;
    expect(fs.existsSync(lock)).toBe(true);
    releaseRestore();

    expect(await running).toBe(ROLLBACK_FAILED);
    expect(fs.existsSync(lock)).toBe(false);
    expect(unsafeInstallation(home)?.reason).toBe("a rollback failed");
  }, 120_000);
});

describe("a mount check that cannot be spawned", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-spawn-failure-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("update_restores_after_mount_failure", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    fs.writeFileSync(path.join(home, "config.yaml"), 'workflows:\n  oncall:\n    workflow: "@acme/workflow-oncall"\ndefaultWorkflow: oncall\n');
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"), result: { stdout: "ok\n" } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@1.0.0"), result: { stdout: "back\n" } },
    ]);
    const { bootCheckProfiles, updateCommand } = await import("../src/index.js");
    const throwing = { run: async () => { throw new Error("spawn EACCES"); } } as never;

    const code = await updateCommand(home, runner, undefined, false, {
      mountProfiles: () => bootCheckProfiles({
        home,
        config: { ...DEFAULT_CONFIG, workflows: { oncall: { workflow: "@acme/workflow-oncall" } }, defaultWorkflow: "oncall" },
        runner: throwing,
        executable: "/no/such/node",
      }),
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    });

    expect(code).toBe(1);
    expect(unsafeInstallation(home)).toBeUndefined();
    expect(runner.callsTo("npm").some((call) => call.args.at(-1) === "@acme/workflow-oncall@1.0.0")).toBe(true);
  });
});

/**
 * The whole chain, as processes: `start`, the detached loop, the reaper it
 * leaves, the scheduled update that reaper runs and the mount check that update
 * spawns per profile. Every hop is this CLI, so the entry is a probe that
 * records what it was handed and then becomes the CLI: what a child sees is
 * exactly what its parent passed, not what a test believed it passed.
 */
describe("what every child in the update chain is handed (A1)", () => {
  let home: string;
  let daemonPid: number | undefined;
  const cli = path.resolve(import.meta.dirname, "../dist/index.js");

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-env-chain-"));
  });

  afterEach(async () => {
    if (daemonPid !== undefined) {
      try { process.kill(daemonPid, "SIGTERM"); } catch { /* already gone */ }
      for (let attempt = 0; attempt < 100; attempt += 1) {
        try { process.kill(daemonPid, 0); } catch { break; }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    // The chain's own children may still be writing: a directory they hold is
    // not a red test, and the next case makes its own.
    try {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    } catch {
      // Left for the machine's own temp reaper rather than failing the run.
    }
  });

  const profileEnv = (profile: string, text: string) => {
    const file = path.join(home, "profiles", profile, ".env");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${text}\n`);
  };

  interface Observed { readonly argv: readonly string[]; readonly env: Record<string, string> }

  const records = (log: string): Observed[] =>
    (fs.existsSync(log) ? fs.readFileSync(log, "utf-8") : "")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Observed);

  /** The record one hop of the chain wrote, by the command it was run as. */
  const hop = (all: readonly Observed[], command: string, workflow?: string): Observed | undefined =>
    all.find((one) => one.argv.includes(command)
      && (workflow === undefined || one.argv[one.argv.indexOf("--workflow") + 1] === workflow));

  it("update_profile_environment", async () => {
    fs.writeFileSync(path.join(home, "config.yaml"), [
      "workflows:",
      "  oncall:",
      '    workflow: "@acme/missing-oncall"',
      "  work:",
      '    workflow: "@acme/missing-work"',
      "autoUpdate:",
      "  enabled: true",
      "  everyRuns: 1",
      "  timing: after",
      "defaultWorkflow: oncall",
      "",
    ].join("\n"));
    profileEnv("oncall", "ONCALL_KEY=oncall\nSHARED_FILE_KEY=oncall");
    profileEnv("work", "WORK_KEY=work\nSHARED_FILE_KEY=work");
    fs.writeFileSync(path.join(home, ".env"), "MACHINE_KEY=machine\n");

    const log = path.join(home, "env.log");
    const probe = path.join(home, "probe.mjs");
    fs.writeFileSync(probe, [
      'import fs from "node:fs";',
      `const entry = ${JSON.stringify(cli)};`,
      "const log = process.env.AMY_ENV_PROBE;",
      'if (log) fs.appendFileSync(log, JSON.stringify({ argv: process.argv.slice(2), env: process.env }) + "\\n");',
      "await import(entry);",
      "",
    ].join("\n"));

    const started = spawnSync(process.execPath, [probe, "start"], {
      cwd: home,
      env: {
        ...process.env,
        AMY_HOME: home,
        AMY_SUPERVISOR: "none",
        AMY_ENV_PROBE: log,
        // A key the operator exported: the shell is the first word in every
        // process, whatever a profile's file says the name means.
        SHARED_KEY: "shell",
      },
      encoding: "utf-8",
      timeout: 120_000,
      input: "",
    });
    expect(started.status).toBe(0);
    const record = (() => {
      try { return JSON.parse(fs.readFileSync(path.join(home, "daemon.pid"), "utf-8")) as { pid: number }; } catch { return undefined; }
    })();
    daemonPid = record?.pid;

    // The reaper runs the scheduled update once the loop it was left for ends.
    for (let attempt = 0; attempt < 600; attempt += 1) {
      const seen = records(log);
      if (hop(seen, "mount-check", "work") !== undefined) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    // The update publishes its own outcome last: once it is there the chain
    // has finished and nothing else is writing into this machine.
    for (let attempt = 0; attempt < 600; attempt += 1) {
      if (fs.existsSync(path.join(home, "installation-result.json"))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const seen = records(log);
    const command = (name: string, workflow?: string) => {
      const found = hop(seen, name, workflow);
      expect(found, `${name}${workflow === undefined ? "" : ` ${workflow}`} ran`).toBeDefined();
      return found!.env;
    };

    // The command typed by the operator, and the loop and reaper it left.
    expect(command("start").SHARED_KEY).toBe("shell");
    expect(command("daemon").ONCALL_KEY).toBe("oncall");
    expect(command("daemon").WORK_KEY).toBeUndefined();
    expect(command("after-daemon").ONCALL_KEY).toBe("oncall");
    expect(command("after-daemon").WORK_KEY).toBeUndefined();

    // One child per profile, each with its own file, the shared name read from
    // that profile's file, and nothing of its sibling's.
    const oncall = command("mount-check", "oncall");
    expect(oncall.ONCALL_KEY).toBe("oncall");
    expect(oncall.WORK_KEY).toBeUndefined();
    expect(oncall.SHARED_FILE_KEY).toBe("oncall");
    expect(oncall.SHARED_KEY).toBe("shell");
    expect(oncall.MACHINE_KEY).toBe("machine");

    const work = command("mount-check", "work");
    expect(work.WORK_KEY).toBe("work");
    expect(work.ONCALL_KEY).toBeUndefined();
    expect(work.SHARED_FILE_KEY).toBe("work");
    expect(work.SHARED_KEY).toBe("shell");
    expect(work.MACHINE_KEY).toBe("machine");

    // The update a reaper started knows which keys it inherited came from a
    // file: without that, a sibling's credential looks like the shell's own.
    const update = command("update");
    expect(JSON.parse(update.AMY_ENV_FROM_FILES ?? "[]")).toEqual(
      expect.arrayContaining(["ONCALL_KEY", "SHARED_FILE_KEY", "MACHINE_KEY"]),
    );

  }, 180_000);
});

describe("an update that may have moved something", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-incomplete-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const start = () => {
    const cli = path.resolve(import.meta.dirname, "../dist/index.js");
    return spawnSync(process.execPath, [cli, "--workflow", "oncall", "start"], {
      env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
      encoding: "utf-8",
      timeout: 60_000,
      input: "",
    });
  };

  it("incomplete_update_requires_repair", async () => {
    const root = rootWith(home, { "@acme/workflow-oncall": "^1.0.0" });
    packageAt(root, "@acme/workflow-oncall", "1.0.0", "export const plugin = {};");
    fs.writeFileSync(path.join(home, "config.yaml"), 'workflows:\n  oncall:\n    workflow: "@acme/workflow-oncall"\ndefaultWorkflow: oncall\n');
    const { updateCommand } = await import("../src/index.js");
    const runner = new ScriptedRunner([
      { match: whenArgsInclude("view"), result: { stdout: '"2.0.0"\n' } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@2.0.0"), result: { stdout: "ok\n" } },
      { match: whenArgsInclude("install", "@acme/workflow-oncall@1.0.0"), result: { ok: false, exitCode: 1, stderr: "cannot restore" } },
    ]);
    const deps = {
      mountProfiles: async () => ({ ok: false as const, problems: ["oncall: does not mount"] }),
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    };

    // A rollback that fails leaves the one marker, and the exit says so.
    expect(await updateCommand(home, runner, undefined, false, deps)).toBe(UPDATE_INCOMPLETE);
    expect(incompleteInstallation(home)).toBeDefined();

    // Every fresh start refuses with the repair it needs, and a no-op update
    // cannot clear what it did not verify.
    const refused = start();
    expect(refused.status).toBe(1);
    expect(`${refused.stdout}${refused.stderr}`).toMatch(/incomplete|repair/i);
    const noop = await updateCommand(home, new ScriptedRunner([{ match: whenArgsInclude("view"), result: { stdout: '"1.0.0"\n' } }]), undefined, false, {
      mountProfiles: async () => ({ ok: true as const }),
      skillsInto: () => ["amy: 7 skill(s) rewritten"],
    });
    expect(noop).toBe(UPDATE_INCOMPLETE);
    expect(incompleteInstallation(home)).toBeDefined();

    // The operator's repair: verify the known-good installation, then release.
    expect(await repairIncompleteInstallation(home, { mountProfiles: async () => ({ ok: true as const }) })).toBe(0);
    expect(incompleteInstallation(home)).toBeUndefined();
    expect(start().status).not.toBe(1);
  }, 120_000);

  it("update_interruption_respects_mutation_boundary", () => {
    fs.writeFileSync(path.join(home, "config.yaml"), 'workflows:\n  oncall:\n    workflow: "@acme/missing"\ndefaultWorkflow: oncall\n');
    // Killed before the marker: the old files are intact, so a fresh start runs.
    expect(incompleteInstallation(home)).toBeUndefined();
    const fresh = start();
    expect(`${fresh.stdout}${fresh.stderr}`).not.toMatch(/incomplete|repair/i);

    // Killed after it: nothing starts until somebody repairs it.
    markIncompleteMutation(home, [{ name: "@acme/workflow-oncall", have: "1.0.0", root: "plugins" }]);
    const blocked = start();
    expect(blocked.status).toBe(1);
    expect(`${blocked.stdout}${blocked.stderr}`).toMatch(/incomplete|repair/i);
  }, 60_000);
});

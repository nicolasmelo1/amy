import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, beforeEach } from "vitest";
import { ScriptedRunner } from "@amykit/test-fixtures";
import { DEFAULT_CONFIG, type AmyConfig } from "../src/config.js";
import {
  autoUpdatePath,
  beginAutoUpdateInvocation,
  hasDaemonUpdate,
  runWithAutoUpdate,
  hasPendingUpdate,
  incompleteInstallation,
  markPendingUpdate,
  takePendingUpdate,
  UPDATE_BUSY,
} from "../src/auto-update.js";

function writeLegacyDaemonDue(root: string, profile: string): string {
  const file = path.join(root, "workflows", profile, "auto-update-daemon");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "due\n", "utf8");
  return file;
}

const config = (autoUpdate: Partial<AmyConfig["autoUpdate"]> = {}): AmyConfig => ({
  ...DEFAULT_CONFIG,
  autoUpdate: { ...DEFAULT_CONFIG.autoUpdate, ...autoUpdate },
});

describe("runWithAutoUpdate", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
  });

  function home(): string {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-auto-update-"));
    directories.push(directory);
    return directory;
  }

  it("updates before the first due foreground workflow invocation", async () => {
    const calls: string[] = [];

    await runWithAutoUpdate({
      home: home(),
      profile: "oncall",
      config: config({ everyRuns: 1 }),
      update: async () => { calls.push("update"); return 0; },
      work: async () => { calls.push("work"); },
    });

    expect(calls).toEqual(["update", "work"]);
  });

  it("updates after the workflow when configured", async () => {
    const calls: string[] = [];

    await runWithAutoUpdate({
      home: home(),
      profile: "oncall",
      config: config({ everyRuns: 1, timing: "after" }),
      update: async () => { calls.push("update"); return 0; },
      work: async () => { calls.push("work"); },
    });

    expect(calls).toEqual(["work", "update"]);
  });

  it("persists cadence independently for each profile across restarts", async () => {
    const root = home();
    const updates: string[] = [];
    const invoke = (profile: string) => runWithAutoUpdate({
      home: root,
      profile,
      config: config({ everyRuns: 2 }),
      update: async () => { updates.push(profile); return 0; },
      work: async () => {},
    });

    await invoke("oncall");
    await invoke("plans");
    await invoke("oncall");
    await invoke("plans");

    expect(updates).toEqual(["oncall", "plans"]);
    expect(JSON.parse(fs.readFileSync(autoUpdatePath(root, "oncall"), "utf8"))).toEqual({ runs: 2 });
  });

  it("does not invoke update when disabled or between due ordinals", async () => {
    const root = home();
    let updates = 0;
    const update = async () => { updates += 1; return 0; };

    await runWithAutoUpdate({ home: root, profile: "oncall", config: config({ enabled: false }), update, work: async () => {} });
    await runWithAutoUpdate({ home: root, profile: "plans", config: config({ everyRuns: 2 }), update, work: async () => {} });

    expect(updates).toBe(0);
  });

  it("coalesces a due legacy daemon marker into one shared pending request", () => {
    const root = home();
    const schedule = beginAutoUpdateInvocation(root, "oncall", config({ everyRuns: 1, timing: "after" }));

    expect(schedule).toEqual({ due: true, timing: "after" });
    const due = writeLegacyDaemonDue(root, "oncall");
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    expect(takePendingUpdate(root)).toBe(true);
    expect(fs.existsSync(due)).toBe(false);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
    expect(takePendingUpdate(root)).toBe(false);
  });

  it("does not replace an owner while its legacy claim still leaves due visible", () => {
    const root = home();
    const due = writeLegacyDaemonDue(root, "oncall");
    const claim = `${due}.claimed`;
    fs.writeFileSync(claim, `${process.pid}\n`, "utf8");

    expect(takePendingUpdate(root)).toBe(false);
    expect(fs.readFileSync(claim, "utf8")).toBe(`${process.pid}\n`);
    expect(fs.existsSync(due)).toBe(true);
  });

  it("does not recover a fully-published live staging claim", () => {
    const root = home();
    const due = writeLegacyDaemonDue(root, "oncall");
    const staging = `${due}.claiming`;
    fs.writeFileSync(staging, `${process.pid}\n`, "utf8");

    expect(takePendingUpdate(root)).toBe(false);
    expect(fs.readFileSync(staging, "utf8")).toBe(`${process.pid}\n`);
  });

  it("recovers an abandoned legacy claimed update without taking a live owner's claim", () => {
    const root = home();
    const due = writeLegacyDaemonDue(root, "oncall");
    const claim = `${due}.claimed`;
    fs.writeFileSync(claim, "0\n", "utf8");

    expect(takePendingUpdate(root)).toBe(true);
    expect(fs.existsSync(claim)).toBe(false);
    expect(fs.existsSync(due)).toBe(false);
  });

  it("keeps a legacy update claimed by an owner it cannot signal", () => {
    const root = home();
    const due = writeLegacyDaemonDue(root, "oncall");
    const claim = `${due}.claimed`;
    fs.writeFileSync(claim, "42\n", "utf8");
    const kill = process.kill;
    process.kill = (() => { const error = new Error("denied") as NodeJS.ErrnoException; error.code = "EPERM"; throw error; }) as typeof process.kill;
    try {
      expect(takePendingUpdate(root)).toBe(false);
      expect(fs.existsSync(claim)).toBe(true);
    } finally {
      process.kill = kill;
    }
  });

  it("leaves a legacy claim it cannot read where it is, and does not take the due", () => {
    const root = home();
    const due = writeLegacyDaemonDue(root, "oncall");
    const claim = `${due}.claimed`;
    fs.mkdirSync(claim);

    expect(takePendingUpdate(root)).toBe(false);
    expect(fs.existsSync(claim)).toBe(true);
    expect(fs.existsSync(due)).toBe(true);
  });

  it("fails the workflow invocation when its scheduled update fails", async () => {
    let worked = false;

    await expect(runWithAutoUpdate({
      home: home(),
      profile: "oncall",
      config: config({ everyRuns: 1 }),
      update: async () => 1,
      work: async () => { worked = true; },
    })).rejects.toThrow("amy update failed");

    expect(worked).toBe(false);
  });
});

describe("the one pending update request", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-pending-"));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const deps = () => ({ mountProfiles: async () => ({ ok: true as const }), skillsInto: () => ["amy: 7 skill(s) rewritten"] });

  it("recoverable_update_does_not_hold_daemon", async () => {
    const { updateCommand } = await import("../src/index.js");
    const { claimDaemonBoundary } = await import("../src/daemon.js");
    fs.writeFileSync(path.join(root, "config.yaml"), 'workflows:\n  oncall:\n    workflow: "@acme/missing"\ndefaultWorkflow: oncall\n');
    markPendingUpdate(root);

    // A contender that cannot take the boundary attempts nothing, poisons
    // nothing, and leaves the request where it was.
    const release = claimDaemonBoundary(path.join(root, "daemon.pid"));
    expect(release).toBeDefined();
    try {
      expect(await updateCommand(root, new ScriptedRunner(), undefined, false, deps())).toBe(UPDATE_BUSY);
    } finally {
      release?.();
    }
    expect(incompleteInstallation(root)).toBeUndefined();
    expect(hasPendingUpdate(root)).toBe(true);

    // One recoverable scheduled failure consumes the pending request once and
    // does not leave it queued forever for restarts to retry.
    const failed = await updateCommand(root, new ScriptedRunner(), undefined, false, {
      ...deps(),
      scheduled: true,
      installRoot: path.join(root, "install"),
      mountProfiles: async () => ({ ok: false as const, problems: ["sibling: broken"] }),
    });
    expect(failed).toBe(1);
    expect(hasPendingUpdate(root)).toBe(false);
    expect(incompleteInstallation(root)).toBeUndefined();

    // A restart with nothing pending does not retry the failed attempt.
    expect(takePendingUpdate(root)).toBe(false);

    // A later request published independently survives.
    markPendingUpdate(root);
    expect(hasPendingUpdate(root)).toBe(true);
    expect(takePendingUpdate(root)).toBe(true);
    expect(hasPendingUpdate(root)).toBe(false);
  }, 60_000);

  it("a later scheduled request survives the running update", async () => {
    const { updateCommand } = await import("../src/index.js");
    const { claimDaemonBoundary } = await import("../src/daemon.js");
    fs.writeFileSync(path.join(root, "config.yaml"), 'workflows:\n  oncall:\n    workflow: "@acme/missing"\ndefaultWorkflow: oncall\n');
    markPendingUpdate(root);
    const result = await updateCommand(root, new ScriptedRunner(), undefined, false, {
      ...deps(),
      scheduled: true,
      installRoot: path.join(root, "install"),
      mountProfiles: async () => {
        expect(hasPendingUpdate(root)).toBe(false);
        const competing = claimDaemonBoundary(path.join(root, "daemon.pid"));
        competing?.();
        expect(competing).toBeUndefined();
        markPendingUpdate(root);
        return { ok: false as const, problems: ["oncall: broken"] };
      },
    });
    expect(result).toBe(1);
    expect(hasPendingUpdate(root)).toBe(true);
    expect(incompleteInstallation(root)).toBeUndefined();
  });

  it("coalesce_legacy_update_due", () => {
    // What an older amy left: a due per profile, one already claimed by a
    // live owner, and nothing shared.
    const oncallDue = writeLegacyDaemonDue(root, "oncall");
    writeLegacyDaemonDue(root, "work");
    const claimed = path.join(root, "workflows", "work", "auto-update-daemon.claimed");
    fs.writeFileSync(claimed, `${JSON.stringify({ pid: process.pid, stamp: "live" })}\n`);

    expect(takePendingUpdate(root)).toBe(true);

    expect(hasPendingUpdate(root)).toBe(false);
    expect(fs.existsSync(oncallDue)).toBe(false);
    // A claim a live owner still holds is not stolen.
    expect(fs.existsSync(claimed)).toBe(true);

    // Taking again changes nothing while only the live legacy claim remains.
    expect(takePendingUpdate(root)).toBe(false);
    expect(hasPendingUpdate(root)).toBe(false);
  });
});

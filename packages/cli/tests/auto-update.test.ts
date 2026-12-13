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
  markDaemonUpdate,
  runWithAutoUpdate,
  settleClaimedDaemonUpdate,
  settleDaemonUpdate,
  takeDaemonUpdate,
  coalescePendingUpdate,
  hasPendingUpdate,
  incompleteInstallation,
  markPendingUpdate,
  takePendingUpdate,
  UPDATE_BUSY,
} from "../src/auto-update.js";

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

  it("holds an after-timed daemon update until its child has ended", async () => {
    const root = home();
    const schedule = beginAutoUpdateInvocation(root, "oncall", config({ everyRuns: 1, timing: "after" }));

    expect(schedule).toEqual({ due: true, timing: "after" });
    markDaemonUpdate(root, "oncall");
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);
    expect(fs.existsSync(path.join(root, "workflows", "oncall", "auto-update-daemon"))).toBe(false);
    const claim = JSON.parse(fs.readFileSync(path.join(root, "workflows", "oncall", "auto-update-daemon.claimed"), "utf8")) as { pid: number };
    expect(claim.pid).toBe(process.pid);
    // The claim stays visible while the detached reaper runs, so a new start
    // cannot clear the dead daemon record and lose this due update.
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    expect(takeDaemonUpdate(root, "oncall")).toBe(false);
    await settleClaimedDaemonUpdate(root, "oncall", async () => 0);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
    // A delayed reaper that observed the old due marker must not manufacture
    // another claim after the first owner has settled it.
    expect(takeDaemonUpdate(root, "oncall")).toBe(false);
  });

  it("does not replace an owner while its claim still leaves due visible", () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    const claim = path.join(root, "workflows", "oncall", "auto-update-daemon.claimed");
    fs.writeFileSync(claim, `${process.pid}\n`, "utf8");

    expect(takeDaemonUpdate(root, "oncall")).toBe(false);
    expect(fs.readFileSync(claim, "utf8")).toBe(`${process.pid}\n`);
    expect(fs.existsSync(path.join(root, "workflows", "oncall", "auto-update-daemon"))).toBe(true);
  });

  it("does not recover a fully-published live staging claim", () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    const staging = path.join(root, "workflows", "oncall", "auto-update-daemon.claiming");
    fs.writeFileSync(staging, `${process.pid}\n`, "utf8");

    expect(takeDaemonUpdate(root, "oncall")).toBe(false);
    expect(fs.readFileSync(staging, "utf8")).toBe(`${process.pid}\n`);
  });

  it("keeps a blocked after-update due for a later retry", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);

    await settleClaimedDaemonUpdate(root, "oncall", async () => 1);

    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);
  });

  it("recovers an abandoned claimed update without taking a live owner's claim", () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);
    const claim = path.join(root, "workflows", "oncall", "auto-update-daemon.claimed");
    fs.writeFileSync(claim, "0\n", "utf8");

    expect(takeDaemonUpdate(root, "oncall")).toBe(true);
    expect((JSON.parse(fs.readFileSync(claim, "utf8")) as { pid: number }).pid).toBe(process.pid);
  });

  it("keeps an update claimed by an owner it cannot signal", () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);
    const claim = path.join(root, "workflows", "oncall", "auto-update-daemon.claimed");
    fs.writeFileSync(claim, "42\n", "utf8");
    const kill = process.kill;
    process.kill = (() => { const error = new Error("denied") as NodeJS.ErrnoException; error.code = "EPERM"; throw error; }) as typeof process.kill;
    try {
      expect(takeDaemonUpdate(root, "oncall")).toBe(false);
      expect(fs.existsSync(claim)).toBe(true);
    } finally {
      process.kill = kill;
    }
  });

  it("leaves a claim it cannot read where it is, and does not take the due", () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    const claim = path.join(root, "workflows", "oncall", "auto-update-daemon.claimed");
    fs.mkdirSync(claim);

    expect(takeDaemonUpdate(root, "oncall")).toBe(false);
    expect(fs.existsSync(claim)).toBe(true);
    expect(fs.existsSync(path.join(root, "workflows", "oncall", "auto-update-daemon"))).toBe(true);
  });

  it("lets the next daemon start settle a due update left by its reaper", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");

    expect(await settleDaemonUpdate(root, "oncall", async () => 0)).toBe(true);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
  });

  it("does not reject startup after recovering the last stale staging claim", async () => {
    const root = home();
    const staging = path.join(root, "workflows", "oncall", "auto-update-daemon.claiming");
    fs.mkdirSync(path.dirname(staging), { recursive: true });
    fs.writeFileSync(staging, "0\n", "utf8");
    let updates = 0;

    expect(await settleDaemonUpdate(root, "oncall", async () => { updates += 1; return 0; })).toBe(true);
    expect(updates).toBe(0);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
  });

  it("keeps a failed pre-start update due for the next daemon", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");

    expect(await settleDaemonUpdate(root, "oncall", async () => 1)).toBe(false);
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    expect(await settleDaemonUpdate(root, "oncall", async () => 0)).toBe(true);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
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

    // One attempt consumes the request, and a restart does not retry it.
    expect(takePendingUpdate(root)).toBe(true);
    expect(hasPendingUpdate(root)).toBe(false);
    expect(takePendingUpdate(root)).toBe(false);

    // A request published after the owner consumed the first survives.
    markPendingUpdate(root);
    expect(hasPendingUpdate(root)).toBe(true);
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
    markDaemonUpdate(root, "oncall");
    markDaemonUpdate(root, "work");
    const claimed = path.join(root, "workflows", "work", "auto-update-daemon.claimed");
    fs.writeFileSync(claimed, `${JSON.stringify({ pid: process.pid, stamp: "live" })}\n`);

    coalescePendingUpdate(root);

    expect(hasPendingUpdate(root)).toBe(true);
    expect(fs.existsSync(path.join(root, "workflows", "oncall", "auto-update-daemon"))).toBe(false);
    // A claim a live owner still holds is not stolen.
    expect(fs.existsSync(claimed)).toBe(true);

    // Coalescing again changes nothing.
    coalescePendingUpdate(root);
    expect(hasPendingUpdate(root)).toBe(true);
  });
});

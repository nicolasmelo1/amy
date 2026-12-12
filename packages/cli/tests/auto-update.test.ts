import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, type AmyConfig } from "../src/config.js";
import {
  autoUpdatePath,
  beginAutoUpdateInvocation,
  hasDaemonUpdate,
  beginInstallationUpdate,
  clearVerifiedInstallation,
  finishInstallationUpdate,
  installationJournal,
  recordUnsafeInstallation,
  markDaemonUpdate,
  recordUpdateResult,
  ROLLBACK_FAILED,
  runWithAutoUpdate,
  settleClaimedDaemonUpdate,
  settleDaemonUpdate,
  takeDaemonUpdate,
  unsafeInstallation,
  UPDATE_UNFINISHED,
  updateExitStatus,
  coalescePendingUpdate,
  finishPendingUpdate,
  hasPendingUpdate,
  incompleteInstallation,
  markPendingUpdate,
  takePendingUpdate,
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
    await settleClaimedDaemonUpdate(root, "oncall", async (transaction: string) => { recordUpdateResult(root, "updated", undefined, transaction); return 0; });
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

  it("keeps a half-moved after-update due for a later retry", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);

    await settleClaimedDaemonUpdate(root, "oncall", async () => ROLLBACK_FAILED);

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

    expect(await settleDaemonUpdate(root, "oncall", async (transaction: string) => { recordUpdateResult(root, "updated", undefined, transaction); return 0; })).toBe(true);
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

  it("drops a failed pre-start update and starts on the version that booted (A3)", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    let updates = 0;

    expect(await settleDaemonUpdate(root, "oncall", async (transaction: string) => { updates += 1; recordUpdateResult(root, "clean", undefined, transaction); return 1; })).toBe(true);
    expect(updates).toBe(1);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
    // The next ordinary start has nothing to retry; the next scheduled
    // attempt is its own due and is not consumed here.
    expect(await settleDaemonUpdate(root, "oncall", async () => { updates += 1; return 0; })).toBe(true);
    expect(updates).toBe(1);
  });

  it("keeps a half-moved update due and names the rollback (A4)", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    beginInstallationUpdate(root, [{ name: "@acme/workflow-oncall", have: "1.0.0", root: "plugins" }]);

    await expect(settleDaemonUpdate(root, "oncall", async (transaction: string) => {
      recordUpdateResult(root, "unsafe", "a rollback failed", transaction);
      return ROLLBACK_FAILED;
    })).rejects.toThrow(/installation is unsafe: a rollback failed.*npm install @acme\/workflow-oncall@1\.0\.0/);
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    expect(unsafeInstallation(root)).toMatchObject({ reason: "a rollback failed" });
    // Only a later update that verifies the machine clears it: the record is
    // another transaction's, so the settlement alone leaves it alone.
    expect(await settleDaemonUpdate(root, "oncall", async (transaction: string) => {
      clearVerifiedInstallation(root);
      recordUpdateResult(root, "clean", undefined, transaction);
      return 0;
    })).toBe(true);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
    expect(unsafeInstallation(root)).toBeUndefined();
  });

  it("never reads a signal as a clean rollback (A4)", () => {
    expect(updateExitStatus(null, "SIGTERM")).toBe(UPDATE_UNFINISHED);
    expect(updateExitStatus(null, "SIGKILL")).toBe(UPDATE_UNFINISHED);
    expect(updateExitStatus(ROLLBACK_FAILED, null)).toBe(ROLLBACK_FAILED);
    expect(updateExitStatus(1, null)).toBe(1);
    expect(updateExitStatus(null, null)).toBe(UPDATE_UNFINISHED);
  });

  it("keeps an unfinished update unsafe and due, across reads (A4)", async () => {
    const root = home();
    markDaemonUpdate(root, "oncall");
    beginInstallationUpdate(root, [{ name: "@acme/workflow-oncall", have: "1.0.0", root: "plugins" }]);

    await expect(settleDaemonUpdate(root, "oncall", async (transaction: string) => {
      recordUpdateResult(root, "unsafe", "the update did not finish", transaction);
      return UPDATE_UNFINISHED;
    })).rejects.toThrow(/installation is unsafe: the update did not finish/);
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    const unsafe = unsafeInstallation(root);
    expect(unsafe?.restore).toEqual(["npm install @acme/workflow-oncall@1.0.0"]);
    // A fresh process reads the same record: it is on disk, not in memory.
    const read = spawnSync(process.execPath, ["-e", `console.log(require("fs").readFileSync(${JSON.stringify(path.join(root, "installation-unsafe.json"))}, "utf8"))`], { encoding: "utf-8" });
    expect(read.stdout).toContain("the update did not finish");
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

describe("an installation transaction", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-transaction-"));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const move = (name: string) => ({ name, have: "1.0.0", root: "plugins" as const });

  it("refuses to replace an unsafe installation's journal with an unrelated update (A4)", () => {
    beginInstallationUpdate(root, [move("@acme/a")]);
    recordUnsafeInstallation(root, "a rollback failed");
    const before = installationJournal(root);

    expect(() => beginInstallationUpdate(root, [move("@acme/b")])).toThrow(/installation is unsafe/);
    expect(installationJournal(root)).toEqual(before);
  });

  it("binds a recorded outcome to the transaction that wrote it (A3)", () => {
    const id = beginInstallationUpdate(root, [move("@acme/a")]);
    recordUpdateResult(root, "updated", undefined, "another");

    const result = JSON.parse(fs.readFileSync(path.join(root, "installation-result.json"), "utf-8")) as { id: string };
    expect(result.id).toBe("another");
    expect(installationJournal(root)?.id).toBe(id);
  });

  it("does not finish a journal a different transaction owns (A3)", () => {
    const id = beginInstallationUpdate(root, [move("@acme/a")]);

    finishInstallationUpdate(root, "another" as never);
    expect(installationJournal(root)).toBeDefined();
    expect(installationJournal(root)?.id).toBe(id);
  });

  it("does not read another transaction's result as this one's (A3)", async () => {
    beginInstallationUpdate(root, [move("@acme/a")]);
    fs.writeFileSync(path.join(root, "installation-result.json"), JSON.stringify({ id: "another", at: new Date().toISOString(), outcome: "clean" }));
    markDaemonUpdate(root, "oncall");

    await expect(settleDaemonUpdate(root, "oncall", async () => 0))
      .rejects.toThrow(/installation is unsafe/);
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
  });

  it("does not settle an update interrupted before it published on the last one's success (A3)", async () => {
    // The previous transaction succeeded and said so; this one was killed
    // before it could publish anything of its own.
    fs.writeFileSync(
      path.join(root, "installation-result.json"),
      JSON.stringify({ id: "earlier", at: new Date().toISOString(), outcome: "updated" }),
    );
    markDaemonUpdate(root, "oncall");

    await expect(settleDaemonUpdate(root, "oncall", async () => 0))
      .rejects.toThrow(/installation is unsafe/);
    expect(hasDaemonUpdate(root, "oncall")).toBe(true);
    expect(unsafeInstallation(root)?.reason).toBe("the update's outcome does not belong to the installation it left");
  });

  it("keeps a journal another transaction wrote after its child exited (A3)", async () => {
    markDaemonUpdate(root, "oncall");
    expect(takeDaemonUpdate(root, "oncall")).toBe(true);

    await settleClaimedDaemonUpdate(root, "oncall", async (transaction: string) => {
      recordUpdateResult(root, "updated", undefined, transaction);
      // A competing updater took the boundary the moment this child released
      // it, and is moving packages now.
      beginInstallationUpdate(root, [move("@acme/other")], "another");
      return 0;
    });

    expect(installationJournal(root)?.id).toBe("another");
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
  });

  it("keeps another transaction's unsafe record when this one settles (A3)", async () => {
    beginInstallationUpdate(root, [move("@acme/other")], "another");
    recordUnsafeInstallation(root, "a rollback failed", "another");
    const before = unsafeInstallation(root);
    markDaemonUpdate(root, "oncall");

    await settleClaimedDaemonUpdate(root, "oncall", async (transaction: string) => {
      recordUpdateResult(root, "updated", undefined, transaction);
      return 0;
    });

    expect(unsafeInstallation(root)).toEqual(before);
    expect(installationJournal(root)?.id).toBe("another");
  });
});

describe("a daemon start after a failed scheduled update", () => {
  let home: string;
  const cli = path.resolve(import.meta.dirname, "../dist/index.js");

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-start-after-update-"));
  });

  afterEach(async () => {
    const record = daemon();
    if (record) {
      try {
        process.kill(record.pid, "SIGTERM");
      } catch {
        // Already gone.
      }
      await untilDead(record.pid);
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  function writeConfig(oncallWorkflow: string, defaultWorkflow = "oncall"): void {
    fs.writeFileSync(
      path.join(home, "config.yaml"),
      [
        "workflows:",
        "  oncall:",
        `    workflow: "${oncallWorkflow}"`,
        "  work:",
        '    workflow: "@acme/missing"',
        `defaultWorkflow: ${defaultWorkflow}`,
        "",
      ].join("\n"),
    );
  }

  async function untilDead(pid: number | undefined): Promise<void> {
    if (pid === undefined) return;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  function run(...args: string[]) {
    return spawnSync(process.execPath, [cli, ...args], {
      cwd: home,
      env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
      encoding: "utf-8",
      timeout: 120_000,
      input: "",
    });
  }

  function daemon(): { pid: number; workflow: string } | undefined {
    try {
      return JSON.parse(fs.readFileSync(path.join(home, "daemon.pid"), "utf-8")) as { pid: number; workflow: string };
    } catch {
      return undefined;
    }
  }

  it("starts after a clean rollback with a new pid, loading the edited setting (A5)", async () => {
    writeConfig("@acme/missing");
    fs.mkdirSync(path.join(home, "workflows", "work"), { recursive: true });
    fs.writeFileSync(path.join(home, "workflows", "work", "auto-update-daemon"), "due\n");

    const first = run("start");
    expect(first.status).toBe(0);
    expect(`${first.stdout}${first.stderr}`).toContain("the scheduled update for work failed (exit 1)");
    const firstRecord = daemon();
    expect(firstRecord?.workflow).toBe("oncall");
    // The mounted loop cannot start without its plugins; wait for it, so this
    // is an ordinary restart rather than a second profile starting beside it.
    await untilDead(firstRecord?.pid);

    // The edited setting is the workflow path the next start must mount.
    writeConfig("@acme/edited");
    fs.writeFileSync(path.join(home, "daemon.log"), "");
    const second = run("start");
    expect(second.status).toBe(0);
    // The failed update was dropped, not retried by the ordinary restart.
    expect(`${second.stdout}${second.stderr}`).not.toContain("the scheduled update for work failed");
    const secondRecord = daemon();
    expect(secondRecord?.workflow).toBe("oncall");
    expect(secondRecord?.pid).not.toBe(firstRecord?.pid);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (fs.readFileSync(path.join(home, "daemon.log"), "utf-8").includes("@acme/edited")) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(fs.readFileSync(path.join(home, "daemon.log"), "utf-8")).toContain("@acme/edited");
  }, 180_000);

  it("refuses a start while an update holds the installation, then starts after it (A6)", () => {
    writeConfig("oncall");
    fs.writeFileSync(path.join(home, "daemon.pid.lock"), `${JSON.stringify({ pid: process.pid, stamp: "live" })}\n`);

    const blocked = run("start");
    expect(blocked.status).toBe(1);
    expect(`${blocked.stdout}${blocked.stderr}`).toContain("amy update is running");
    expect(fs.existsSync(path.join(home, "daemon.pid"))).toBe(false);

    fs.rmSync(path.join(home, "daemon.pid.lock"));
    const started = run("start");
    expect(started.status).toBe(0);
    expect(daemon()?.pid).toBeGreaterThan(0);
  }, 180_000);
});

describe("a healthy profile after a sibling's recoverable failure", () => {
  let home: string;
  const repo = path.resolve(import.meta.dirname, "../../..");
  const cli = path.resolve(import.meta.dirname, "../dist/index.js");

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-healthy-start-"));
    fs.mkdirSync(path.join(home, "plugins", "node_modules"), { recursive: true });
    fs.symlinkSync(
      path.join(repo, "node_modules", "@amykit"),
      path.join(home, "plugins", "node_modules", "@amykit"),
      process.platform === "win32" ? "junction" : "dir",
    );
  });

  afterEach(async () => {
    const record = daemon();
    if (record) {
      try {
        process.kill(record.pid, "SIGTERM");
      } catch {
        // Already gone.
      }
      for (let attempt = 0; attempt < 100; attempt += 1) {
        try { process.kill(record.pid, 0); } catch { break; }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  function daemon(): { pid: number; workflow: string } | undefined {
    try {
      return JSON.parse(fs.readFileSync(path.join(home, "daemon.pid"), "utf-8")) as { pid: number; workflow: string };
    } catch {
      return undefined;
    }
  }

  function writeConfig(autoUpdate: string): void {
    fs.writeFileSync(path.join(home, "config.yaml"), [
      "workflows:",
      "  oncall:",
      '    workflow: "@amykit/workflow-note-to-plan"',
      "    settings:",
      "      repos: [acme/amy]",
      "      check:",
      "        default: [\"sf check\"]",
      "    plugins:",
      '      - "@amykit/plugin-file-queue"',
      '      - "@amykit/plugin-file-store"',
      '      - "@amykit/plugin-file-notes"',
      '      - "@amykit/plugin-notify-inbox"',
      '      - "@amykit/plugin-notify-fanout"',
      '      - "@amykit/plugin-serial-engine"',
      '      - "@amykit/plugin-file-worktree"',
      '      - "@amykit/plugin-github"',
      '      - "@amykit/plugin-claude"',
      '      - "@amykit/plugin-agent-relay"',
      '      - "@amykit/plugin-plan-check"',
      '      - "@amykit/workflow-note-to-plan"',
      "  work:",
      '    workflow: "@acme/missing"',
      "plugins:",
      '  "@amykit/plugin-file-worktree":',
      "    repos: [acme/amy]",
      `    workspaceRoot: ${JSON.stringify(path.join(home, "checkouts"))}`,
      autoUpdate,
      "defaultWorkflow: oncall",
      "",
    ].join("\n"));
  }

  function run(...args: string[]) {
    return spawnSync(process.execPath, [cli, ...args], {
      cwd: home,
      env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
      encoding: "utf-8",
      timeout: 180_000,
      input: "",
    });
  }

  async function mounted(): Promise<boolean> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const log = fs.existsSync(path.join(home, "daemon.log")) ? fs.readFileSync(path.join(home, "daemon.log"), "utf-8") : "";
      if (log.includes("loop up as pid")) return true;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return false;
  }

  it("mounts after the failure, does not retry it on an ordinary restart, and still runs the next scheduled update (A5)", async () => {
    writeConfig("autoUpdate:\n  enabled: false");
    fs.mkdirSync(path.join(home, "workflows", "work"), { recursive: true });
    fs.writeFileSync(path.join(home, "workflows", "work", "auto-update-daemon"), "due\n");

    const first = run("start");
    expect(first.status).toBe(0);
    expect(`${first.stdout}${first.stderr}`).toContain("the scheduled update for work failed (exit 1)");
    expect(await mounted()).toBe(true);
    const firstRecord = daemon();
    expect(firstRecord?.workflow).toBe("oncall");
    expect(fs.existsSync(path.join(home, "workflows", "work", "auto-update-daemon"))).toBe(false);

    // An ordinary restart has nothing to retry; the daemon mounts again.
    expect(run("--workflow", "oncall", "stop").status).toBe(0);
    fs.writeFileSync(path.join(home, "daemon.log"), "");
    const second = run("start");
    expect(second.status).toBe(0);
    expect(`${second.stdout}${second.stderr}`).not.toContain("the scheduled update for work failed");
    expect(await mounted()).toBe(true);
    expect(daemon()?.pid).not.toBe(firstRecord?.pid);

    // The next genuinely scheduled attempt is its own due, and still runs.
    writeConfig("autoUpdate:\n  enabled: true\n  everyRuns: 1\n  timing: before");
    expect(run("--workflow", "oncall", "stop").status).toBe(0);
    fs.writeFileSync(path.join(home, "daemon.log"), "");
    const third = run("start");
    expect(third.status).toBe(0);
    expect(`${third.stdout}${third.stderr}`).toContain("the scheduled update failed (exit 1)");
  }, 300_000);
});

describe("the one pending update request", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-pending-"));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const move = (name: string) => ({ name, have: "1.0.0", root: "plugins" as const });
  const deps = () => ({
    mountProfiles: async () => ({ ok: true as const }),
    skillsInto: () => ["amy: 7 skill(s) rewritten"],
  });

  it("recoverable_update_does_not_hold_daemon", async () => {
    const { updateCommand } = await import("../src/index.js");
    const { claimDaemonBoundary } = await import("../src/daemon.js");
    const { UPDATE_BUSY } = await import("../src/auto-update.js");
    fs.writeFileSync(path.join(root, "config.yaml"), 'workflows:\n  oncall:\n    workflow: "@acme/missing"\ndefaultWorkflow: oncall\n');
    markPendingUpdate(root);

    // A contender that cannot take the boundary does not attempt, does not
    // poison the installation, and does not consume the request.
    const release = claimDaemonBoundary(path.join(root, "daemon.pid"));
    expect(release).toBeDefined();
    try {
      expect(await updateCommand(root, new ScriptedRunner(), undefined, false, deps())).toBe(UPDATE_BUSY);
    } finally {
      release?.();
    }
    expect(incompleteInstallation(root)).toBeUndefined();
    expect(hasPendingUpdate(root)).toBe(true);

    // The owner's attempt is consumed once, whether it succeeded or rolled
    // back cleanly, and a restart does not retry it.
    const claim = takePendingUpdate(root);
    expect(claim).toBeDefined();
    finishPendingUpdate(root, claim!);
    expect(hasPendingUpdate(root)).toBe(false);
    expect(takePendingUpdate(root)).toBeUndefined();

    // The next schedule is its own request.
    markPendingUpdate(root);
    expect(hasPendingUpdate(root)).toBe(true);
  }, 60_000);

  it("coalesce_legacy_update_due", () => {
    // What an older amy left: a due per profile, and one already claimed.
    markDaemonUpdate(root, "oncall");
    markDaemonUpdate(root, "work");
    const claimed = path.join(root, "workflows", "work", "auto-update-daemon.claimed");
    fs.writeFileSync(claimed, `${JSON.stringify({ pid: process.pid, stamp: "live" })}\n`);

    coalescePendingUpdate(root);

    expect(hasPendingUpdate(root)).toBe(true);
    expect(hasDaemonUpdate(root, "oncall")).toBe(false);
    // A claim a live owner still holds is not stolen.
    expect(fs.existsSync(claimed)).toBe(true);

    // Coalescing again changes nothing.
    coalescePendingUpdate(root);
    expect(hasPendingUpdate(root)).toBe(true);
  });
});

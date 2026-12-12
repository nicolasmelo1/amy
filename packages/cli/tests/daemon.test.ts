import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DeadlineExceeded } from "@amykit/core";
import { claimDaemonBoundary, claimExitedDaemon, clearDaemon, readDaemon, runLoop, running, runningForWorkflow, writeDaemon } from "../src/daemon.js";

describe("the loop that is running", () => {
  let home: string;
  let file: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-daemon-"));
    file = path.join(home, "daemon.pid");
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const record = (pid: number, workflow = "oncall") => ({ pid, workflow, startedAt: "2026-09-05T00:00:00.000Z" });

  it("is nothing when nothing was ever written", () => {
    expect(running(file)).toBeUndefined();
    expect(readDaemon(file)).toBeUndefined();
  });

  it("is what was written, while that process is alive", () => {
    writeDaemon(file, record(process.pid));

    expect(running(file)).toMatchObject({ pid: process.pid, workflow: "oncall" });
  });

  it("does not treat another workflow's live legacy record as its own", () => {
    writeDaemon(file, record(process.pid, "other"));

    expect(runningForWorkflow(file, "selected")).toBeUndefined();
    expect(runningForWorkflow(file, "other")).toMatchObject({ pid: process.pid, workflow: "other" });
  });

  it("keeps a live shared record visible before another profile can publish", () => {
    writeDaemon(file, record(process.pid, "other"));

    expect(running(file)).toMatchObject({ pid: process.pid, workflow: "other" });
  });

  it("is nothing when the process it names is gone", () => {
    // What a reboot leaves behind. A second `amy start` has to be able to
    // tell this from a loop that is genuinely up.
    writeDaemon(file, record(0x7fffffff));

    expect(running(file)).toBeUndefined();
  });

  it("clears the file it found to be stale, so the next start just works", () => {
    writeDaemon(file, record(0x7fffffff));
    running(file);

    expect(fs.existsSync(file)).toBe(false);
  });

  it("survives a file that will not parse", () => {
    fs.writeFileSync(file, "not json", "utf-8");

    expect(readDaemon(file)).toBeUndefined();
  });

  it("clears on request", () => {
    writeDaemon(file, record(process.pid));
    clearDaemon(file);

    expect(fs.existsSync(file)).toBe(false);
  });

  it("lets one reaper claim an exited daemon exactly once", () => {
    writeDaemon(file, record(0x7fffffff));

    expect(claimExitedDaemon(file, 0x7fffffff)).toMatchObject({ workflow: "oncall" });
    expect(claimExitedDaemon(file, 0x7fffffff)).toBeUndefined();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("makes startup and update mutually exclusive until the owner releases it", () => {
    const release = claimDaemonBoundary(file);
    expect(release).toBeTypeOf("function");
    expect(claimDaemonBoundary(file)).toBeUndefined();

    release?.();
    const next = claimDaemonBoundary(file);
    expect(next).toBeTypeOf("function");
    next?.();
  });

  it("takes over a boundary an earlier version left for a dead pid, and leaves one still being written", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.lock`, "2147483647\n");
    const release = claimDaemonBoundary(file);
    expect(release).toBeTypeOf("function");
    release?.();

    // An earlier version opened the lock and had not written its pid yet.
    fs.writeFileSync(`${file}.lock`, "");
    expect(claimDaemonBoundary(file)).toBeUndefined();
  });
});

describe("the loop, when what it mounted changes", () => {
  it("remounts after the tick in progress and never during one", async () => {
    const said: string[] = [];
    let changed = false;
    let turns = 0;
    let inTurn = false;

    await runLoop({
      idleMs: 1,
      stopping: () => turns >= 3,
      paused: () => false,
      turn: async () => {
        inTurn = true;
        turns += 1;
        said.push(`tick ${turns} starts`);
        // A file in the fork is saved while this tick is still running.
        if (turns === 1) changed = true;
        await new Promise((resolve) => setTimeout(resolve, 5));
        said.push(`tick ${turns} ends`);
        inTurn = false;
        return { idle: false };
      },
      changed: () => changed,
      remount: async () => {
        expect(inTurn).toBe(false);
        changed = false;
        said.push("remount");
      },
      sleep: async () => {},
    });

    expect(said).toEqual(["tick 1 starts", "tick 1 ends", "remount", "tick 2 starts", "tick 2 ends", "tick 3 starts", "tick 3 ends"]);
  });

  it("stops after a remount that replaced it, before another tick", async () => {
    let stopping = false;
    let turns = 0;

    await runLoop({
      idleMs: 1,
      stopping: () => stopping,
      paused: () => false,
      turn: async () => {
        turns += 1;
        return { idle: true };
      },
      changed: () => true,
      remount: async () => {
        stopping = true;
      },
      sleep: async () => {},
    });

    expect(turns).toBe(0);
  });

  it("treats a tracker's deadline as one failed pass, not the end of the loop", async () => {
    let turns = 0;
    const slept: number[] = [];
    const reported: string[] = [];
    const said = console.error;
    console.error = (line: string) => reported.push(line);

    try {
      await runLoop({
        idleMs: 25,
        stopping: () => turns >= 2,
        paused: () => false,
        turn: async () => {
          turns += 1;
          if (turns === 1) throw new DeadlineExceeded("api.linear.test", 300);
          return { idle: true };
        },
        changed: () => false,
        remount: async () => {},
        sleep: async (ms) => {
          slept.push(ms);
        },
      });
    } finally {
      console.error = said;
    }

    // It waited its idle interval and looked again.
    expect(turns).toBe(2);
    expect(slept).toEqual([25, 25]);
    expect(reported).toEqual(["pass failed: api.linear.test did not answer within 300 ms"]);
  });

  it("lets an unrelated failure out of the loop", async () => {
    const broken = new Error("a defect of its own");

    await expect(
      runLoop({
        idleMs: 1,
        stopping: () => false,
        paused: () => false,
        turn: async () => {
          throw broken;
        },
        changed: () => false,
        remount: async () => {},
        sleep: async () => {},
      }),
    ).rejects.toBe(broken);
  });
});

describe("stopping every background workflow", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-stop-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  /** A process that outlives SIGTERM only if nobody sends one. */
  function sleeper() {
    return spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  }

  const alive = (pid: number | undefined): boolean => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  const untilDead = async (pid: number): Promise<void> => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (!alive(pid)) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`pid ${pid} did not exit`);
  };

  const profile = (name: string) => ({
    name,
    workflow: `@acme/workflow-${name}`,
    plugins: [],
    takesNotes: false,
    takesTasks: false,
    settings: {},
  });

  it("ends a non-default workflow as well as the default, asking each supervisor first (A7)", async () => {
    const oncall = sleeper();
    const work = sleeper();
    const asked: string[] = [];
    try {
      const { stopBackgroundWorkflows } = await import("../src/index.js");
      const ended = await stopBackgroundWorkflows({
        profiles: [profile("oncall"), profile("work")],
        running: (one) => ({
          file: path.join(home, `${one.name}.pid`),
          record: { pid: one.name === "oncall" ? oncall.pid! : work.pid!, workflow: one.name, startedAt: "2026-09-05T00:00:00.000Z" },
        }),
        // The supervisor registration goes first, so the loop that exits is
        // not started again; the default profile has none.
        unsupervise: async (one) => {
          asked.push(one.name);
          return one.name === "work" ? "launchd" : undefined;
        },
        kill: (pid) => process.kill(pid, "SIGTERM"),
        wait: untilDead,
        hasUpdate: () => false,
        clear: () => undefined,
      });

      expect(asked).toEqual(["oncall", "work"]);
      expect(ended).toEqual([`oncall: pid ${oncall.pid}`, `work: pid ${work.pid}`]);
      expect(alive(oncall.pid)).toBe(false);
      expect(alive(work.pid)).toBe(false);
    } finally {
      for (const child of [oncall, work]) if (alive(child.pid)) child.kill("SIGKILL");
    }
  });

  it("ends only the profile a workflow-qualified stop names (A8)", async () => {
    const oncall = sleeper();
    const work = sleeper();
    const asked: string[] = [];
    try {
      const { stopBackgroundWorkflows } = await import("../src/index.js");
      const ended = await stopBackgroundWorkflows({
        profiles: [profile("work")],
        running: (one) => ({
          file: path.join(home, `${one.name}.pid`),
          record: { pid: work.pid!, workflow: one.name, startedAt: "2026-09-05T00:00:00.000Z" },
        }),
        unsupervise: async (one) => {
          asked.push(one.name);
          return "launchd";
        },
        kill: (pid) => process.kill(pid, "SIGTERM"),
        wait: untilDead,
        hasUpdate: () => false,
        clear: () => undefined,
      });

      expect(asked).toEqual(["work"]);
      expect(ended).toEqual([`work: pid ${work.pid}`]);
      expect(alive(work.pid)).toBe(false);
      expect(alive(oncall.pid)).toBe(true);
    } finally {
      for (const child of [oncall, work]) if (alive(child.pid)) child.kill("SIGKILL");
    }
  });

  it("keeps the --all handbrake with the explicit flag, and only there (A8)", async () => {
    const config = path.join(home, "config.yaml");
    fs.writeFileSync(config, 'workflows:\n  oncall:\n    workflow: "@acme/missing"\ndefaultWorkflow: oncall\n');
    const cli = path.resolve(import.meta.dirname, "../dist/index.js");
    const env = { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" };

    const stopped = spawnSync(process.execPath, [cli, "stop"], { env, encoding: "utf-8", timeout: 120_000 });
    expect(stopped.status).toBe(0);
    expect(fs.existsSync(path.join(home, "PAUSED"))).toBe(false);

    const all = spawnSync(process.execPath, [cli, "stop", "--all"], { env, encoding: "utf-8", timeout: 120_000 });
    expect(all.status).toBe(0);
    expect(fs.existsSync(path.join(home, "PAUSED"))).toBe(true);

    const started = spawnSync(process.execPath, [cli, "start"], { env, encoding: "utf-8", timeout: 120_000 });
    expect(`${started.stdout}${started.stderr}`).toContain("released the handbrake");
  });
});

describe("a supervisor that respawns", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-respawn-"));
  });

  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const alive = (pid: number | undefined): boolean => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  const untilDead = async (pid: number): Promise<void> => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (!alive(pid)) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`pid ${pid} did not exit`);
  };

  const profile = (name: string) => ({
    name,
    workflow: `@acme/workflow-${name}`,
    plugins: [],
    takesNotes: false,
    takesTasks: false,
    settings: {},
  });

  it("removes the registration before the signal, so the loop is not started again (A7)", async () => {
    const registration = path.join(home, "registration");
    const respawned = path.join(home, "respawned.log");
    const loop = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    fs.writeFileSync(registration, String(loop.pid));
    // A supervisor in miniature: while the registration is there, a dead loop
    // is started again. It is the ordering the stop command must break.
    const supervisor = spawn(process.execPath, ["-e", `
      const fs = require("fs");
      const { spawn } = require("child_process");
      const [registration, log] = process.argv.slice(1);
      (async () => {
        for (let i = 0; i < 100; i += 1) {
          if (!fs.existsSync(registration)) return;
          const pid = Number(fs.readFileSync(registration, "utf8"));
          let up = true;
          try { process.kill(pid, 0); } catch { up = false; }
          if (!up) {
            const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
            child.unref();
            fs.appendFileSync(log, String(child.pid) + "\\n");
            fs.writeFileSync(registration, String(child.pid));
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      })();
    `, registration, respawned], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => supervisor.once("exit", (code) => resolve(code)));

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const { stopBackgroundWorkflows } = await import("../src/index.js");
      const ended = await stopBackgroundWorkflows({
        profiles: [profile("work")],
        running: () => ({
          file: path.join(home, "work.pid"),
          record: { pid: loop.pid!, workflow: "work", startedAt: "2026-09-05T00:00:00.000Z" },
        }),
        unsupervise: async () => {
          // The registration goes first; that is what makes the signal final.
          fs.rmSync(registration, { force: true });
          return "launchd";
        },
        kill: (pid) => process.kill(pid, "SIGTERM"),
        wait: untilDead,
        hasUpdate: () => false,
        clear: () => undefined,
      });

      expect(ended).toEqual([`work: pid ${loop.pid}`]);
      expect(alive(loop.pid)).toBe(false);
      expect(await exited).toBe(0);
      expect(fs.existsSync(respawned)).toBe(false);
    } finally {
      if (alive(loop.pid)) loop.kill("SIGKILL");
      supervisor.kill("SIGKILL");
    }
  }, 60_000);
});

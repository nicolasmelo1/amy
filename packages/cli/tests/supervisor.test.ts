import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { ChatMessage, CommandResult, CommandRunner, Conversation, EventLog, NodeCommandRunner, answerTheChat } from "@amykit/core";

import { loadConfig } from "../src/config.js";
import { supervisorCheck } from "../src/doctor.js";
import { profileConfig, profilePaths } from "../src/paths.js";
import { resolveProfile } from "../src/profiles.js";
import { LoopSpec, MachineFacts, findSupervisor, labelFor } from "../src/supervisor/index.js";

import { launchd, plistOf } from "../src/supervisor/launchd.js";
import { unitOf } from "../src/supervisor/systemd.js";
import { launcherOf, taskOf } from "../src/supervisor/windows.js";
import { CHAT_COMMANDS, chatAct } from "../src/chat-action.js";

/** A log and a place that record nothing: this is about the loop a restart hands back. */
const silentLog: EventLog = { append: () => {}, read: () => [] };
const noRepository: CommandRunner = { run: async (): Promise<CommandResult> => ({ ok: false, exitCode: 128, stdout: "", stderr: "not a git repository" }) };

/** A machine whose commands answer from a script, by command and first arguments. */
function machineWith(platform: NodeJS.Platform, answers: Record<string, Partial<CommandResult>>, extra: Partial<MachineFacts> = {}): MachineFacts {
  const runner: CommandRunner = {
    run: async (command, args) => {
      const key = Object.keys(answers).find((one) => `${command} ${args.join(" ")}`.startsWith(one));
      return { ok: true, exitCode: 0, stdout: "", stderr: "", ...(key ? answers[key] : {}) };
    },
  };
  return { platform, runner, home: "/home/ada", user: "ada", uid: 1000, env: {}, ...extra };
}

const SPEC: LoopSpec = {
  label: "amy.billing.0a1b2c3d",
  description: "amy, driving billing",
  program: "/usr/local/bin/node",
  args: ["/opt/amy/index.js", "--workflow", "billing", "daemon", "--supervised", "--every", "60", "--log", "/state/daemon.log"],
  env: { AMY_HOME: "/state", PATH: "/usr/bin:/bin", HOME: "/home/ada" },
  workingDirectory: "/state",
  log: "/state/daemon.log",
  directory: "/state/supervisor",
};

describe("one supervisor contract, chosen by platform (A15)", () => {
  it("names launchd on macOS, in the GUI session where there is one", async () => {
    const found = await findSupervisor(machineWith("darwin", {}));
    expect(found).toMatchObject({ ok: true, supervisor: { name: "launchd" }, detail: "launchd (gui/1000), which starts the loop again when it stops" });
    expect(supervisorCheck(found)).toEqual({ label: "supervisor", ok: true, detail: "launchd (gui/1000), which starts the loop again when it stops" });
  });

  it("falls back to the background session over ssh", async () => {
    const found = await findSupervisor(machineWith("darwin", { "launchctl print gui/1000": { ok: false, exitCode: 113 } }));
    expect(found).toMatchObject({ ok: true, detail: expect.stringContaining("launchd (user/1000)") });
  });

  it("names systemd on Linux when the person lingers", async () => {
    const found = await findSupervisor(machineWith("linux", { "systemctl --user is-system-running": { stdout: "running\n" }, "loginctl show-user ada": { stdout: "Linger=yes\n" } }));
    expect(supervisorCheck(found)).toEqual({ label: "supervisor", ok: true, detail: "systemd --user, lingering on, which starts the loop again when it stops and at boot" });
  });

  it("refuses a Linux user with lingering off", async () => {
    const found = await findSupervisor(machineWith("linux", { "systemctl --user is-system-running": { stdout: "degraded\n", ok: false, exitCode: 1 }, "loginctl show-user ada": { stdout: "Linger=no\n" } }));
    expect(supervisorCheck(found)).toEqual({
      label: "supervisor",
      ok: false,
      detail: "systemd --user, but lingering is off for ada: the loop stops at logout and nothing starts it at boot; run `loginctl enable-linger ada`",
    });
  });

  it("names Task Scheduler on Windows", async () => {
    const found = await findSupervisor(machineWith("win32", {}));
    expect(found).toMatchObject({ ok: true, supervisor: { name: "task-scheduler" } });
  });

  it("says so when there is none, and that nothing brings a dead loop back", async () => {
    const wsl = await findSupervisor(machineWith("linux", { "systemctl --user is-system-running": { ok: false, exitCode: 1, stdout: "offline\n", stderr: "System has not been booted with systemd as init system (PID 1). Can't operate." } }, { procVersion: "Linux version 5.15.153.1-microsoft-standard-WSL2" }));
    expect(wsl).toEqual({ ok: false, why: "systemd --user is not working here (WSL without systemd): System has not been booted with systemd as init system (PID 1). Can't operate." });
    expect(supervisorCheck(wsl)).toEqual({ label: "supervisor", ok: true, detail: expect.stringMatching(/^none — systemd --user is not working here .*; amy start runs the loop detached, and nothing brings it back if it stops$/) });
    expect(await findSupervisor(machineWith("darwin", {}, { env: { AMY_SUPERVISOR: "none" } }))).toEqual({ ok: false, why: "AMY_SUPERVISOR=none says this machine has none" });
    expect(await findSupervisor(machineWith("aix", {}))).toEqual({ ok: false, why: "amy knows no supervisor on aix" });
  });

  it("labels a loop by its state directory and workflow, in characters every supervisor takes", () => {
    expect(labelFor("/state", "billing brief")).toMatch(/^amy\.billing_brief\.[0-9a-f]{8}$/);
    expect(labelFor("/state", "billing")).not.toBe(labelFor("/other", "billing"));
    expect(labelFor("/state", "billing prod")).not.toBe(labelFor("/state", "billing_prod"));
  });
});

describe("what each supervisor is handed", () => {
  it("removes a launchd plist before bootout can terminate the stopping child", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-launchd-stop-"));
    const label = "amy.billing.0a1b2c3d";
    const plist = path.join(home, "Library", "LaunchAgents", `${label}.plist`);
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    fs.writeFileSync(plist, "installed");
    let existedAtBootout = true;
    const supervisor = launchd(machineWith("darwin", {
      "launchctl bootout": { ok: true },
    }, {
      home,
      runner: { run: async (command: string, args: readonly string[]) => {
        if (command === "launchctl" && args[0] === "bootout") existedAtBootout = fs.existsSync(plist);
        return { ok: true, exitCode: 0, stdout: "", stderr: "" };
      } },
    }));

    await supervisor.stop(label);

    expect(existedAtBootout).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("keeps a launchd agent alive only when it did not exit cleanly, throttled, at load", () => {
    const plist = plistOf({ ...SPEC, env: { ...SPEC.env, NOTE: "a & b" } });
    expect(plist).toContain("<key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key><false/>");
    expect(plist).toContain("<key>RunAtLoad</key><true/>");
    expect(plist).toContain("<key>ThrottleInterval</key><integer>30</integer>");
    expect(plist).toContain("<string>--supervised</string>");
    expect(plist).toContain("<key>NOTE</key><string>a &amp; b</string>");
  });

  it("hands a refused bootstrap back with the label launchd refused (A7)", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-launchd-refused-"));
    const supervisor = launchd(machineWith("darwin", {
      "launchctl bootstrap": { ok: false, exitCode: 1, stderr: "Bootstrap failed: 5: Input/output error" },
    }, { home }));

    await expect(supervisor.start(SPEC))
      .rejects.toThrow(/launchctl bootstrap gui\/1000 refused amy\.billing\.0a1b2c3d: Bootstrap failed: 5: Input\/output error/);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("hands the process type to launchd alone, leaving the systemd unit and the Windows task as they were (A5)", () => {
    const standard: LoopSpec = { ...SPEC, macOSProcessType: "Standard" };
    expect(plistOf(SPEC)).toContain("<key>ProcessType</key><string>Background</string>");
    expect(plistOf(standard)).toContain("<key>ProcessType</key><string>Standard</string>");
    expect(unitOf(standard)).toBe(unitOf(SPEC));
    expect(taskOf(standard, "DESK\\ada", "C:\\state\\supervisor\\amy.billing.0a1b2c3d.vbs"))
      .toBe(taskOf(SPEC, "DESK\\ada", "C:\\state\\supervisor\\amy.billing.0a1b2c3d.vbs"));
    expect(launcherOf(standard)).toBe(launcherOf(SPEC));
  });

  it("restarts a systemd unit on failure, quoting what systemd would expand", () => {
    const unit = unitOf({ ...SPEC, args: [...SPEC.args, "50%", "$HOME"] });
    expect(unit).toContain("Restart=on-failure");
    // No start limit, which would leave the loop stopped until somebody reset it.
    expect(unit).toContain("StartLimitIntervalSec=0");
    expect(unit).toContain('ExecStart="/usr/local/bin/node" "/opt/amy/index.js"');
    expect(unit).toContain('"50%%" "$$HOME"');
    // Environment= expands no variables, so a dollar there is kept as written.
    expect(unitOf({ ...SPEC, env: { AMY_HOME: "/tmp/$amy/50%" } })).toContain('Environment="AMY_HOME=/tmp/$amy/50%%"');
    expect(unit).toContain('Environment="AMY_HOME=/state"');
    expect(unit).toContain("WorkingDirectory=/state\n");
    expect(unit).toContain("WantedBy=default.target");
  });

  it("starts a Windows task at logon with no elevation, restarted on failure a counted number of times, through a console-less launcher (A16)", () => {
    const task = taskOf(SPEC, "DESK\\ada", "C:\\state\\supervisor\\amy.billing.0a1b2c3d.vbs");
    expect(task).toContain("<LogonTrigger><Enabled>true</Enabled><UserId>DESK\\ada</UserId><Delay>PT30S</Delay></LogonTrigger>");
    expect(task).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    expect(task).toContain("<RestartOnFailure><Interval>PT1M</Interval><Count>255</Count></RestartOnFailure>");
    expect(task).toContain("<Command>wscript.exe</Command><Arguments>&quot;C:\\state\\supervisor\\amy.billing.0a1b2c3d.vbs&quot;</Arguments>");
    const launcher = launcherOf(SPEC);
    expect(launcher).toContain('environment("AMY_HOME") = "/state"');
    expect(launcher).toContain('code = shell.Run("""/usr/local/bin/node"" ""/opt/amy/index.js"" ""--workflow""');
    expect(launcher).toContain(", 0, True)");
    expect(launcher).toContain("  If code = 0 Then Exit Do");
    expect(launcher).toContain("  If failures >= 255 Then Exit Do");
    expect(launcher).toContain(`stopped = "${path.join("/state/supervisor", "amy.billing.0a1b2c3d.stopped")}"`);
    // Asked again after the pause, so a stop said while it waits is heard before another start.
    expect(launcher).toMatch(/WScript\.Sleep 5000\r\n {2}If files\.FileExists\(stopped\) Then Exit Do/);
    expect(launcher).toContain("  If files.FileExists(stopped) Then Exit Do");
    expect(launcher).toContain("WScript.Quit code");
  });
});

describe("a stop deregisters before it stops", () => {
  it("on systemd, disables and removes the unit before stopping it, which may end the stopper itself", async () => {
    const calls: string[] = [];
    const machine = { ...machineWith("linux", {}), home: fs.mkdtempSync(path.join(os.tmpdir(), "amy-systemd-")) };
    const runner: CommandRunner = { run: async (command, args) => (calls.push(`${command} ${args.join(" ")}`), { ok: true, exitCode: 0, stdout: "", stderr: "" }) };
    const { systemd } = await import("../src/supervisor/systemd.js");

    await systemd({ ...machine, runner }).stop("amy.billing.0a1b2c3d");

    expect(calls).toEqual([
      "systemctl --user disable amy.billing.0a1b2c3d.service",
      "systemctl --user daemon-reload",
      "systemctl --user stop amy.billing.0a1b2c3d.service",
      "systemctl --user reset-failed amy.billing.0a1b2c3d.service",
    ]);
  });
});

describe("with no working systemd, a restart is refused and the chat still answers (A17)", () => {
  it("refuses /action restart naming why, keeping the loop's pid, and answers the next ask", async () => {
    const found = await findSupervisor(machineWith("linux", { "systemctl --user is-system-running": { ok: false, exitCode: 1, stdout: "offline\n", stderr: "Failed to connect to bus: No medium found" } }));
    expect(found.ok).toBe(false);
    const exits: string[] = [];
    const ran: string[][] = [];
    const said: string[] = [];
    const pending: ChatMessage[] = [];
    const conversation: Conversation = {
      known: async () => undefined, open: async () => ({ id: "x" }), post: async () => "x", replies: async () => [],
      chat: async () => [...pending],
      settle: async (id) => void pending.splice(pending.findIndex((one) => one.id === id), 1),
      say: async (_place, text) => {
        said.push(text);
        return String(said.length);
      },
    };
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-no-systemd-"));
    const act = chatAct({
      runner: { run: async (_command, args) => (ran.push([...args]), { ok: true, exitCode: 0, stdout: "", stderr: "" }) },
      amy: ["node", "/amy.js"], workflow: "billing", config: path.join(home, "config.yaml"), restartMarker: path.join(home, "restart.json"),
      unsupervised: found.ok ? undefined : found.why,
      pid: 4242,
      exit: async (how) => void exits.push(how),
    });
    const answers = ["```amy\nrestart\n```", "Nothing is waiting on you."];
    const desk = { conversation, harnesses: new Map([["claude", { name: "claude", ask: async () => ({ text: answers.shift()!, run: { outcome: "completed" } as never }) }]]), cwd: home, log: silentLog, runner: noRepository, directory: path.join(home, "chat"), commands: CHAT_COMMANDS, act };

    pending.push({ id: "1", at: "2026-11-09T10:00:00.000Z", author: "op", text: "/action restart", place: "chat" });
    const pass = await answerTheChat(desk);
    await Promise.all(pass.after.map((after) => after()));
    pending.push({ id: "2", at: "2026-11-09T10:01:00.000Z", author: "op", text: "anything waiting on me?", place: "chat" });
    await answerTheChat(desk);

    expect(exits).toEqual([]);
    expect(ran).toEqual([]);
    expect(fs.existsSync(path.join(home, "restart.json"))).toBe(false);
    expect(said.join("\n")).toMatch(/restart: refused — no supervisor would start the new loop \(systemd --user is not working here: Failed to connect to bus: No medium found\)\. This loop and the chat stay as they are, pid 4242\./);
    expect(said.at(-1)).toBe("Nothing is waiting on you.");
    fs.rmSync(home, { recursive: true, force: true });
  });
});

/**
 * Against the machine's own supervisor: launchd on macOS, systemd --user on
 * Linux, Task Scheduler on Windows. It installs a loop and takes it away, so
 * it runs only where asked — CI runs it on all three (S41).
 */
const REAL = process.env.AMY_SUPERVISOR_TEST === "1";
const CLI = path.resolve(import.meta.dirname, "../dist/index.js");

describe.runIf(REAL)(`under this machine's own supervisor, ${process.platform} (A11)`, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-supervised-"));
  const env = { ...process.env, AMY_HOME: home } as Record<string, string>;
  delete env.AMY_SUPERVISOR;
  const amy = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf-8", timeout: 120_000 });
  // A workflow that is not there: the supervised loop waits for it rather than exiting.
  fs.writeFileSync(path.join(home, "config.yaml"), `workflows:\n  probe:\n    workflow: ${JSON.stringify(path.join(home, "not-yet"))}\ndefaultWorkflow: probe\n`);
  const config = loadConfig(home);
  const resolved = resolveProfile(config, "probe", home);
  if (!resolved.ok) throw new Error(resolved.problem);
  const pidFile = profilePaths(home, resolved.profile).pid;
  const recorded = () => {
    try {
      return (JSON.parse(fs.readFileSync(pidFile, "utf-8")) as { pid: number }).pid;
    } catch {
      return undefined;
    }
  };
  const alive = (pid: number | undefined) => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  const until = async (what: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (what()) return true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return what();
  };

  afterAll(() => {
    amy("stop");
    // Windows keeps a file open a moment after the process holding it ends.
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  });

  it("starts the loop under it, names it in the doctor, and a loop killed hard runs again with a new pid", async () => {
    expect(fs.existsSync(CLI)).toBe(true);
    const started = amy("start", "--every", "1");
    expect(started.stderr).toBe("");
    const first = Number(/under (?:launchd|systemd|task-scheduler): pid (\d+)/.exec(started.stdout)?.[1]);
    expect(first).toBeGreaterThan(0);
    expect(alive(first)).toBe(true);

    const doctor = amy("doctor");
    expect(doctor.stdout).toMatch(/ok {3}supervisor {2}(launchd|systemd --user|Task Scheduler)/);

    process.kill(first, "SIGKILL");
    // launchd throttles a respawn to 30s after the last; the Windows launcher pauses 5s.
    expect(await until(() => alive(recorded()) && recorded() !== first, 180_000)).toBe(true);
    expect(recorded()).not.toBe(first);
  }, 240_000);

  it("is not started again once stopped with amy stop, and nothing of it is left installed", async () => {
    const running = recorded();
    expect(alive(running)).toBe(true);

    const stopped = amy("stop");
    expect(stopped.stdout).toMatch(/stopped probe/);
    expect(await until(() => !alive(running), 30_000)).toBe(true);
    // Longer than either supervisor waits to restart a loop that died.
    await new Promise((resolve) => setTimeout(resolve, process.platform === "win32" ? 80_000 : 40_000));

    expect(alive(recorded())).toBe(false);
    const found = await findSupervisor({ platform: process.platform, runner: new NodeCommandRunner(), home: os.homedir(), user: os.userInfo().username, uid: process.getuid?.() ?? 0, env: process.env });
    expect(found.ok && await found.supervisor.installed(labelFor(home, "probe"))).toBe(false);
  }, 180_000);

  it.runIf(process.platform === "win32")("registers the Windows task with a logon trigger, launched by wscript, and leaves no Startup entry beside it (A16)", async () => {
    const started = amy("start", "--every", "1");
    expect(started.stdout).toMatch(/under task-scheduler/);
    const label = labelFor(home, "probe");
    const xml = spawnSync("schtasks", ["/Query", "/TN", `\\amy\\${label}`, "/XML"], { encoding: "utf-8" }).stdout;
    expect(xml).toMatch(/<LogonTrigger>/);
    expect(xml).toMatch(/<Command>wscript\.exe<\/Command>/);
    // Least privilege is the default, which Task Scheduler leaves out when it answers.
    expect(xml).not.toMatch(/HighestAvailable/);
    expect(xml).toMatch(/<RestartOnFailure>/);
    const startup = path.join(process.env.APPDATA ?? "", "Microsoft", "Windows", "Start Menu", "Programs", "Startup", `${label}.vbs`);
    expect(fs.existsSync(startup)).toBe(false);
    // No console: the loop's parent is wscript, not cmd.
    const pid = recorded()!;
    const parent = spawnSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ParentProcessId | ForEach-Object { (Get-Process -Id $_).ProcessName }`], { encoding: "utf-8" }).stdout.trim();
    expect(parent.toLowerCase()).toBe("wscript");
    amy("stop");
  }, 180_000);
});

/**
 * macOS only, against the real launchd (A2, A3, A4, A7): the process type a
 * profile's block names, the service launchd loads, and the pid it runs. Each
 * test builds its own machine, so a refusal, a stop or a failure leaves no
 * state the next test could read as its own.
 */
describe.runIf(REAL && process.platform === "darwin")("a macOS profile chooses its LaunchAgent's process type", () => {
  interface Machine {
    readonly home: string;
    readonly profiles: readonly string[];
    readonly asked: string;
    readonly env: Record<string, string>;
    amy: (...args: string[]) => ReturnType<typeof spawnSync>;
    plist: (profile: string) => string;
    processTypeIn: (profile: string) => string | undefined;
    recorded: (profile: string) => number | undefined;
    loaded: (profile: string) => Promise<boolean>;
  }

  const machines: Machine[] = [];
  const facts: MachineFacts = { platform: "darwin", runner: new NodeCommandRunner(), home: os.homedir(), user: os.userInfo().username, uid: process.getuid?.() ?? 0, env: process.env };
  const supervisor = launchd(facts);

  /** A machine of its own: a config, one project profile per name, and a launchctl that records and forwards. */
  function aMachine(
    profiles: readonly string[],
    options: { machine?: string; own?: Record<string, string>; launchctl?: string } = {},
  ): Machine {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-macos-process-type-"));
    const bin = path.join(home, "bin");
    const asked = path.join(home, "launchctl.txt");
    fs.mkdirSync(bin, { recursive: true });
    // Every call is recorded before it is handed to the real launchctl, so an
    // agent nothing asked about is proven by this file never appearing.
    fs.writeFileSync(path.join(bin, "launchctl"), `#!/bin/sh\necho "$@" >> "${asked}"\n${options.launchctl ?? 'exec /bin/launchctl "$@"'}\n`, { mode: 0o755 });
    const phase = (name: string) => JSON.stringify(path.join(home, name, "workflow"));
    const declared = profiles.map((name) => `  ${name}:\n    workflow: ${phase(name)}\n`).join("");
    fs.writeFileSync(path.join(home, "config.yaml"), options.machine ?? `workflows:\n${declared}defaultWorkflow: ${profiles[0]}\n`);
    for (const [name, text] of Object.entries(options.own ?? {})) {
      const file = profileConfig(home, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    const env = { ...process.env, AMY_HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` } as Record<string, string>;
    delete env.AMY_SUPERVISOR;
    const machine: Machine = {
      home,
      profiles,
      asked,
      env,
      amy: (...args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf-8", timeout: 120_000 }),
      plist: (name) => path.join(os.homedir(), "Library", "LaunchAgents", `${labelFor(home, name)}.plist`),
      processTypeIn: (name) => {
        try {
          return /<key>ProcessType<\/key><string>([^<]*)<\/string>/.exec(fs.readFileSync(machine.plist(name), "utf-8"))?.[1];
        } catch {
          return undefined;
        }
      },
      recorded: (name) => {
        try {
          const resolved = resolveProfile(loadConfig(home), name, home);
          if (!resolved.ok) throw new Error(resolved.problem);
          return (JSON.parse(fs.readFileSync(profilePaths(home, resolved.profile).pid, "utf-8")) as { pid: number }).pid;
        } catch {
          return undefined;
        }
      },
      loaded: async (name) => (await facts.runner.run("launchctl", ["print", `${await supervisor.domain()}/${labelFor(home, name)}`])).ok,
    };
    machines.push(machine);
    return machine;
  }

  const alive = (pid: number | undefined) => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  const until = async (what: () => Promise<boolean>, ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await what()) return true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return what();
  };
  const askedNothing = (machine: Machine) => !fs.existsSync(machine.asked);

  /** Every machine is unloaded and removed whatever the assertions did. */
  afterEach(() => {
    for (const machine of machines.splice(0)) {
      for (const name of machine.profiles) spawnSync(process.execPath, [CLI, "--workflow", name, "stop"], { env: machine.env, encoding: "utf-8", timeout: 120_000 });
      fs.rmSync(machine.home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    }
  });

  it("writes Background where the profile names none, Standard where it does, and launchd loads both (A3)", async () => {
    const machine = aMachine(["probe", "sibling"], { own: { sibling: "macos:\n  processType: Standard\n" } });

    const started = machine.amy("start", "--every", "1");
    expect(started.stderr).toBe("");
    expect(machine.processTypeIn("probe")).toBe("Background");
    expect(await machine.loaded("probe")).toBe(true);
    expect(alive(machine.recorded("probe"))).toBe(true);

    const sibling = machine.amy("--workflow", "sibling", "start", "--every", "1");
    expect(sibling.stderr).toBe("");
    expect(machine.processTypeIn("sibling")).toBe("Standard");
    expect(await machine.loaded("sibling")).toBe(true);
    expect(alive(machine.recorded("sibling"))).toBe(true);
    // The agent is what launchd loaded: a plist written without a bootstrap proves nothing.
    expect(fs.readFileSync(machine.asked, "utf-8")).toMatch(/^bootstrap /m);
  }, 180_000);

  it("stops the service, and a start after the config changed loads the new type, leaving the sibling alone (A4)", async () => {
    const machine = aMachine(["probe", "sibling"], { own: { sibling: "macos:\n  processType: Standard\n" } });
    expect(machine.amy("start", "--every", "1").status).toBe(0);
    expect(machine.amy("--workflow", "sibling", "start", "--every", "1").status).toBe(0);
    const earlier = machine.recorded("probe");
    const siblingPid = machine.recorded("sibling");
    expect(alive(earlier)).toBe(true);
    expect(alive(siblingPid)).toBe(true);

    // Qualified, so the sibling is out of scope whether a bare stop means
    // the default workflow or every background workflow.
    const stopped = machine.amy("--workflow", "probe", "stop");
    expect(stopped.stdout).toMatch(/stopped probe/);
    expect(await until(async () => !(await machine.loaded("probe")), 30_000)).toBe(true);
    expect(fs.existsSync(machine.plist("probe"))).toBe(false);
    expect(alive(earlier)).toBe(false);

    const own = profileConfig(machine.home, "probe");
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, "macos:\n  processType: Standard\n");
    const restarted = machine.amy("start", "--every", "1");
    expect(restarted.stderr).toBe("");
    expect(machine.processTypeIn("probe")).toBe("Standard");
    expect(await machine.loaded("probe")).toBe(true);

    const now = machine.recorded("probe");
    expect(now).toBeDefined();
    expect(now).not.toBe(earlier);
    expect(alive(now)).toBe(true);
    expect(alive(earlier)).toBe(false);
    // The sibling's loop and its agent are the ones they were.
    expect(machine.recorded("sibling")).toBe(siblingPid);
    expect(alive(siblingPid)).toBe(true);
    expect(machine.processTypeIn("sibling")).toBe("Standard");
  }, 240_000);

  it("refuses a machine block it cannot honour before it writes a plist or asks launchd (A2)", () => {
    for (const block of ["macos: Standard\n", "macos:\n  processType: foreground\n", "macos:\n  processType: 5\n", "macos: []\n"]) {
      const machine = aMachine(["probe"], { machine: `workflows:\n  probe:\n    workflow: ${JSON.stringify(path.join("/tmp", "unused", "workflow"))}\ndefaultWorkflow: probe\n${block}` });
      const refused = machine.amy("start", "--every", "1");

      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toMatch(/`macos(\.processType)?` must be/);
      expect(fs.existsSync(machine.plist("probe"))).toBe(false);
      expect(askedNothing(machine)).toBe(true);
    }
  }, 120_000);

  it("refuses a profile's own bad block without reading the machine's, and leaves the handbrake on (A2)", () => {
    const machine = aMachine(["probe", "sibling"], { own: { probe: "macos:\n  processType: null\n" } });
    fs.writeFileSync(path.join(machine.home, "PAUSED"), "stopped by hand\n");

    const refused = machine.amy("start", "--every", "1");

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/`macos\.processType` must be `Background` or `Standard`/);
    expect(refused.stdout).not.toMatch(/released the handbrake/);
    // The handbrake is the machine's, and a start that failed did not release it.
    expect(fs.readFileSync(path.join(machine.home, "PAUSED"), "utf-8").trim()).toBe("stopped by hand");
    expect(fs.existsSync(machine.plist("probe"))).toBe(false);
    expect(askedNothing(machine)).toBe(true);
  }, 120_000);

  it("ignores a block it cannot honour when the machine has no supervisor, and starts detached (A2)", () => {
    const machine = aMachine(["probe"], { machine: `workflows:\n  probe:\n    workflow: ${JSON.stringify(path.join(os.tmpdir(), "amy-nowhere", "workflow"))}\ndefaultWorkflow: probe\nmacos:\n  processType: foreground\n` });
    machine.env.AMY_SUPERVISOR = "none";

    const started = machine.amy("start", "--every", "1");

    expect(started.status).toBe(0);
    expect(started.stderr).toBe("");
    expect(started.stdout).toMatch(/no supervisor: .* runs detached/);
    expect(fs.existsSync(machine.plist("probe"))).toBe(false);
  }, 120_000);

  it("ignores a block it cannot honour for a detached start, which never writes an agent (A2)", () => {
    const machine = aMachine(["probe"], { machine: `workflows:\n  probe:\n    workflow: ${JSON.stringify(path.join(os.tmpdir(), "amy-nowhere", "workflow"))}\ndefaultWorkflow: probe\nmacos:\n  processType: 5\n` });

    const started = machine.amy("start", "--detached", "--every", "1");

    expect(started.status).toBe(0);
    expect(started.stderr).toBe("");
    expect(started.stdout).toMatch(/started probe: pid \d+/);
    expect(fs.existsSync(machine.plist("probe"))).toBe(false);
    expect(askedNothing(machine)).toBe(true);
  }, 120_000);

  it("leaves no plist behind when launchd refuses the bootstrap, and the next start recovers (A7)", () => {
    const machine = aMachine(["probe"], {
      launchctl: [
        "if [ \"$1\" = bootstrap ] && [ ! -f \"$(dirname \"$0\")/refused-once\" ]; then",
        "  touch \"$(dirname \"$0\")/refused-once\"",
        '  echo "Bootstrap failed: 5: Input/output error" >&2',
        "  exit 5",
        "fi",
        'exec /bin/launchctl "$@"',
      ].join("\n"),
    });

    const refused = machine.amy("start", "--every", "1");

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(new RegExp(`launchctl bootstrap .*amy\\.probe\\.[0-9a-f]{8}: Bootstrap failed: 5`));
    // A plist left behind is an agent the next login starts for a loop nothing asked for.
    expect(fs.existsSync(machine.plist("probe"))).toBe(false);
    expect(fs.existsSync(path.join(machine.home, "profiles", "probe", "daemon.pid"))).toBe(false);

    const recovered = machine.amy("start", "--every", "1");
    expect(recovered.status).toBe(0);
    expect(recovered.stdout).toMatch(/under launchd: pid \d+/);
    expect(alive(machine.recorded("probe"))).toBe(true);
  }, 240_000);
});

/**
 * No LaunchAgent exists here, so the macOS block is a setting nothing reads: a
 * start must not refuse one macOS would. The Linux and Windows CI runners are
 * the proof, and the block is one macOS refuses.
 */
describe.runIf(REAL && process.platform !== "darwin")("a macOS block no supervisor here reads", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-macos-ignored-"));
  const env = { ...process.env, AMY_HOME: home } as Record<string, string>;
  delete env.AMY_SUPERVISOR;
  const amy = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf-8", timeout: 120_000 });
  fs.writeFileSync(path.join(home, "config.yaml"), `workflows:\n  probe:\n    workflow: ${JSON.stringify(path.join(home, "proj", "workflow"))}\ndefaultWorkflow: probe\nmacos:\n  processType: foreground\n`);

  afterAll(() => {
    amy("stop");
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  });

  it("starts the loop under this machine's supervisor", () => {
    const started = amy("start", "--every", "1");
    expect(started.status).toBe(0);
    expect(started.stderr).toBe("");
    // The start names the supervisor it mounted under, not the doctor's prose.
    expect(started.stdout).toMatch(/under (?:systemd|task-scheduler): pid \d+/);
  }, 120_000);
});

/**
 * The boundary itself, against this machine's supervisor (A5, A7, A8): a stop
 * that only ends a record, a start that only writes a plist, or an update that
 * only decides it failed prove nothing. Each test builds its own machine, so a
 * refusal, a stop or a restart leaves nothing the next test reads as its own.
 */
describe.runIf(REAL)("the stop and start boundary, against this machine's supervisor (A5, A7, A8)", () => {
  const machines: string[] = [];
  const repo = path.resolve(import.meta.dirname, "../../..");

  /**
   * The workflow this machine mounts needs two plugins the runner does not
   * build: CI compiles `packages/cli` alone, so their `dist` is absent and the
   * mount refuses with "could not be imported". Build only what is missing, and
   * with `--force`, because a leftover `.tsbuildinfo` reads as up to date.
   */
  let theMountIsBuilt = false;
  function buildWhatTheMountNeeds(): void {
    if (theMountIsBuilt) return;
    const packages = ["file-worktree", "agent-relay"].map((one) => path.join(repo, "plugins", one));
    const missing = packages.filter((one) => !fs.existsSync(path.join(one, "dist", "index.js")));
    if (missing.length > 0) {
      const built = spawnSync(process.execPath, [path.join(repo, "node_modules", "typescript", "bin", "tsc"), "--build", "--force", ...missing], { cwd: repo, encoding: "utf-8", timeout: 900_000 });
      if (built.status !== 0) throw new Error(`could not build the plugins the mount needs: ${built.stdout}${built.stderr}`);
    }
    theMountIsBuilt = true;
  }

  /** One workflow that mounts on this machine, in the shape the loop needs. */
  const PLUGINS = [
    "@amykit/plugin-file-queue", "@amykit/plugin-file-store", "@amykit/plugin-file-notes",
    "@amykit/plugin-notify-inbox", "@amykit/plugin-notify-fanout", "@amykit/plugin-serial-engine",
    "@amykit/plugin-file-worktree", "@amykit/plugin-github", "@amykit/plugin-claude",
    "@amykit/plugin-agent-relay", "@amykit/plugin-plan-check", "@amykit/workflow-note-to-plan",
  ];

  interface Spec { readonly workflow: string; readonly mounts?: boolean }
  interface Machine {
    readonly home: string;
    amy: (...args: string[]) => ReturnType<typeof spawnSync>;
    pidOf: (name: string) => number | undefined;
    logOf: (name: string) => string;
    log: (name: string) => string;
    rewrite: (specs: Record<string, Spec>, extra?: string) => void;
  }

  afterEach(() => {
    for (const home of machines.splice(0)) {
      for (const args of [["stop"], ["stop", "--all"]]) {
        spawnSync(process.execPath, [CLI, ...args], { env: envFor(home), encoding: "utf-8", timeout: 120_000, cwd: home });
      }
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    }
  });

  function envFor(home: string): Record<string, string> {
    const env = { ...process.env, AMY_HOME: home } as Record<string, string>;
    delete env.AMY_SUPERVISOR;
    delete env.AMY_ENV_FROM_FILES;
    return env;
  }

  /**
   * A machine of its own. A profile whose workflow mounts is given this
   * checkout's note-to-plan; one that does not names a phase directory that is
   * not there, which a supervised loop waits for and a detached one exits on.
   * A phase directory is also what gives two profiles a loop each: a profile
   * that names one keeps its own daemon record.
   */
  function aMachine(specs: Record<string, Spec>, extra = ""): Machine {
    buildWhatTheMountNeeds();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-stop-every-"));
    machines.push(home);
    fs.mkdirSync(path.join(home, "plugins", "node_modules"), { recursive: true });
    fs.symlinkSync(
      path.join(repo, "node_modules", "@amykit"),
      path.join(home, "plugins", "node_modules", "@amykit"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const write = (next: Record<string, Spec>, more = extra) => {
      const blocks = Object.entries(next)
        .map(([name, spec]) => (spec.mounts === true
          ? [
            `  ${name}:`,
            '    workflow: "@amykit/workflow-note-to-plan"',
            "    settings:",
            "      repos: [acme/amy]",
            "      check:",
            '        default: ["sf check"]',
            "    plugins:",
            ...PLUGINS.map((plugin) => `      - "${plugin}"`),
          ].join("\n")
          : `  ${name}:\n    workflow: ${JSON.stringify(spec.workflow)}`))
        .join("\n");
      fs.writeFileSync(path.join(home, "config.yaml"), [
        "workflows:",
        blocks,
        "plugins:",
        '  "@amykit/plugin-file-worktree":',
        "    repos: [acme/amy]",
        `    workspaceRoot: ${JSON.stringify(path.join(home, "checkouts"))}`,
        `defaultWorkflow: ${Object.keys(next)[0]}`,
        more,
        "",
      ].join("\n"));
    };
    write(specs);
    return {
      home,
      amy: (...args) => spawnSync(process.execPath, [CLI, ...args], { env: envFor(home), encoding: "utf-8", timeout: 120_000, cwd: home }),
      pidOf: (name) => recordedPid(home, name),
      logOf: (name) => path.join(path.dirname(pidFileOf(home, name)), "daemon.log"),
      log: (name) => readLog(home, name),
      rewrite: write,
    };
  }

  function pidFileOf(home: string, name: string): string {
    const resolved = resolveProfile(loadConfig(home), name, home);
    if (!resolved.ok) throw new Error(resolved.problem);
    return profilePaths(home, resolved.profile).pid;
  }

  function recordedPid(home: string, name: string): number | undefined {
    try {
      return (JSON.parse(fs.readFileSync(pidFileOf(home, name), "utf-8")) as { pid: number }).pid;
    } catch {
      return undefined;
    }
  }

  function readLog(home: string, name: string): string {
    try {
      return fs.readFileSync(path.join(path.dirname(pidFileOf(home, name)), "daemon.log"), "utf-8");
    } catch {
      return "";
    }
  }

  const alive = (pid: number | undefined) => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };

  const until = async (what: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (what()) return true;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return what();
  };

  const registered = async (home: string, name: string): Promise<boolean> => {
    const found = await findSupervisor({ platform: process.platform, runner: new NodeCommandRunner(), home: os.homedir(), user: os.userInfo().username, uid: process.getuid?.() ?? 0, env: process.env });
    return found.ok ? found.supervisor.installed(labelFor(home, name)) : false;
  };

  /** A workflow that is not there, as a project's phase directory, so its profile keeps its own daemon record. */
  const phaseUnder = (home: string, name: string): string => path.join(home, `${name}-project`, "workflow");

  it("ends a supervised non-default workflow and a detached one, and neither comes back (A7)", async () => {
    const machine = aMachine({ probe: { workflow: "", mounts: true }, side: { workflow: path.join(os.tmpdir(), "amy-nowhere", "workflow") } });
    // The supervised loop is the non-default workflow, which is what an
    // unqualified stop used to leave running; the detached one is the default.
    // The supervised loop starts first: it keeps its daemon record to itself,
    // and the machine-wide one the detached loop writes must still be free.
    const supervised = machine.amy("--workflow", "side", "start", "--every", "1");
    expect(supervised.status).toBe(0);
    expect(`${supervised.stdout}${supervised.stderr}`).toMatch(/under [\w-]+: pid \d+/);
    const detached = machine.amy("--workflow", "probe", "start", "--detached", "--every", "1");
    expect(detached.status).toBe(0);
    expect(detached.stdout).toMatch(/started probe: pid \d+/);

    expect(await until(() => machine.log("probe").includes("loop up as pid"), 60_000)).toBe(true);
    const detachedPid = machine.pidOf("probe");
    const supervisedPid = machine.pidOf("side");
    expect(alive(detachedPid)).toBe(true);
    expect(alive(supervisedPid)).toBe(true);
    expect(await registered(machine.home, "side")).toBe(true);

    // Unqualified: every background workflow, whatever the default is.
    const stopped = machine.amy("stop");
    expect(stopped.status).toBe(0);
    expect(stopped.stdout).toMatch(/probe/);
    expect(stopped.stdout).toMatch(/side/);
    expect(await until(() => !alive(detachedPid), 30_000)).toBe(true);
    expect(await until(() => !alive(supervisedPid), 30_000)).toBe(true);
    expect(await registered(machine.home, "side")).toBe(false);

    // Longer than either supervisor waits to start a loop that died: the
    // registration is what cannot respawn it, not the pid being dead.
    await new Promise((resolve) => setTimeout(resolve, process.platform === "win32" ? 80_000 : 40_000));
    expect(alive(detachedPid)).toBe(false);
    expect(alive(machine.pidOf("side"))).toBe(false);
  }, 360_000);

  it("ends only the workflow a stop names, and --all still holds the machine (A8)", async () => {
    const machine = aMachine({ probe: { workflow: "", mounts: true }, side: { workflow: path.join(os.tmpdir(), "amy-nowhere", "workflow") } });
    // Supervised first, so it holds only its own record; see A7 above.
    const supervised = machine.amy("--workflow", "side", "start", "--every", "1");
    expect(`${supervised.stdout}${supervised.stderr}`).toMatch(/under [\w-]+: pid \d+/);
    const detached = machine.amy("--workflow", "probe", "start", "--detached", "--every", "1");
    expect(detached.status).toBe(0);
    expect(await until(() => machine.log("probe").includes("loop up as pid"), 60_000)).toBe(true);
    const probePid = machine.pidOf("probe");
    const sidePid = machine.pidOf("side");
    expect(alive(probePid)).toBe(true);
    expect(alive(sidePid)).toBe(true);

    const stopped = machine.amy("--workflow", "side", "stop");
    expect(stopped.status).toBe(0);
    expect(stopped.stdout).toMatch(/stopped side/);
    expect(await until(() => !alive(sidePid), 30_000)).toBe(true);
    expect(await registered(machine.home, "side")).toBe(false);
    // The other loop is untouched: it is neither stopped nor re-registered.
    expect(machine.pidOf("probe")).toBe(probePid);
    expect(alive(probePid)).toBe(true);

    const all = machine.amy("stop", "--all");
    expect(all.status).toBe(0);
    expect(all.stdout).toMatch(/Nothing starts until `amy start`/);
    expect(await until(() => !alive(probePid), 30_000)).toBe(true);
    expect(fs.existsSync(path.join(machine.home, "PAUSED"))).toBe(true);
  }, 300_000);

  it("restarts a supervised loop after a sibling's recoverable update failure, without retrying it (A5)", async () => {
    const machine = aMachine({ probe: { workflow: phaseUnder(os.tmpdir(), "amy-nowhere") }, work: { workflow: phaseUnder(os.tmpdir(), "amy-nowhere-2") } });
    // The due a previous daemon left: the loop settles it at its own boot, so
    // it runs a real update, whose boot check fails on both profiles.
    fs.mkdirSync(path.join(machine.home, "workflows", "work"), { recursive: true });
    fs.writeFileSync(path.join(machine.home, "workflows", "work", "auto-update-daemon"), "due\n");

    const first = machine.amy("start", "--every", "5");
    expect(first.status).toBe(0);
    expect(first.stdout).toMatch(/under [\w-]+: pid \d+/);
    expect(await until(() => machine.log("probe").includes("the scheduled update for work failed (exit 1)"), 60_000)).toBe(true);
    const firstPid = machine.pidOf("probe");
    expect(alive(firstPid)).toBe(true);
    // Dropped, not left due: the failed update is not retried by the next start.
    expect(fs.existsSync(path.join(machine.home, "workflows", "work", "auto-update-daemon"))).toBe(false);

    // An ordinary restart loads what the edited config names.
    expect(machine.amy("--workflow", "probe", "stop").status).toBe(0);
    fs.writeFileSync(machine.logOf("probe"), "");
    const edited = phaseUnder(machine.home, "edited");
    machine.rewrite({ probe: { workflow: edited }, work: { workflow: phaseUnder(os.tmpdir(), "amy-nowhere-2") } });
    const second = machine.amy("start", "--every", "5");
    expect(second.status).toBe(0);
    const secondPid = machine.pidOf("probe");
    expect(secondPid).not.toBe(firstPid);
    expect(alive(secondPid)).toBe(true);
    expect(await until(() => machine.log("probe").includes(edited), 60_000)).toBe(true);
    expect(machine.log("probe")).not.toContain("the scheduled update for work failed");

    // The next genuinely scheduled attempt is its own due, and still runs.
    expect(machine.amy("--workflow", "probe", "stop").status).toBe(0);
    fs.writeFileSync(machine.logOf("probe"), "");
    machine.rewrite(
      { probe: { workflow: edited }, work: { workflow: phaseUnder(os.tmpdir(), "amy-nowhere-2") } },
      "autoUpdate:\n  enabled: true\n  everyRuns: 1\n  timing: before",
    );
    const third = machine.amy("start", "--every", "5");
    expect(third.status).toBe(0);
    expect(await until(() => machine.log("probe").includes("the scheduled update failed (exit 1)"), 60_000)).toBe(true);
  }, 360_000);
});

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { ChatMessage, CommandResult, CommandRunner, Conversation, EventLog, NodeCommandRunner, answerTheChat } from "@amykit/core";

import { hasPendingUpdate, markPendingUpdate } from "../src/auto-update.js";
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

/** Anything that runs the CLI against a machine of this test's own. */
interface Starts { amy: (...args: string[]) => ReturnType<typeof spawnSync> }

/**
 * A start asked once more when the first ask fell on a transient race: the CLI
 * waits 30 s for a loop's pid as long as launchd's respawn throttle, and
 * another loop's brief start boundary answers "try again when it finishes".
 * Both are races, not refusals: a real one fails both asks, with its stderr.
 */
function startedUnder(machine: Starts, ...args: string[]): ReturnType<typeof spawnSync> {
  const first = machine.amy(...args);
  if (first.status === 0 && first.stderr === "") return first;
  if (!/no loop said its pid|try again when it finishes/.test(String(first.stderr))) return first;
  return machine.amy(...args);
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

    const started = startedUnder(machine, "start", "--every", "1");
    expect(started.stderr).toBe("");
    expect(machine.processTypeIn("probe")).toBe("Background");
    expect(await machine.loaded("probe")).toBe(true);
    expect(alive(machine.recorded("probe"))).toBe(true);

    const sibling = startedUnder(machine, "--workflow", "sibling", "start", "--every", "1");
    expect(sibling.stderr).toBe("");
    expect(machine.processTypeIn("sibling")).toBe("Standard");
    expect(await machine.loaded("sibling")).toBe(true);
    expect(alive(machine.recorded("sibling"))).toBe(true);
    // The agent is what launchd loaded: a plist written without a bootstrap proves nothing.
    expect(fs.readFileSync(machine.asked, "utf-8")).toMatch(/^bootstrap /m);
  }, 180_000);

  it("stops the service, and a start after the config changed loads the new type, leaving the sibling alone (A4)", async () => {
    const machine = aMachine(["probe", "sibling"], { own: { sibling: "macos:\n  processType: Standard\n" } });
    expect(startedUnder(machine, "start", "--every", "1").status).toBe(0);
    expect(startedUnder(machine, "--workflow", "sibling", "start", "--every", "1").status).toBe(0);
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
    const restarted = startedUnder(machine, "start", "--every", "1");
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

    const recovered = startedUnder(machine, "start", "--every", "1");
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
 * Acceptance proofs for `a-failed-update-does-not-hold-the-daemon` (A5, A7, A8).
 *
 * Uses the machine's real supervisor (`launchd`, `systemd --user`, Task Scheduler)
 * when `AMY_SUPERVISOR_TEST=1`, and a lightweight executable supervisor shim on
 * PATH otherwise so these proofs execute everywhere without skipping.
 */
const CORE = new URL("../../core/dist/index.js", import.meta.url).href;

describe("supervised restart and stop contracts (A5, A7, A8)", () => {
  interface HarnessMachine {
    readonly home: string;
    readonly env: Record<string, string>;
    readonly shimState: string;
    readonly profiles: readonly string[];
    amy: (...args: string[]) => ReturnType<typeof spawnSync>;
    recorded: (profile: string) => number | undefined;
    installed: (profile: string) => Promise<boolean>;
  }

  const created: HarnessMachine[] = [];

  function writeTickWorkflow(dir: string, name: string, tickLog: string, delayMs = 0): { dir: string; workflow: string; engine: string } {
    fs.mkdirSync(dir, { recursive: true });
    const engDir = `${dir}-engine`;
    fs.mkdirSync(engDir, { recursive: true });
    const workflow = path.join(dir, "index.mjs");
    const engine = path.join(engDir, "index.mjs");
    fs.writeFileSync(
      path.join(dir, "package.json"),
      `${JSON.stringify({ name: `@acme/workflow-${name}`, version: "1.0.0", type: "module", main: "./index.mjs" })}\n`,
    );
    fs.writeFileSync(path.join(dir, "workflow.mmd"), "stateDiagram-v2\n    [*] --> done\n    done --> [*]\n");
    fs.writeFileSync(
      workflow,
      [
        `import { defineWorkflow, settled } from ${JSON.stringify(CORE)};`,
        "export const plugin = defineWorkflow({",
        `  name: ${JSON.stringify(name)},`,
        `  pluginName: "@acme/workflow-${name}",`,
        '  phases: { brief: "absent in test", prove: "absent in test" },',
        "  configSchema: {},",
        "  policy: {},",
        "  needs: {},",
        "  record: () => ({}),",
        '  decide: { done: () => settled("done") },',
        "  observe: async () => ({}),",
        "  actions: {},",
        "});",
      ].join("\n"),
    );
    fs.writeFileSync(
      engine,
      [
        'import fs from "node:fs";',
        'import path from "node:path";',
        "export const plugin = {",
        `  name: "@acme/plugin-engine-${name}",`,
        "  register(registry) {",
        "    registry.engine({",
        "      async discover() { return { found: 0, queued: 0, skipped: 0, missed: [] }; },",
        "      async tick() {",
        `        const tagFile = path.join(${JSON.stringify(dir)}, "tag.txt");`,
        '        const tag = fs.existsSync(tagFile) ? fs.readFileSync(tagFile, "utf-8").trim() : "init";',
        `        fs.appendFileSync(${JSON.stringify(tickLog)}, tag + "\\n");`,
        delayMs > 0 ? `        await new Promise((r) => setTimeout(r, ${delayMs}));` : "",
        delayMs > 0 ? '        return { kind: "moved", workId: "W-1", from: "a", to: "b" };' : '        return { kind: "idle" };',
        "      },",
        "    });",
        "  },",
        "};",
      ].join("\n"),
    );
    return { dir, workflow, engine };
  }

  function installShim(binDir: string, shimState: string): void {
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(shimState, { recursive: true });
    if (process.platform === "darwin") {
      fs.writeFileSync(
        path.join(binDir, "launchctl"),
        [
          `#!${process.execPath}`,
          'const fs = require("node:fs");',
          'const path = require("node:path");',
          'const { spawn } = require("node:child_process");',
          `const stateDir = ${JSON.stringify(shimState)};`,
          "const [cmd, a1, a2] = process.argv.slice(2);",
          'if (cmd === "print") process.exit(0);',
          'if (cmd === "bootstrap") {',
          '  const xml = fs.readFileSync(a2, "utf-8");',
          '  const label = /<key>Label<\\/key><string>([^<]+)<\\/string>/.exec(xml)?.[1] ?? "unknown";',
          '  const progBlock = /<key>ProgramArguments<\\/key>\\s*<array>([\\s\\S]*?)<\\/array>/.exec(xml)?.[1] ?? "";',
          '  const args = [...progBlock.matchAll(/<string>([^<]*)<\\/string>/g)].map((m) => m[1]);',
          '  const envBlock = /<key>EnvironmentVariables<\\/key>\\s*<dict>([\\s\\S]*?)<\\/dict>/.exec(xml)?.[1] ?? "";',
          "  const env = { ...process.env };",
          '  for (const m of envBlock.matchAll(/<key>([^<]+)<\\/key><string>([^<]*)<\\/string>/g)) env[m[1]] = m[2];',
          '  const child = spawn(args[0], args.slice(1), { detached: true, stdio: "ignore", env });',
          "  child.unref();",
          '  fs.writeFileSync(path.join(stateDir, `${label}.pid`), String(child.pid));',
          "  process.exit(0);",
          "}",
          'if (cmd === "bootout") {',
          '  const label = (a1 ?? "").split("/").pop();',
          '  const pf = path.join(stateDir, `${label}.pid`);',
          "  if (fs.existsSync(pf)) {",
          '    const pid = Number(fs.readFileSync(pf, "utf-8").trim());',
          '    try { process.kill(pid, "SIGTERM"); } catch {}',
          "    fs.rmSync(pf, { force: true });",
          "  }",
          "  process.exit(0);",
          "}",
        ].join("\n"),
        { mode: 0o755 },
      );
    } else if (process.platform === "linux") {
      fs.writeFileSync(path.join(binDir, "loginctl"), '#!/bin/sh\necho "Linger=yes"\n', { mode: 0o755 });
      fs.writeFileSync(
        path.join(binDir, "systemctl"),
        [
          `#!${process.execPath}`,
          'const fs = require("node:fs");',
          'const path = require("node:path");',
          'const { spawn } = require("node:child_process");',
          `const stateDir = ${JSON.stringify(shimState)};`,
          'const args = process.argv.slice(2).filter((a) => a !== "--user");',
          "const [cmd, ...rest] = args;",
          'if (cmd === "is-system-running") { console.log("running"); process.exit(0); }',
          'if (cmd === "enable") {',
          '  const unit = rest.find((a) => a.endsWith(".service")) ?? "";',
          '  const label = unit.replace(/\\.service$/, "");',
          '  const units = path.join(process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || "", ".config"), "systemd", "user");',
          '  const text = fs.readFileSync(path.join(units, unit), "utf-8");',
          '  const execLine = /^ExecStart=(.*)$/m.exec(text)?.[1] ?? "";',
          '  const parts = [...execLine.matchAll(/"((?:\\\\.|[^"\\\\])*)"/g)].map((m) => m[1].replace(/\\\\(.)/g, "$1"));',
          "  const env = { ...process.env };",
          '  for (const m of text.matchAll(/^Environment="((?:\\\\.|[^"\\\\])*)"$/gm)) {',
          '    const kv = m[1].replace(/\\\\(.)/g, "$1");',
          '    const eq = kv.indexOf("=");',
          "    if (eq > 0) env[kv.slice(0, eq)] = kv.slice(eq + 1);",
          "  }",
          '  const child = spawn(parts[0], parts.slice(1), { detached: true, stdio: "ignore", env });',
          "  child.unref();",
          '  fs.writeFileSync(path.join(stateDir, `${label}.pid`), String(child.pid));',
          "  process.exit(0);",
          "}",
          'if (cmd === "stop") {',
          '  const label = (rest[0] ?? "").replace(/\\.service$/, "");',
          '  const pf = path.join(stateDir, `${label}.pid`);',
          "  if (fs.existsSync(pf)) {",
          '    const pid = Number(fs.readFileSync(pf, "utf-8").trim());',
          '    try { process.kill(pid, "SIGTERM"); } catch {}',
          "    fs.rmSync(pf, { force: true });",
          "  }",
          "  process.exit(0);",
          "}",
          "process.exit(0);",
        ].join("\n"),
        { mode: 0o755 },
      );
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

  const waitUntil = async (fn: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return Boolean(await fn());
  };

  function createMachine(configYaml: string, profiles: readonly string[]): HarnessMachine {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-sup-contract-"));
    const binDir = path.join(home, "bin");
    const shimState = path.join(home, "shim-state");
    fs.writeFileSync(path.join(home, "config.yaml"), configYaml);
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      AMY_HOME: home,
      AMY_PROJECT_ENV: "",
    };
    delete env.AMY_SUPERVISOR;
    if (!REAL && process.platform !== "win32") {
      installShim(binDir, shimState);
      env.PATH = `${binDir}:${process.env.PATH ?? ""}`;
      if (process.platform === "linux") env.XDG_CONFIG_HOME = path.join(home, ".config");
    }
    const machine: HarnessMachine = {
      home,
      env,
      shimState,
      profiles,
      amy: (...args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf-8", timeout: 120_000 }),
      recorded: (profile) => {
        try {
          const resolved = resolveProfile(loadConfig(home), profile, home);
          if (!resolved.ok) return undefined;
          return (JSON.parse(fs.readFileSync(profilePaths(home, resolved.profile).pid, "utf-8")) as { pid: number }).pid;
        } catch {
          return undefined;
        }
      },
      installed: async (profile) => {
        const found = await findSupervisor({
          platform: process.platform,
          runner: new NodeCommandRunner(),
          home: os.homedir(),
          user: os.userInfo().username,
          uid: process.getuid?.() ?? 0,
          env,
        });
        return found.ok ? found.supervisor.installed(labelFor(home, profile)) : false;
      },
    };
    created.push(machine);
    return machine;
  }

  afterEach(() => {
    for (const machine of created.splice(0)) {
      for (const name of machine.profiles) {
        spawnSync(process.execPath, [CLI, "--workflow", name, "stop"], { env: machine.env, encoding: "utf-8", timeout: 60_000 });
        const pid = machine.recorded(name);
        if (pid !== undefined) {
          try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
        }
      }
      if (fs.existsSync(machine.shimState)) {
        for (const f of fs.readdirSync(machine.shimState)) {
          const pid = Number(fs.readFileSync(path.join(machine.shimState, f), "utf-8").trim());
          if (pid > 0) {
            try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
          }
        }
      }
      fs.rmSync(machine.home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
    }
  });

  it("supervised_restart_after_update_failure", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-a5-wf-"));
    const tickLog = path.join(tmp, "ticks.log");
    const healthyWf = writeTickWorkflow(path.join(tmp, "healthy"), "healthy", tickLog);
    fs.writeFileSync(path.join(tmp, "healthy", "tag.txt"), "before-edit\n");
    const machine = createMachine(
      [
        "workflows:",
        "  healthy:",
        `    workflow: ${JSON.stringify(healthyWf.workflow)}`,
        `    plugins: [${JSON.stringify(healthyWf.workflow)}, ${JSON.stringify(healthyWf.engine)}]`,
        "  sibling:",
        '    workflow: "@acme/missing-sibling"',
        '    plugins: ["@acme/missing-sibling"]',
        "defaultWorkflow: healthy",
        "autoUpdate:",
        "  enabled: false",
        "",
      ].join("\n"),
      ["healthy", "sibling"],
    );
    try {
      // Queue a machine-wide update that will fail recoverably on the broken sibling.
      markPendingUpdate(machine.home);
      const firstStart = startedUnder(machine, "--workflow", "healthy", "start", "--every", "1");
      expect(firstStart.status, `${firstStart.stdout}\n${firstStart.stderr}`).toBe(0);
      const firstPid = machine.recorded("healthy");
      expect(firstPid).toBeGreaterThan(0);
      expect(alive(firstPid)).toBe(true);
      expect(await waitUntil(() => fs.existsSync(tickLog) && fs.readFileSync(tickLog, "utf-8").includes("before-edit"), 15_000)).toBe(true);
      // The recoverable failure consumed its attempt and did not hold the healthy loop down.
      expect(hasPendingUpdate(machine.home)).toBe(false);

      // Supervised stop, edit setting, and restart -> new live PID ticking with edited setting.
      expect(machine.amy("--workflow", "healthy", "stop").status).toBe(0);
      expect(await waitUntil(() => !alive(firstPid), 15_000)).toBe(true);
      fs.writeFileSync(path.join(tmp, "healthy", "tag.txt"), "after-edit\n");

      const secondStart = startedUnder(machine, "--workflow", "healthy", "start", "--every", "1");
      expect(secondStart.status, `${secondStart.stdout}\n${secondStart.stderr}`).toBe(0);
      const secondPid = machine.recorded("healthy");
      expect(secondPid).toBeGreaterThan(0);
      expect(secondPid).not.toBe(firstPid);
      expect(alive(secondPid)).toBe(true);
      expect(await waitUntil(() => fs.readFileSync(tickLog, "utf-8").includes("after-edit"), 15_000)).toBe(true);

      // A subsequent pending update request still runs on the next start.
      expect(machine.amy("--workflow", "healthy", "stop").status).toBe(0);
      expect(await waitUntil(() => !alive(secondPid), 15_000)).toBe(true);
      markPendingUpdate(machine.home);
      expect(startedUnder(machine, "--workflow", "healthy", "start", "--every", "1").status).toBe(0);
      expect(await waitUntil(() => !hasPendingUpdate(machine.home), 15_000)).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 180_000);

  it("stop_mixed_background_workflows", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-a7-wf-"));
    const alphaWf = writeTickWorkflow(path.join(tmp, "alpha-proj", "workflow"), "alpha", path.join(tmp, "alpha.log"));
    const betaWf = writeTickWorkflow(path.join(tmp, "beta-proj", "workflow"), "beta", path.join(tmp, "beta.log"));
    const machine = createMachine(
      [
        "workflows:",
        "  alpha:",
        `    workflow: ${JSON.stringify(alphaWf.dir)}`,
        `    plugins: [${JSON.stringify(alphaWf.dir)}, ${JSON.stringify(alphaWf.engine)}]`,
        "  beta:",
        `    workflow: ${JSON.stringify(betaWf.dir)}`,
        `    plugins: [${JSON.stringify(betaWf.dir)}, ${JSON.stringify(betaWf.engine)}]`,
        "defaultWorkflow: alpha",
        "",
      ].join("\n"),
      ["alpha", "beta"],
    );
    try {
      const startAlpha = startedUnder(machine, "--workflow", "alpha", "start", "--detached", "--every", "1");
      expect(startAlpha.status, `${startAlpha.stdout}\n${startAlpha.stderr}`).toBe(0);
      const startBeta = startedUnder(machine, "--workflow", "beta", "start", "--every", "1");
      expect(startBeta.status, `${startBeta.stdout}\n${startBeta.stderr}`).toBe(0);
      const alphaPid = machine.recorded("alpha");
      const betaPid = machine.recorded("beta");
      expect(alive(alphaPid)).toBe(true);
      expect(alive(betaPid)).toBe(true);
      expect(await machine.installed("beta")).toBe(true);

      const stopped = machine.amy("stop");
      expect(stopped.status, `${stopped.stdout}\n${stopped.stderr}`).toBe(0);
      expect(stopped.stdout).toContain("alpha");
      expect(stopped.stdout).toContain("beta");
      expect(await waitUntil(() => !alive(alphaPid) && !alive(betaPid), 15_000)).toBe(true);
      expect(await machine.installed("beta")).toBe(false);

      await new Promise((r) => setTimeout(r, REAL ? 35_000 : 1_500));
      expect(alive(machine.recorded("alpha"))).toBe(false);
      expect(alive(machine.recorded("beta"))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 180_000);

  it("stop_qualified_and_foreground_handbrake", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amy-a8-wf-"));
    const betaLog = path.join(tmp, "beta.log");
    const alphaWf = writeTickWorkflow(path.join(tmp, "alpha-proj", "workflow"), "alpha", path.join(tmp, "alpha.log"));
    const betaWf = writeTickWorkflow(path.join(tmp, "beta-proj", "workflow"), "beta", betaLog, 500);
    const machine = createMachine(
      [
        "workflows:",
        "  alpha:",
        `    workflow: ${JSON.stringify(alphaWf.dir)}`,
        `    plugins: [${JSON.stringify(alphaWf.dir)}, ${JSON.stringify(alphaWf.engine)}]`,
        "  beta:",
        `    workflow: ${JSON.stringify(betaWf.dir)}`,
        `    plugins: [${JSON.stringify(betaWf.dir)}, ${JSON.stringify(betaWf.engine)}]`,
        "defaultWorkflow: alpha",
        "",
      ].join("\n"),
      ["alpha", "beta"],
    );
    try {
      // Help explains unqualified stop, --workflow qualified stop, and --all handbrake.
      const help = machine.amy("stop", "--help");
      expect(help.status).toBe(0);
      expect(help.stdout).toMatch(/--all/);
      expect(help.stdout).toMatch(/handbrake/i);

      const alphaStarted = startedUnder(machine, "--workflow", "alpha", "start", "--every", "1");
      expect(alphaStarted.status, String(alphaStarted.stderr || alphaStarted.stdout)).toBe(0);
      const betaStarted = startedUnder(machine, "--workflow", "beta", "start", "--detached", "--every", "1");
      expect(betaStarted.status, String(betaStarted.stderr || betaStarted.stdout)).toBe(0);
      const alphaPid = machine.recorded("alpha");
      const betaPid = machine.recorded("beta");
      expect(alive(alphaPid)).toBe(true);
      expect(alive(betaPid)).toBe(true);

      // Qualified stop ends only alpha and leaves beta running.
      const qualified = machine.amy("--workflow", "alpha", "stop");
      expect(qualified.status).toBe(0);
      expect(await waitUntil(() => !alive(alphaPid), 15_000)).toBe(true);
      expect(alive(betaPid)).toBe(true);

      // Explicit --all interrupts active foreground work and persists the handbrake until explicit start.
      const fg = spawn(process.execPath, [CLI, "--workflow", "beta", "run", "--max", "20"], {
        env: machine.env,
        stdio: "ignore",
      });
      try {
        await new Promise((r) => setTimeout(r, 400));
        const allStop = machine.amy("stop", "--all");
        expect(allStop.status).toBe(0);
        expect(await waitUntil(() => !alive(betaPid), 15_000)).toBe(true);
        expect(await waitUntil(() => !alive(fg.pid), 5_000)).toBe(true);
        expect(fs.existsSync(path.join(machine.home, "PAUSED"))).toBe(true);
      } finally {
        try { process.kill(fg.pid!, "SIGKILL"); } catch { /* exited */ }
      }

      // Explicit start releases the persisted handbrake.
      const restarted = startedUnder(machine, "--workflow", "beta", "start", "--detached", "--every", "1");
      expect(restarted.status).toBe(0);
      expect(fs.existsSync(path.join(machine.home, "PAUSED"))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 180_000);
});

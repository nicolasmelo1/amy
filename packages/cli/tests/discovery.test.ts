import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { DeadlineExceeded } from "@amykit/core";
import type { Engine } from "@amykit/core";
import { onePass } from "../src/pass.js";

const CLI = path.resolve(import.meta.dirname, "../dist/index.js");
const CORE = new URL("../../core/dist/index.js", import.meta.url).href;

/** A tracker that stopped answering, over a queue that already holds work. */
class Stalled implements Engine {
  reads = 0;
  ticks = 0;

  constructor(
    private readonly queue: readonly string[],
    private readonly failure: Error,
    private readonly tickFailure?: Error,
  ) {}

  async discover(): Promise<string[]> {
    this.reads += 1;
    throw this.failure;
  }

  async tick(): Promise<unknown> {
    this.ticks += 1;
    if (this.tickFailure) throw this.tickFailure;
    const id = this.queue[0];
    return id === undefined ? { kind: "idle" } : { kind: "moved", id };
  }
}

describe("a pass whose discovery runs out of time", () => {
  it("discovery_deadline_still_ticks", async () => {
    // Core's own error and the wrapped form a caller sees after a relay: both
    // are the same missed look, and neither may abandon the queued work.
    for (const failure of [
      new DeadlineExceeded("api.linear.test", 30_000),
      new Error("api.linear.test did not answer within 30000 ms"),
    ]) {
      const engine = new Stalled(["T-1"], failure);

      const pass = await onePass(engine);

      expect(pass.moved, failure.message).toEqual({ kind: "moved", id: "T-1" });
      expect(engine.ticks, failure.message).toBe(1);
      expect(pass.found).toEqual([]);
      expect(pass.missed).toEqual({ host: "api.linear.test", deadlineMs: 30_000 });
    }
  });

  it("pass_errors_propagate", async () => {
    // A defect of discovery's own is not a deadline: it reaches the caller
    // before any tick, so a failed look cannot look like an idle pass.
    const defect = new TypeError("a defect of its own");
    const broken = new Stalled(["T-1"], defect);
    await expect(onePass(broken)).rejects.toBe(defect);
    expect(broken.ticks).toBe(0);

    // A tick that rejects is the tick's failure, even when discovery was missed.
    const tickFailure = new Error("the queue could not be read");
    const missed = new Stalled(["T-1"], new DeadlineExceeded("api.linear.app", 5), tickFailure);
    await expect(onePass(missed)).rejects.toBe(tickFailure);
    expect(missed.ticks).toBe(1);
  });
});

/** One mark the probe engine left behind: what it was asked, and when. */
type Mark = { readonly kind: "discover" } | { readonly kind: "pass"; readonly at: number };

interface ProbeOptions {
  /** The passes the daemon skips between two looks at the world. */
  readonly skip?: number;
  /** A discovery that runs out of time, as the world says it. */
  readonly miss?: string;
  /** How many of the first ticks move work rather than finding nothing due. */
  readonly worked?: number;
  /** The tick, counted from one, that answers `stopped`. */
  readonly stoppedOn?: number;
}

/** A home an install reads, with a workflow and an engine that say what they were asked. */
interface Probe {
  readonly home: string;
  readonly trace: string;
}

function marks(file: string): Mark[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf-8").split("\n").filter(Boolean).map((line) => {
    if (line === "discover") return { kind: "discover" } as const;
    return { kind: "pass", at: Number(line.split(":")[1]) } as Mark;
  });
}

/** The passes, counted from zero, at which the daemon looked at the world. */
function looksAt(trace: readonly Mark[]): number[] {
  const found: number[] = [];
  let passes = 0;
  for (const mark of trace) {
    if (mark.kind === "discover") found.push(passes);
    else passes += 1;
  }
  return found;
}

const passTimes = (trace: readonly Mark[]): number[] =>
  trace.flatMap((mark) => (mark.kind === "pass" ? [mark.at] : []));

function engineModule(trace: string, options: ProbeOptions): string {
  const failure = options.miss === undefined ? "" : `throw new Error(${JSON.stringify(options.miss)});`;
  return [
    'import fs from "node:fs";',
    `const trace = ${JSON.stringify(trace)};`,
    'const mark = (line) => fs.appendFileSync(trace, `${line}\\n`);',
    "let passes = 0;",
    "export const plugin = {",
    '  name: "@acme/plugin-discovery-probe",',
    "  register(registry) {",
    "    registry.engine({",
    `      async discover() { mark("discover"); ${failure} return []; },`,
    "      async tick() {",
    "        passes += 1;",
    '        mark(`pass:${Date.now()}`);',
    `        if (passes === ${options.stoppedOn ?? 0}) return { kind: "stopped", reason: "the handbrake is on" };`,
    `        if (passes <= ${options.worked ?? 0}) return { kind: "worked", workId: "PROBE-1", from: "a", to: "b", why: "one move" };`,
    '        return { kind: "idle" };',
    "      },",
    "    });",
    "  },",
    "};",
  ].join("\n");
}

function workflowAt(directory: string, name: string): string {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "workflow.mmd"), "stateDiagram-v2\n    [*] --> done\n    done --> [*]\n");
  const entry = path.join(directory, "index.mjs");
  fs.writeFileSync(
    entry,
    [
      `import { defineWorkflow, settled } from ${JSON.stringify(CORE)};`,
      "export const plugin = defineWorkflow({",
      `  name: ${JSON.stringify(name)},`,
      `  pluginName: "@acme/workflow-${name}",`,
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
  return entry;
}

function profileBlock(home: string, profile: string, engine: string): string[] {
  const entry = workflowAt(path.join(home, "workflows", profile), profile);
  return [
    `  ${profile}:`,
    `    workflow: ${JSON.stringify(entry)}`,
    `    plugins: [${JSON.stringify(entry)}, ${JSON.stringify(engine)}]`,
  ];
}

/** A machine holding one probe profile, with an engine that writes down what it was asked. */
function probe(options: ProbeOptions = {}): Probe {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-discovery-"));
  const trace = path.join(home, "trace.log");
  const engine = path.join(home, "engine.mjs");
  fs.writeFileSync(engine, engineModule(trace, options));

  fs.writeFileSync(
    path.join(home, "config.yaml"),
    [
      "workflows:",
      ...profileBlock(home, "probe", engine),
      "defaultWorkflow: probe",
      "autoUpdate:",
      "  enabled: false",
      "notify:",
      "  hermes: null",
      "  inbox: false",
      ...(options.skip === undefined ? [] : [`discoverySkipLoops: ${options.skip}`]),
      "",
    ].join("\n"),
  );
  fs.mkdirSync(path.join(home, "profiles", "probe"), { recursive: true });

  return { home, trace };
}

const envFor = (home: string): NodeJS.ProcessEnv => ({ ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none" });

interface Child {
  readonly process: ChildProcess;
  readonly said: () => string;
  readonly ended: Promise<number | null>;
}

/** The loop, in the foreground, as `amy start` runs it. */
function daemon(home: string, profile = "probe", extra: readonly string[] = []): Child {
  let said = "";
  const child = spawn(process.execPath, [CLI, "--workflow", profile, "daemon", "--every", "1", ...extra], {
    env: envFor(home),
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk: Buffer) => (said += chunk.toString()));
  child.stderr!.on("data", (chunk: Buffer) => (said += chunk.toString()));
  const ended = new Promise<number | null>((resolve) => child.once("close", (code) => resolve(code)));
  return { process: child, said: () => said, ended };
}

async function until(what: () => boolean, why: string, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (what()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${why}`);
}

async function passesSoFar(trace: string, count: number): Promise<Mark[]> {
  await until(() => marks(trace).filter((mark) => mark.kind === "pass").length >= count, `${count} pass(es)`);
  return marks(trace);
}

async function stop(child: Child): Promise<void> {
  if (child.process.exitCode !== null || child.process.signalCode !== null) return child.ended.then(() => {});
  child.process.kill("SIGTERM");
  await child.ended;
}

describe("how often the daemon looks at the world", () => {
  it("daemon_discovery_cadence", async () => {
    // Nothing named: the first pass, then one after every three work passes,
    // and a look that ran out of time is still that pass's look — the cadence
    // does not ask the world again at once.
    const defaulted = probe({ miss: "cadence.probe did not answer within 5 ms" });
    const plain = daemon(defaulted.home);
    try {
      const trace = await passesSoFar(defaulted.trace, 9);
      expect(looksAt(trace)).toEqual([0, 4, 8]);
      expect(trace.filter((mark) => mark.kind === "pass")).toHaveLength(9);
    } finally {
      await stop(plain);
    }

    // Zero: every work pass looks, and each of them ticks exactly once.
    const every = probe({ skip: 0 });
    const eager = daemon(every.home);
    try {
      const trace = await passesSoFar(every.trace, 3);
      expect(looksAt(trace)).toEqual([0, 1, 2]);
    } finally {
      await stop(eager);
    }

    // One skip: the second look is the third work pass, then the fifth.
    const spaced = probe({ skip: 1 });
    const twice = daemon(spaced.home);
    try {
      const trace = await passesSoFar(spaced.trace, 5);
      expect(looksAt(trace)).toEqual([0, 2, 4]);
    } finally {
      await stop(twice);
    }
  }, 120_000);

  it("manual_commands_still_discover", async () => {
    // A setting that skips six passes is the daemon's; a command somebody typed
    // looks at the world before it moves anything.
    const machine = probe({ skip: 6, worked: 1 });

    const tick = spawn(process.execPath, [CLI, "--workflow", "probe", "tick"], { env: envFor(machine.home) });
    expect(await new Promise((resolve) => tick.once("close", resolve))).toBe(0);
    expect(marks(machine.trace)).toEqual([
      { kind: "discover" },
      { kind: "pass", at: expect.any(Number) },
    ]);

    // `run` looks before every tick it makes, and stops where it always did.
    const run = spawn(process.execPath, [CLI, "--workflow", "probe", "run", "--max", "5"], { env: envFor(machine.home) });
    expect(await new Promise((resolve) => run.once("close", resolve))).toBe(0);
    const trace = marks(machine.trace);
    expect(trace.filter((mark) => mark.kind === "discover")).toHaveLength(3);
    expect(trace.filter((mark) => mark.kind === "pass")).toHaveLength(3);
    expect(trace.map((mark) => mark.kind)).toEqual(["discover", "pass", "discover", "pass", "discover", "pass"]);
  }, 60_000);

  it("daemon_discovery_counter_is_local", async () => {
    // Two loops on two machines: neither one's count moves the other's.
    const machine = probe();
    const sibling = probe();
    const first = daemon(machine.home, "probe");
    const second = daemon(sibling.home, "probe");
    try {
      await passesSoFar(machine.trace, 1);
      await passesSoFar(sibling.trace, 1);
      expect(looksAt(marks(machine.trace)), "this loop looks on its first pass").toEqual([0]);
      expect(looksAt(marks(sibling.trace)), "the sibling looks on its own first pass").toEqual([0]);

      // A pause is iterations that do no work: they spend no skip, so the
      // cadence carries on where it stopped rather than two passes later.
      fs.writeFileSync(path.join(machine.home, "PAUSED"), "a person asked the loop to wait\n");
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      fs.rmSync(path.join(machine.home, "PAUSED"));
      const trace = await passesSoFar(machine.trace, 9);
      expect(looksAt(trace), "the pause spent no skip").toEqual([0, 4, 8]);
    } finally {
      await stop(first);
      await stop(second);
    }

    // The count belongs to the process: a restart looks on its first pass.
    const restarted = marks(machine.trace).length;
    const again = daemon(machine.home, "probe");
    try {
      const trace = await passesSoFar(machine.trace, restarted === 0 ? 1 : 10);
      expect(looksAt(trace.slice(restarted))).toEqual([0]);
    } finally {
      await stop(again);
    }

    // A workflow that did not mount runs no work pass at all, so nothing looks.
    const unmounted = fs.mkdtempSync(path.join(os.tmpdir(), "amy-unmounted-"));
    fs.writeFileSync(
      path.join(unmounted, "config.yaml"),
      [
        "workflows:",
        "  probe:",
        `    workflow: ${JSON.stringify(path.join(unmounted, "not-yet"))}`,
        "defaultWorkflow: probe",
        "autoUpdate:",
        "  enabled: false",
        "",
      ].join("\n"),
    );
    fs.mkdirSync(path.join(unmounted, "profiles", "probe"), { recursive: true });
    const idle = daemon(unmounted, "probe", ["--supervised"]);
    try {
      await until(() => idle.said().includes("until the workflow mounts"), "the loop waiting for its workflow");
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(fs.existsSync(path.join(unmounted, "trace.log"))).toBe(false);
    } finally {
      await stop(idle);
    }
  }, 180_000);

  it("daemon_discovery_reporting_and_wait", async () => {
    const machine = probe({ miss: "probe.test did not answer within 5 ms", stoppedOn: 2 });
    const loop = daemon(machine.home);
    try {
      const trace = await passesSoFar(machine.trace, 9);
      const looked = looksAt(trace);
      expect(looked).toEqual([0, 4, 8]);

      // Each look that ran out of time is said, once; a skipped pass is not a
      // miss, so there are as many reports as looks. The last pass is marked
      // in the trace before its report crosses the output pipe, so wait for
      // the reports rather than reading mid-pipe.
      const missLines = () => loop.said().split("\n").filter((line) => line.includes("discovery ran out of time"));
      await until(() => missLines().length >= looked.length, `${looked.length} discovery miss report(s)`);
      const misses = missLines();
      expect(misses).toHaveLength(looked.length);
      expect(misses[0]).toContain("discovery ran out of time: probe.test did not answer within 5 ms; the work already queued still moved");

      // The idle wait is still the one configured, after an idle pass and after
      // a stopped one.
      const times = passTimes(trace);
      const gaps = times.slice(1).map((at, index) => at - times[index]!);
      expect(Math.min(...gaps), `passes ${gaps.join(", ")} ms apart`).toBeGreaterThanOrEqual(900);
    } finally {
      await stop(loop);
    }
  }, 120_000);
});

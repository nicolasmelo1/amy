import { describe, expect, it } from "vitest";
import { PRESENTATIONS, type Presentation } from "../../src/operations/present.js";

const draw = (name: string, output: unknown): readonly { stream: string; text: string }[] => {
  const renderer: Presentation | undefined = PRESENTATIONS[name];
  expect(renderer, `no renderer named ${name}`).toBeDefined();
  return renderer!(output, false);
};

const texts = (lines: readonly { text: string }[]): string[] => lines.map((line) => line.text);

describe("every named renderer is a pure projection over the operation's output", () => {
  it("draws each move kind in the words the command has always used", () => {
    const moved = (move: unknown): readonly { stream: string; text: string }[] => draw("work-tick", { moved: move });
    expect(texts(moved({ kind: "idle" }))).toEqual(["nothing due"]);
    expect(texts(moved({ kind: "stopped", reason: "by hand" }))).toEqual(["stopped: by hand"]);
    expect(
      texts(moved({ kind: "worked", workId: "A-1", from: "OPEN", to: "DONE", plan: "finish", why: "done" })),
    ).toEqual(["A-1  OPEN -> DONE  done"]);
    expect(
      texts(moved({ kind: "worked", workId: "A-2", from: "OPEN", to: "OPEN", plan: "note", why: "noted", retryAfterMs: 5000 })),
    ).toEqual(["A-2  OPEN  noted (looking again in 5s)"]);
    expect(texts(moved({ kind: "parked", workId: "A-3", state: "OPEN", reason: "budget spent", retryAfterMs: 30000 }))).toEqual([
      "A-3  OPEN  parked: budget spent (looking again in 30s)",
    ]);
    expect(moved({ kind: "failed", workId: "A-4", state: "OPEN", error: "the agent refused" })).toEqual([
      { stream: "stderr", text: "A-4  OPEN  failed: the agent refused" },
    ]);
  });

  it("renders a tick's discovery miss, its queued work and its move", () => {
    expect(
      texts(
        draw("work-tick", {
          found: ["A-1"],
          moved: { kind: "worked", workId: "A-1", from: "OPEN", to: "DONE", plan: "finish", why: "done" },
          missed: { host: "tracker", deadlineMs: 250 },
        }),
      ),
    ).toEqual([
      "discovery ran out of time: tracker did not answer within 250 ms; the work already queued still moved",
      "queued A-1",
      "A-1  OPEN -> DONE  done",
    ]);
    expect(texts(draw("work-tick", { moved: { kind: "idle" } }))).toEqual(["nothing due"]);
  });

  it("renders every step of a run, its stop and its ceiling", () => {
    const run = draw("work-run", {
      processed: 1,
      max: 3,
      steps: [
        {
          found: ["A-1"],
          moved: { kind: "worked", workId: "A-1", from: "OPEN", to: "DONE", plan: "finish", why: "done" },
          missed: { host: "tracker", deadlineMs: 250 },
        },
      ],
      stopped: true,
      stopReason: "by hand",
    });
    expect(texts(run)).toEqual([
      "discovery ran out of time: tracker did not answer within 250 ms; the work already queued still moved",
      "queued A-1",
      "A-1  OPEN -> DONE  done",
      "stopping: by hand",
      "stopped after 1 moves",
    ]);
    expect(texts(draw("work-run", { processed: 1, steps: [{ found: [], moved: { kind: "idle" } }] }))).toEqual(["nothing due"]);
    expect(texts(draw("work-run", { processed: 0, steps: [] }))).toEqual(["stopped after 0 moves"]);
    expect(texts(draw("work-run", { processed: 0, steps: [{ found: [], moved: { kind: "stopped", reason: "idle" } }], stopped: true }))).toEqual([
      "stopped: idle",
      "stopping: stopped by hand",
    ]);
  });

  it("draws the smaller commands", () => {
    expect(texts(draw("work-look", { message: "A-1 now due" }))).toEqual(["A-1 now due"]);
    expect(texts(draw("work-look", {}))).toEqual([]);
    expect(texts(draw("discover", { discovered: 1, items: ["A-1"] }))).toEqual(["queued A-1"]);
    expect(texts(draw("discover", { discovered: 0, items: [] }))).toEqual(["nothing new to queue"]);
    expect(texts(draw("queue-prune", { pruned: 2, retiredBriefs: 1, days: 7 }))).toEqual([
      "removed 2 finished item(s) and 1 retired brief(s) older than 7 day(s)",
    ]);
    expect(texts(draw("queue-recover", { recovered: 3 }))).toEqual(["returned 3 abandoned item(s)"]);
    expect(texts(draw("contract", { operationCount: 7 }))).toEqual(["the contract builds: 7 operation(s)"]);
    expect(texts(draw("contract", { documentJson: "{}", operationCount: 7 }))).toEqual(["{}"]);
    expect(texts(draw("config-explain", { lines: ["a = 1"], problems: ["bad"] }))).toEqual(["a = 1", "bad"]);
    expect(texts(draw("config-explain", { entries: ["b = 2"] }))).toEqual(["b = 2"]);
    expect(texts(draw("config-explain", {}))).toEqual([]);
  });

  it("draws the doctor's findings and its count", () => {
    expect(texts(draw("doctor", { ok: true, findings: ["ok   config file"] }))).toEqual(["ok   config file", "", "ready"]);
    expect(texts(draw("doctor", { ok: false, findings: ["FAIL config file"], problems: 1 }))).toEqual([
      "FAIL config file",
      "",
      "1 problem(s) to fix before running.",
    ]);
    expect(texts(draw("doctor", { ok: false, findings: ["FAIL config file"] }))).toEqual([
      "FAIL config file",
      "",
      "1 problem(s) to fix before running.",
    ]);
  });

  it("draws both inventories", () => {
    const plugins = draw("plugin-list", {
      plugins: ["@amykit/a"],
      source: "the config",
      entries: [{ spec: "@amykit/a", loaded: true, version: "0.1.0" }, { spec: "@amykit/b", loaded: false }],
      problems: ["@amykit/b: refused"],
      installed: ["@amykit/a", "@amykit/z"],
      mountedCount: 1,
      assembled: { ports: 2, actions: 3, contributions: 4, workflow: "errand", problems: [] },
    });
    expect(texts(plugins)).toEqual([
      "1 plugin(s) to mount, from the config:",
      "",
      "  ok   @amykit/a  0.1.0",
      "  FAIL @amykit/b",
      "  @amykit/b: refused",
      "",
      "2 installed, 1 mounted",
      "installed but not mounted: @amykit/z",
      "",
      "assembled: 2 port(s), 3 action(s), 4 contribution(s)",
      "workflow: errand",
    ]);
    expect(
      texts(
        draw("plugin-list", {
          plugins: ["@amykit/a"],
          assembled: { ports: 0, actions: 0, contributions: 0, problems: ["missing port"] },
        }),
      ),
    ).toContain("  missing port");
    expect(texts(draw("plugin-list", { plugins: [] }))).toContain("0 installed, 0 mounted");

    expect(
      texts(draw("workflow-list", { workflows: ["errand"], items: [{ name: "errand", spec: "@amykit/workflow-errand", records: 2, marks: ["default"] }] })),
    ).toEqual([
      `${"errand".padEnd(18)} ${"@amykit/workflow-errand".padEnd(32)} ${String(2).padStart(3)} record(s)  default`,
    ]);
    expect(texts(draw("workflow-list", { workflows: ["errand"] }))).toHaveLength(1);
  });

  it("draws the briefs", () => {
    expect(
      texts(
        draw("brief-sections", {
          sections: [
            { phase: "brief", section: "goal" },
            { phase: null, section: "notes" },
          ],
        }),
      ),
    ).toEqual(["brief/  goal", "notes"]);
    expect(texts(draw("brief-show", { id: "B-1", revision: 2, explains: ["A-1"], text: "body" }))).toEqual([
      "B-1, revision 2, explaining A-1",
      "",
      "body",
    ]);
    expect(texts(draw("brief-show", { id: "B-2", content: "other" }))).toEqual(["B-2, revision 0, explaining ", "", "other"]);
    expect(texts(draw("brief-show", { id: "B-3" }))).toEqual(["B-3, revision 0, explaining ", "", ""]);
    expect(texts(draw("brief-write", { id: "B-1", section: "goal", written: true, revision: 3 }))).toEqual([
      "wrote `goal` to B-1, revision 3",
    ]);
    expect(texts(draw("brief-write", { id: "B-1", section: "goal", written: false, revision: 3 }))).toEqual([
      "`goal` already says that in B-1, revision 3: nothing written",
    ]);
    expect(texts(draw("brief-check", { id: "B-1", ok: true, revision: 0 }))).toEqual([
      "no brief `B-1` is stored yet: every section is still to answer",
      "B-1, revision 0: ready — every phase's check accepts it",
    ]);
    expect(
      texts(
        draw("brief-check", {
          id: "B-1",
          ok: false,
          revision: 2,
          refusals: [
            { phase: "brief", section: "goal", rule: "says nothing" },
            { phase: null, rule: "no workflow" },
          ],
          next: { phase: null, section: "goal" },
        }),
      ),
    ).toEqual(["refused  brief/ goal: says nothing", "refused  no workflow", "next: goal"]);
    expect(
      texts(
        draw("brief-check", {
          id: "B-1",
          ok: false,
          revision: 2,
          refusals: [{ phase: "brief", section: "goal", rule: "still" }],
          next: { phase: "brief", section: "goal" },
        }),
      ),
    ).toEqual(["refused  brief/ goal: still", "next: brief/ goal"]);
  });

  it("draws the machine's own commands, the budget and the workflow tools", () => {
    expect(texts(draw("machine-start", { resumed: true, message: "started errand: pid 1", log: "/tmp/daemon.log" }))).toEqual([
      "released the handbrake",
      "started errand: pid 1",
      "Watch it: tail -f /tmp/daemon.log",
    ]);
    expect(texts(draw("machine-start", { resumed: false, message: "already running: pid 1" }))).toEqual(["already running: pid 1"]);
    expect(texts(draw("machine-stop", { message: "stopped errand" }))).toEqual(["stopped errand"]);
    expect(texts(draw("budget", { report: "spent $0.00\nnew work: allowed" }))).toEqual(["spent $0.00", "new work: allowed"]);
    expect(texts(draw("budget", {}))).toEqual([]);
    expect(texts(draw("workflow-new", { name: "oncall", directory: "/tmp/oncall" }))).toEqual([
      "wrote /tmp/oncall",
      "check it with: amy workflow check oncall",
    ]);
    expect(texts(draw("workflow-add", { name: "mine", directory: "/tmp/mine", entry: "index.ts" }))).toEqual([
      "copied into /tmp/mine",
      'import { plugin } from "./index.ts" in mine, and bind a call state to it with `call(plugin)`',
    ]);
    expect(texts(draw("workflow-add", {}))).toEqual([
      "copied into ",
      'import { plugin } from "./" in , and bind a call state to it with `call(plugin)`',
    ]);
    expect(
      texts(draw("workflow-check", { summary: "errand passed", stubs: ["OPEN"], drawnNotWalked: [{ from: "OPEN", to: "DONE" }] })),
    ).toEqual(["not written yet: the decision for OPEN", "drawn, not walked: OPEN → DONE", "errand passed"]);
    expect(texts(draw("workflow-check", { summary: "errand passed" }))).toEqual(["errand passed"]);
    expect(texts(draw("workflow-patch", { summary: "applied 1" }))).toEqual(["applied 1"]);
    expect(texts(draw("setup-start", {}))).toEqual([]);
  });

  it("draws a status through the same view the human page shows", () => {
    const minimal = texts(draw("status", { all: false }));
    expect(minimal.length).toBeGreaterThan(0);
    const full = draw("status", {
      all: true,
      at: "2026-01-01T00:00:00.000Z",
      home: "/tmp/home",
      profile: "errand",
      workflow: "@amykit/workflow-errand",
      mounted: true,
      problems: [],
      states: ["OPEN", "DONE"],
      waitingStates: [],
      terminalStates: ["DONE"],
      records: [{ id: "T-1", state: "OPEN", waiting: false, finished: false, repo: null, pullRequest: null, updatedAt: "2026-01-01T00:00:00.000Z", attempts: 0, history: [] }],
      queue: { due: 1, pending: 2, running: 1, finished: 3 },
      phases: [{ phase: "brief", absent: false, reason: null }],
      loop: null,
      paused: true,
      pauseReason: "by hand",
      notes: 1,
      needsInput: 0,
      usage: [],
    });
    expect(full.length).toBeGreaterThan(0);
    const pausedWithoutReason = draw("status", { paused: true, queue: { due: 0, pending: 0, running: 0, finished: 0 }, loop: null });
    expect(pausedWithoutReason.length).toBeGreaterThan(0);
  });
});

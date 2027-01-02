import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HostServices, WORKFLOW_RUNTIME, mount, unmetNeeds, type Plugin, type Workflow } from "@amykit/core";
import { load } from "../src/loader.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { Profile, recommendedFor } from "../src/profiles.js";
import { pluginSlices } from "../src/slices.js";
import { printingChild } from "@amykit/test-fixtures";

// The programmatic mount entry is the one path a profile assembles through:
// wrapped, not replaced, so the same call records that it was asked.
vi.mock("@amykit/services", async (original) => {
  const services = await original<typeof import("@amykit/services")>();
  const entry = (services as unknown as { mountMachine?: (...args: unknown[]) => unknown }).mountMachine;
  return { ...services, mountMachine: vi.fn(entry) };
});

/** The workflow these plugins are chosen for, named the way a config names it. */
const TICKETS: Profile = {
  name: "tickets",
  workflow: "@amykit/workflow-ticket-to-qa",
  plugins: [],
  takesNotes: false,
  takesTasks: false,
  settings: { repliesOn: ["conversation", "tracker"], qaStatusName: "In QA", escalation: { scale: { patient: 3, normal: 2, immediate: 1 }, rungs: 3, origins: { gate: { level: "normal", beyond: "immediate", findingsAt: 3 }, thread: { level: "normal", beyond: "immediate", findingsAt: 3 }, "self-review": { level: "normal", beyond: "immediate", findingsAt: 3 }, owner: { level: "immediate" } } } },
};

const ROSTER = {
  confirmedOn: "2026-09-03",
  reviewers: [{ tracker: "ada@example.test", host: "ada", available: true }],
  qa: { tracker: "grace@example.test", host: "grace", available: true },
};

const CONFIG = {
  ...DEFAULT_CONFIG,
  repos: ["acme/widgets"],
  defaultBranch: "dev",
  gate: { "acme/widgets": ["npm test"] },
  notify: { hermes: "slack:ops", inbox: true },
};

/**
 * Mounts the set a fresh install runs with.
 *
 * This is the test that says the ten plugin wrappers actually register what
 * they claim to. A wrapper that mounts nothing passes every unit test in its
 * own package and leaves the machine with no agent.
 */
describe("assembling the built-in set", () => {
  let root: string;
  let host: HostServices;
  let previousKey: string | undefined;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-assemble-"));
    previousKey = process.env.LINEAR_API_KEY;
    process.env.LINEAR_API_KEY = "lin_api_test";
    host = {
      runner: {
        run: async (command, args) => ({
          ok: true,
          exitCode: 0,
          stdout: command === "codex" && args[0] === "--version" ? "codex-cli 0.177.4" : "",
          stderr: "",
        }),
        // A host's runner starts children, which is what a watched Claude run
        // is ended through: this one prints the answer `run` would have given.
        spawn: (command, args) => printingChild((prompt) => host.runner.run(command, args, { stdin: prompt })),
      },
      now: () => new Date("2026-09-03T12:00:00.000Z"),
      paths: { state:  path.join(root, ".amy") },
    };
  });

  afterEach(() => {
    if (previousKey === undefined) delete process.env.LINEAR_API_KEY;
    else process.env.LINEAR_API_KEY = previousKey;
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function assemble(config = CONFIG) {
    const loaded = await load(recommendedFor(TICKETS));
    expect(loaded.problems).toEqual([]);

    const roster = {
      name: "@amykit/cli",
      register: (r: Parameters<(typeof loaded.plugins)[0]["register"]>[0]) =>
        r.contribute("workflow-data", "roster", { read: () => ROSTER }),
    };

    return mount([...loaded.plugins, roster], pluginSlices(config, TICKETS), host);
  }

  it("assembles without a single problem", async () => {
    const outcome = await assemble();

    expect(outcome.ok).toBe(true);
  });

  it("mounts every port the workflow's actions need", async () => {
    const outcome = await assemble();
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));

    expect([...outcome.mounted.ports.keys()].sort()).toEqual([
      "agent",
      // The briefs a grooming workflow writes and every later step reads,
      // mounted unconditionally by the store plugin: a port with nothing
      // behind it is a boot refusal, and the store costs one empty directory.
      "brief",
      "code-host",
      // The same tracker provider exposes feature discovery as a separate,
      // workflow-neutral port so a grooming workflow does not depend on this
      // ticket lifecycle.
      "feature",
      "gate",
      // The notes are mounted in both profiles: this one writes them when it
      // gives up, the other one reads them.
      "notes",
      "notifier",
      // The channel's own knowledge, asked rather than re-derived: whether a
      // delivery target is reachable.
      "notify",
      "queue",
      "store",
      "tracker",
      // The workspace the checkouts answer through, and the worktrees beside
      // it: the workplace is the file-worktree plugin's, and both ports cost
      // one empty directory.
      "workspace",
      "worktree",
    ]);
  });

  it("leaves nothing the workflow named unmet", async () => {
    const outcome = await assemble();
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));

    expect(unmetNeeds(outcome.mounted, outcome.mounted.workflow!)).toEqual([]);
  });

  it("mounts one workflow, and it is the one that drives a ticket", async () => {
    const outcome = await assemble();

    expect(outcome.ok === true && outcome.mounted.workflow?.name).toBe("ticket-to-qa");
  });

  it("collects a channel from each plugin that has one", async () => {
    const outcome = await assemble();
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));

    // Two, not three: the tracker channel is gone. It commented every
    // progress notice on the ticket under the operator's own name, and a
    // tracker comment is for a question that needs a person.
    expect([...outcome.mounted.contributions.get("notify-channel")!.keys()].sort()).toEqual([
      "hermes",
      "inbox",
    ]);
  });

  it("mounts an engine, which is what advances anything at all", async () => {
    const outcome = await assemble();

    expect(outcome.ok === true && typeof outcome.mounted.engine?.tick).toBe("function");
  });

  it("refuses to mount the tracker without its key, and says which plugin", async () => {
    delete process.env.LINEAR_API_KEY;

    const outcome = await assemble();

    expect(outcome.ok).toBe(false);
    expect(outcome.ok === false && outcome.problems[0]).toContain(
      "@amykit/plugin-linear: failed to mount — LINEAR_API_KEY is not set",
    );
  });

  it("announces down every channel that was contributed", async () => {
    const outcome = await assemble();
    if (!outcome.ok) throw new Error(outcome.problems.join("; "));

    const notifier = outcome.mounted.ports.get("notifier") as {
      announce: (a: { text: string; workId: string; state: string }) => Promise<void>;
    };

    // The fan-out reads its channels when it announces, not when it mounted,
    // which is the only reason it can see channels listed after it.
    await expect(
      notifier.announce({ text: "hello", workId: "ACME-1", state: "CLARIFYING" }),
    ).resolves.toBeUndefined();
  });

  it("delegates assembly to the programmatic mount entry", async () => {
    const { mountMachine } = (await import("@amykit/services")) as unknown as { mountMachine: ReturnType<typeof vi.fn> };
    const { assembleProfile } = await import("../src/assemble.js");
    mountMachine.mockClear();
    mountMachine.mockResolvedValueOnce({ ok: false, problems: ["the programmatic mount entry refused"] });

    const loaded = await load(recommendedFor(TICKETS));
    expect(loaded.problems).toEqual([]);
    const outcome = await assembleProfile(root, CONFIG, TICKETS, {
      runner: host.runner,
      load: async () => loaded,
      log: () => ({ append: () => {}, read: () => [] }),
      host: [],
      readOnly: true,
    });

    expect(outcome).toEqual({ ok: false, problems: ["the programmatic mount entry refused"] });
    expect(mountMachine).toHaveBeenCalledTimes(1);
    const asked = mountMachine.mock.calls[0]![0] as {
      workflow?: { name?: string };
      host?: { paths?: { state?: string } };
      slices?: unknown;
    };
    expect(asked.workflow?.name).toBe("@amykit/workflow-ticket-to-qa");
    expect(asked.host?.paths?.state).toBe(root);
    expect(asked.slices).toBeTypeOf("object");
  });

  it("keeps the plugin order the CLI loaded when it mounts", async () => {
    const { assembleProfile } = await import("../src/assemble.js");
    const probe = { ready: true };
    const provider: Plugin = {
      name: "@amykit/plugin-toy-provider",
      register: (r) => r.port("probe", probe),
    };
    const toy: Workflow = {
      name: "toy",
      states: ["START", "DONE"],
      waitingStates: [],
      initialState: "START",
      terminalStates: ["DONE"],
      plan: () => ({ kind: "settled", why: "toy" }),
    };
    let consulted: unknown;
    const workflowPlugin: Plugin & { readonly workflow: Workflow } = {
      name: "@amykit/workflow-toy",
      workflow: toy,
      register(r, ctx) {
        consulted = ctx.port("probe");
        if (consulted === undefined) {
          throw new Error("the workflow consults the probe port while it registers, and nothing mounted it yet");
        }
        r.workflow(toy);
        r.contribute(WORKFLOW_RUNTIME, toy.name, { actions: {} });
      },
    };
    const engine: Plugin = {
      name: "@amykit/plugin-toy-engine",
      register: (r) => r.engine({ discover: async () => [], tick: async () => ({ kind: "idle" }) }),
    };
    const plugins: Plugin[] = [provider, workflowPlugin, engine];
    const profile: Profile = {
      name: "toy",
      workflow: workflowPlugin.name,
      plugins: plugins.map((one) => one.name),
      takesNotes: false,
      takesTasks: false,
      settings: {},
    };
    const outcome = await assembleProfile(root, CONFIG, profile, {
      runner: host.runner,
      load: async () => ({ plugins, problems: [], bySpec: new Map(plugins.map((one) => [one.name, one])) }),
      log: () => ({ append: () => {}, read: () => [] }),
      host: [],
      readOnly: true,
    });

    expect(outcome.ok).toBe(true);
    expect(consulted).toBe(probe);
  });
});

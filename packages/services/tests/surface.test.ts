import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import yaml from "yaml";

const repository = path.resolve(import.meta.dirname, "../../..");
const tsx = path.join(repository, "node_modules/.bin/tsx");
const gateScript = path.join(repository, "packages/services/gates/the-surface-is-the-registry.ts");
const surfaceFile = path.join(repository, "packages/services/surface.yaml");
const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** The surface the plan declares as the repository holds it, or {} when it has none yet. */
function declared(): { operations: Record<string, unknown>[]; views: Record<string, unknown>[] } {
  const text = fs.existsSync(surfaceFile) ? fs.readFileSync(surfaceFile, "utf8") : "";
  expect(text).not.toBe("");
  const parsed = yaml.parse(text) as { operations?: Record<string, unknown>[]; views?: Record<string, unknown>[] } | null;
  return { operations: parsed?.operations ?? [], views: parsed?.views ?? [] };
}

/** One operation as surface.yaml lists it: id, domain, method, path, cli, localOnly, writes, plan, status. */
type Row = readonly [string, string, string, string, readonly (readonly string[])[], boolean, readonly string[], string, string];

const OPERATIONS: readonly Row[] = [
  ["getCompatibility", "session", "get", "/v1/compatibility", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["openSession", "session", "post", "/v1/sessions", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["closeSession", "session", "delete", "/v1/sessions/{sessionId}", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["streamSession", "session", "get", "/v1/sessions/{sessionId}/stream", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["listViews", "views", "get", "/v1/views", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["subscribeView", "views", "post", "/v1/views/{viewId}/subscriptions", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["unsubscribeView", "views", "delete", "/v1/views/subscriptions/{subscriptionId}", [], false, [], "plans/the-window-is-served.md", "planned"],
  ["pokeWork", "work", "post", "/v1/work/{profile}/{workId}/pokes", [["poke"]], false, ["queue"], "plans/the-window-is-served.md", "planned"],
  ["getHandbrake", "machine", "get", "/v1/machine/handbrake", [], false, [], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["setHandbrake", "machine", "put", "/v1/machine/handbrake", [["pause"], ["resume"]], false, ["stop-switch", "event-log"], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["getWorkflowDiagram", "workflows", "get", "/v1/workflows/{profile}/diagram", [["workflow", "export"]], false, [], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["saveWorkflowDiagram", "workflows", "put", "/v1/workflows/{profile}/diagram", [], true, ["workflow"], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["removeWorkflow", "workflows", "delete", "/v1/workflows/{profile}", [["remove"]], true, ["config"], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["getConfig", "settings", "get", "/v1/settings/config", [], true, [], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["saveConfig", "settings", "put", "/v1/settings/config", [], true, ["config"], "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["setRemoteAccess", "settings", "put", "/v1/settings/remote", [], true, ["remote-access"], "plans/the-window-is-served.md", "planned"],
  ["listDevices", "devices", "get", "/v1/devices", [], true, [], "plans/the-window-is-served.md", "planned"],
  ["unpairDevice", "devices", "delete", "/v1/devices/{deviceId}", [], true, ["pairing"], "plans/the-window-is-served.md", "planned"],
  ["listPairingRequests", "devices", "get", "/v1/devices/requests", [], true, [], "plans/the-window-is-served.md", "planned"],
  ["approvePairing", "devices", "post", "/v1/devices/requests/{requestId}", [], true, ["pairing"], "plans/the-window-is-served.md", "planned"],
  ["setDeviceActing", "devices", "put", "/v1/devices/{deviceId}/acting", [], true, ["pairing"], "plans/the-window-is-served.md", "planned"],
  ["listActions", "actions", "get", "/v1/actions", [], false, [], "plans/the-window-takes-plugins.md", "planned"],
  ["runAction", "actions", "post", "/v1/actions/{action}", [], false, [], "plans/the-window-takes-plugins.md", "planned"],
  ["listHarnesses", "asks", "get", "/v1/asks/harnesses", [], false, [], "plans/a-conversation-before-the-work.md", "planned"],
  ["startAsk", "asks", "post", "/v1/asks", [], true, ["ask"], "plans/a-conversation-before-the-work.md", "planned"],
  ["listAsks", "asks", "get", "/v1/asks", [], false, [], "plans/a-conversation-before-the-work.md", "planned"],
  ["getAsk", "asks", "get", "/v1/asks/{askId}", [], false, [], "plans/a-conversation-before-the-work.md", "planned"],
  ["addAskTurn", "asks", "post", "/v1/asks/{askId}/turns", [], true, ["ask", "event-log"], "plans/a-conversation-before-the-work.md", "planned"],
  ["getThread", "threads", "get", "/v1/threads/{profile}/{workId}", [], false, [], "plans/a-conversation-before-the-work.md", "planned"],
  ["addThreadTurn", "threads", "post", "/v1/threads/{profile}/{workId}/turns", [], false, ["thread"], "plans/a-conversation-before-the-work.md", "planned"],
  ["searchTickets", "grooming", "get", "/v1/grooming/tickets", [], false, [], "plans/grooming-happens-in-the-window.md", "planned"],
  ["startGrooming", "grooming", "post", "/v1/grooming/sessions", [], true, ["brief"], "plans/grooming-happens-in-the-window.md", "planned"],
  ["getGrooming", "grooming", "get", "/v1/grooming/sessions/{groomingId}", [], false, [], "plans/grooming-happens-in-the-window.md", "planned"],
  ["addGroomingTurn", "grooming", "post", "/v1/grooming/sessions/{groomingId}/turns", [], true, ["brief"], "plans/grooming-happens-in-the-window.md", "planned"],
  ["receiveGitHubEvent", "events", "post", "/v1/events/github", [], false, ["queue", "event-log"], "plans/an-event-is-a-reason-to-look.md", "planned"],
  ["receiveLinearEvent", "events", "post", "/v1/events/linear", [], false, ["queue", "event-log"], "plans/an-event-is-a-reason-to-look.md", "planned"],
  ["listEventSources", "events", "get", "/v1/events/sources", [], false, [], "plans/an-event-is-a-reason-to-look.md", "planned"],
  ["listOpeners", "workplace", "get", "/v1/workplace/{profile}/{workId}/openers", [], false, [], "plans/the-workplace-opens-where-you-work.md", "planned"],
  ["runOpener", "workplace", "post", "/v1/workplace/{profile}/{workId}/openers/{opener}", [], true, [], "plans/the-workplace-opens-where-you-work.md", "planned"],
  ["openShell", "workplace", "post", "/v1/workplace/{profile}/{workId}/shells", [], true, [], "plans/the-workplace-opens-where-you-work.md", "planned"],
  ["writeShell", "workplace", "post", "/v1/workplace/shells/{shellId}/input", [], true, [], "plans/the-workplace-opens-where-you-work.md", "planned"],
  ["resizeShell", "workplace", "put", "/v1/workplace/shells/{shellId}/size", [], true, [], "plans/the-workplace-opens-where-you-work.md", "planned"],
  ["closeShell", "workplace", "delete", "/v1/workplace/shells/{shellId}", [], true, [], "plans/the-workplace-opens-where-you-work.md", "planned"],
];

function operationRow(entry: Record<string, unknown>): Row {
  return [
    String(entry.id), String(entry.domain), String(entry.method), String(entry.path),
    (entry.cli ?? []) as readonly (readonly string[])[], entry.localOnly === true,
    (entry.writes ?? []) as readonly string[], String(entry.plan), String(entry.status),
  ];
}

function viewRow(entry: Record<string, unknown>): readonly unknown[] {
  const params = (entry.params ?? {}) as { properties?: Record<string, unknown>; required?: string[] };
  return [
    String(entry.id), String(entry.slot), String(entry.surface),
    Object.keys(params.properties ?? {}).sort(), [...(params.required ?? [])].sort(),
    [...((entry.intents ?? []) as string[])].sort(), entry.localOnly === true, String(entry.plan), String(entry.status),
  ];
}

const VIEWS: readonly (readonly unknown[])[] = [
  ["work.list", "nav2", "window", ["query"], [], ["pokeWork"], false, "plans/the-window-is-served.md", "planned"],
  ["work.log", "panel", "window", ["profile", "workId"], [], [], false, "plans/a-record-is-seen-everywhere.md", "planned"],
  ["work.detail", "canvas", "window", ["profile", "workId"], ["profile", "workId"], ["pokeWork"], false, "plans/the-window-is-served.md", "planned"],
  ["workflows.list", "nav2", "window", [], [], [], false, "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["workflows.handbrake", "canvas", "window", [], [], [], false, "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["settings.config", "canvas", "window", [], [], ["saveConfig"], true, "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["workflows.detail", "canvas", "window", ["profile"], ["profile"], ["saveWorkflowDiagram"], false, "plans/the-workflows-are-seen-everywhere.md", "planned"],
  ["menubar.menu", "menubar", "menubar", [], [], [], false, "plans/the-work-is-listed-everywhere.md", "planned"],
  ["menubar.title", "menubar", "menubar", [], [], [], false, "plans/what-needs-you-is-counted-everywhere.md", "planned"],
  ["work.thread", "panel", "window", ["profile", "workId"], ["profile", "workId"], ["addThreadTurn"], false, "plans/a-conversation-before-the-work.md", "planned"],
  ["asks.recent", "palette", "window", [], [], [], false, "plans/a-conversation-before-the-work.md", "planned"],
  ["grooming.detail", "canvas", "window", ["groomingId"], ["groomingId"], [], false, "plans/grooming-happens-in-the-window.md", "planned"],
  ["work.diff", "canvas.tabs", "window", ["profile", "workId"], ["profile", "workId"], [], false, "plans/the-workplace-opens-where-you-work.md", "planned"],
];

/** A fixture tree: a surface, the contract it is judged against, and the board and notes it cites. */
function treeOf(fixture: {
  operations: Record<string, unknown>[];
  views?: Record<string, unknown>[];
  document?: Record<string, unknown>;
  board?: string[];
  notes?: string[];
}): string {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), "amy-surface-"));
  made.push(tree);
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    fs.writeFileSync(path.join(tree, file), text);
  };
  write("packages/services/surface.yaml", yaml.stringify({ version: 1, operations: fixture.operations, views: fixture.views ?? [] }));
  write("packages/services/openapi.json", JSON.stringify(fixture.document ?? { openapi: "3.1.0", paths: {} }));
  write("plans/next-steps.md", (fixture.board ?? ["| 1 | [a plan](a-plan.md) |"]).join("\n"));
  for (const note of fixture.notes ?? []) write(`docs/design/${note}.md`, "# a note\n");
  return tree;
}

function gate(tree: string): { status: number | null; said: string } {
  const run = spawnSync(tsx, [gateScript], { cwd: tree, encoding: "utf8" });
  return { status: run.status, said: `${run.stdout}${run.stderr}` };
}

const PLANNED = {
  id: "notes.read-note", domain: "notes", method: "get", path: "/notes/{id}",
  cli: [], localOnly: true, writes: [], status: "planned", plan: "plans/a-plan.md",
};

const DELIVERED = { ...PLANNED, status: "delivered", plan: "docs/design/a-plan.md" };

/** The contract as OpenAPI writes one operation, with the door fields the surface compares. */
function documentOf(operations: Record<string, unknown>[], views: Record<string, unknown>[] = []): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of operations) {
    const { id, domain, method, path: at, cli, localOnly, writes } = operation as {
      id: string; domain: string; method: string; path: string;
      cli?: string[][]; localOnly?: boolean; writes?: string[];
    };
    const methods = (paths[at] ??= {});
    methods[method] = {
      operationId: id, "x-amy-domain": domain, "x-amy-local-only": localOnly === true, "x-amy-writes": writes ?? [],
      ...(cli?.length ? { "x-amy-cli": { words: cli[0] } } : {}),
    };
  }
  return { openapi: "3.1.0", paths, ...(views.length ? { "x-amy-views": views } : {}) };
}

describe("the surface is the registry", { timeout: 120_000 }, () => {
  it("a1_the_surface_lists_every_operation_and_view", () => {
    const surface = declared();
    const operations = surface.operations.map(operationRow).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const views = surface.views.map(viewRow).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(operations).toEqual([...OPERATIONS].sort((a, b) => a[0].localeCompare(b[0])));
    expect(views).toEqual([...VIEWS].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  });

  it("a2_the_surface_and_the_registry_agree_on_every_operation", () => {
    const built = { ...PLANNED, status: "delivered", plan: "docs/design/a-plan.md" };
    const unlisted = gate(treeOf({ operations: [PLANNED], document: documentOf([{ ...built, id: "notes.read-other", path: "/notes/{other}" }]) }));
    expect(unlisted.status).toBe(1);
    expect(unlisted.said).toContain("`notes.read-other`");
    expect(unlisted.said).toContain("in no entry of surface.yaml");

    const missing = gate(treeOf({ operations: [DELIVERED], document: documentOf([]), notes: ["a-plan"] }));
    expect(missing.status).toBe(1);
    expect(missing.said).toContain("delivered operation `notes.read-note`");
    expect(missing.said).toContain("not in the registry");

    const early = gate(treeOf({ operations: [PLANNED], document: documentOf([PLANNED]) }));
    expect(early.status).toBe(1);
    expect(early.said).toContain("`notes.read-note` is planned in surface.yaml and already in the registry");

    const agreed = gate(treeOf({ operations: [DELIVERED], document: documentOf([DELIVERED]), notes: ["a-plan"] }));
    expect(agreed.status).toBe(0);
  });

  it("a3_the_surface_and_the_registry_agree_on_every_view", () => {
    const view = { viewId: "work.list", slot: "nav2", surface: "window", paramsSchema: { type: "object", properties: {} }, localOnly: false };
    const entry = { id: "work.list", slot: "nav2", surface: "window", params: { type: "object", properties: {} }, localOnly: false, status: "delivered", plan: "docs/design/a-plan.md" };
    const planned = { ...entry, status: "planned", plan: "plans/a-plan.md" };

    const unanswered = gate(treeOf({ operations: [], views: [entry], notes: ["a-plan"] }));
    expect(unanswered.status).toBe(1);
    expect(unanswered.said).toContain("delivered view `work.list`");
    expect(unanswered.said).toContain("not answered by listViews");

    const unlisted = gate(treeOf({ operations: [], views: [], document: { openapi: "3.1.0", paths: {}, "x-amy-views": [view] } }));
    expect(unlisted.status).toBe(1);
    expect(unlisted.said).toContain("fixed view `work.list` is answered by listViews and in no entry of surface.yaml");

    const early = gate(treeOf({ operations: [], views: [planned], document: { openapi: "3.1.0", paths: {}, "x-amy-views": [view] } }));
    expect(early.status).toBe(1);
    expect(early.said).toContain("`work.list` is planned in surface.yaml and already answered by listViews");

    const agreed = gate(treeOf({ operations: [], views: [entry], document: { openapi: "3.1.0", paths: {}, "x-amy-views": [view] }, notes: ["a-plan"] }));
    expect(agreed.status).toBe(0);
  });

  it("a4_a_flag_or_write_that_differs_from_the_registry_is_named", () => {
    const routed = gate(treeOf({ operations: [{ ...DELIVERED, localOnly: false }], document: documentOf([DELIVERED]), notes: ["a-plan"] }));
    expect(routed.status).toBe(1);
    expect(routed.said).toContain("delivered operation `notes.read-note`");
    expect(routed.said).toContain("localOnly");
    expect(routed.said).toContain("true");

    const writing = gate(treeOf({
      operations: [{ ...DELIVERED, writes: ["queue"] }],
      document: documentOf([DELIVERED]),
      notes: ["a-plan"],
    }));
    expect(writing.status).toBe(1);
    expect(writing.said).toContain("writes");
    expect(writing.said).toContain("queue");
  });

  it("a5_a_plan_that_is_not_on_the_board_is_named", () => {
    const offBoard = gate(treeOf({ operations: [{ ...PLANNED, plan: "plans/a-plan-that-left.md" }] }));
    expect(offBoard.status).toBe(1);
    expect(offBoard.said).toContain("plans/a-plan-that-left.md");
    expect(offBoard.said).toContain("not a row of plans/next-steps.md");

    const noNote = gate(treeOf({ operations: [DELIVERED], document: documentOf([DELIVERED]) }));
    expect(noNote.status).toBe(1);
    expect(noNote.said).toContain("docs/design/a-plan.md");
    expect(noNote.said).toContain("no design note");
  });

  it("a6_ask_and_shell_operations_are_local_only", () => {
    const surface = declared();
    for (const id of ["startAsk", "addAskTurn", "openShell", "writeShell", "resizeShell", "closeShell"]) {
      const entry = surface.operations.find((one) => one.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.localOnly, id).toBe(true);
      expect(String(entry?.plan), id).not.toBe("");
    }
  });

  it("a7_a_view_intent_naming_no_operation_is_named", () => {
    const view = {
      id: "settings.config", slot: "canvas", surface: "window", params: { type: "object", properties: {} },
      intents: ["saveEverySetting"], localOnly: true, status: "planned", plan: "plans/a-plan.md",
    };
    const { status, said } = gate(treeOf({ operations: [PLANNED], views: [view] }));
    expect(status).toBe(1);
    expect(said).toContain("view `settings.config`");
    expect(said).toContain("saveEverySetting");
  });

  it("a8_the_surface_is_locked_and_its_unlocked_edit_is_a_fixture", () => {
    const policy = yaml.parse(fs.readFileSync(path.join(repository, ".software-factory/policy.yaml"), "utf8")) as {
      rules?: Record<string, { options?: { scope?: string[] } }>;
    };
    expect(policy.rules?.["L2.GENERATED_FILES_ARE_LOCKED"]?.options?.scope).toContain("packages/services/surface.yaml");

    const lock = JSON.parse(fs.readFileSync(path.join(repository, ".software-factory/locks/generated.lock.json"), "utf8")) as {
      files?: Record<string, string>;
    };
    expect(lock.files?.["packages/services/surface.yaml"]).toMatch(/^[0-9a-f]{64}$/);

    const fixture = path.join(repository, ".software-factory/mutations/L2.GENERATED_FILES_ARE_LOCKED/packages/services/surface.yaml");
    expect(fs.existsSync(fixture)).toBe(true);
    expect(fs.readFileSync(fixture, "utf8")).not.toBe(fs.existsSync(surfaceFile) ? fs.readFileSync(surfaceFile, "utf8") : "");
  });

  it("a9_start_ask_and_its_turn_are_local_only", () => {
    const surface = declared();
    for (const id of ["startAsk", "addAskTurn"]) {
      const entry = surface.operations.find((one) => one.id === id);
      expect(entry?.localOnly, id).toBe(true);
      expect(entry?.plan, id).toBe("plans/a-conversation-before-the-work.md");
    }
  });

  it("a10_one_operation_starts_an_ask", () => {
    const surface = declared();
    const starters = surface.operations.filter((one) => String(one.id).toLowerCase().includes("startask"));
    expect(starters.map((one) => one.id)).toEqual(["startAsk"]);
    expect(starters[0]?.writes).toEqual(["ask"]);
    expect(starters[0]?.plan).toBe("plans/a-conversation-before-the-work.md");
  });

  it("a11_grooming_operations_are_local_only", () => {
    const surface = declared();
    for (const id of ["startGrooming", "addGroomingTurn"]) {
      const entry = surface.operations.find((one) => one.id === id);
      expect(entry?.localOnly, id).toBe(true);
      expect(entry?.plan, id).toBe("plans/grooming-happens-in-the-window.md");
    }
  });

  it("a12_a_thread_turn_is_routed_for_a_device", () => {
    const surface = declared();
    const threads = surface.operations.filter((one) => one.domain === "threads").map((one) => one.id).sort();
    expect(threads).toEqual(["addThreadTurn", "getThread"]);
    const turn = surface.operations.find((one) => one.id === "addThreadTurn");
    expect(turn?.localOnly).toBe(false);
    expect(turn?.writes).toEqual(["thread"]);
  });

  it("a13_unpairing_a_device_is_local_only", () => {
    const entry = declared().operations.find((one) => one.id === "unpairDevice");
    expect(entry?.localOnly).toBe(true);
    expect(entry?.writes).toEqual(["pairing"]);
    expect(entry?.plan).toBe("plans/the-window-is-served.md");
  });

  it("a14_the_devices_and_remote_access_are_local_only", () => {
    const surface = declared();
    for (const id of ["listDevices", "unpairDevice", "setRemoteAccess"]) {
      const entry = surface.operations.find((one) => one.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.localOnly, id).toBe(true);
      expect(String(entry?.plan), id).toMatch(/^plans\/[a-z0-9-]+\.md$/);
    }
  });

  it("a15_pairing_is_approved_and_granted_on_the_socket", () => {
    const surface = declared();
    for (const id of ["listPairingRequests", "approvePairing", "setDeviceActing"]) {
      const entry = surface.operations.find((one) => one.id === id);
      expect(entry, id).toBeDefined();
      expect(entry?.localOnly, id).toBe(true);
      expect(String(entry?.plan), id).toBe("plans/the-window-is-served.md");
    }
  });

  it("a16_threads_are_in_the_surface", () => {
    const surface = declared();
    for (const id of ["getThread", "addThreadTurn"]) {
      const entry = surface.operations.find((one) => one.id === id);
      expect(entry?.plan, id).toBe("plans/a-conversation-before-the-work.md");
      expect(Array.isArray(entry?.writes), String(id)).toBe(true);
    }
  });

  it("rejects unknown status values on operations and views", async () => {
    const specifier = "../gates/the-surface-is-the-registry.js";
    const { surfaceProblems } = (await import(specifier)) as {
      surfaceProblems: (surface: unknown, registry: unknown, board: unknown) => string[];
    };
    const board = { onBoard: () => true, hasNote: () => true };
    const problems = surfaceProblems(
      {
        operations: [
          {
            id: "pokeWork",
            domain: "work",
            method: "post",
            path: "/v1/work/{profile}/{workId}/pokes",
            localOnly: false,
            writes: [],
            status: "planed",
            plan: "plans/the-window-is-served.md",
          },
        ],
        views: [
          {
            id: "work.list",
            slot: "nav2",
            surface: "window",
            localOnly: false,
            status: "shipped",
            plan: "plans/the-window-is-served.md",
          },
        ],
      },
      { operations: [], views: [] },
      board,
    );
    expect(problems).toEqual([
      "entry `pokeWork` has unknown status `planed`; use `planned` or `delivered`",
      "entry `work.list` has unknown status `shipped`; use `planned` or `delivered`",
    ]);
  });
});
describe("the surface this row delivers", () => {
  it("delivers every operation this row moves", () => {
    const mine = declared().operations.filter(
      (one) => one.status === "delivered" && one.plan === "docs/design/the-command-line-holds-no-rule.md",
    );
    expect({ delivered: mine.length >= 25, names: mine.map((one) => one.id).length > 0 }).toEqual({ delivered: true, names: true });
    const run = spawnSync(tsx, [gateScript], { cwd: repository, encoding: "utf8" });
    expect(run.status).toBe(0);
  });
});

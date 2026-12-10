import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "pele";
import { parse as parseYaml } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, loadConfig } from "../src/config.js";
import { pluginsRootResolver } from "../src/loader.js";
import { exportWorkflow, writeWorkflow } from "../src/workflow.js";

/** A profile that holds no fork: every name resolves from the machine's own root. */
const NO_FORK = "no-fork";

const DRAWN = `stateDiagram-v2
    classDef waiting stroke-dasharray: 4 4
    [*] --> PAGED
    PAGED --> ACKNOWLEDGED: somebody took it
    PAGED --> ESCALATED: nobody did
    ESCALATED --> ACKNOWLEDGED
    ACKNOWLEDGED --> [*]
    class PAGED waiting
`;

/** What Mermaid's parser makes of the text: the classes on each state. */
function classesOf(text: string): Record<string, readonly string[]> {
  const model = parse(text) as unknown as { type: string; states: ReadonlyMap<string, { classes?: readonly string[] }> };
  expect(model.type).toBe("state");
  return Object.fromEntries([...model.states].map(([id, state]) => [id, state.classes ?? []]));
}

describe("amy workflow export", () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-export-"));
    const file = path.join(home, "oncall.mmd");
    fs.writeFileSync(file, DRAWN);
    writeWorkflow(home, "oncall", DEFAULT_CONFIG, file);
    const bare = writeWorkflow(home, "bare", loadConfig(home));
    fs.rmSync(path.join(bare, "workflow.mmd"));
    fs.writeFileSync(path.join(bare, "index.ts"), `import { defineWorkflow } from "@amykit/core";
export const plugin = defineWorkflow({
  name: "bare", configSchema: {}, policy: {}, needs: {}, record: () => ({}),
  decide: { done: () => ({ kind: "settled", why: "done" }) }, observe: async () => ({}), actions: {},
});
`);
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("prints the diagram as it lies beside the workflow", async () => {
    await expect(exportWorkflow(home, "oncall", loadConfig(home))).resolves.toBe(DRAWN);
  });

  it("marks the state a piece of work is in, and Mermaid's parser still reads it", async () => {
    const marked = await exportWorkflow(home, "oncall", loadConfig(home), { state: "ESCALATED" });
    const classes = classesOf(marked);

    expect(classes["ESCALATED"]).toContain("current");
    expect(classes["PAGED"]).toEqual(["waiting"]);
    expect(Object.entries(classes).filter(([, names]) => names.includes("current")).map(([id]) => id)).toEqual(["ESCALATED"]);
  });

  it("reads the diagram without building a runtime whose ports only a mount has", async () => {
    const index = path.join(home, "workflows", "oncall", "index.ts");
    fs.writeFileSync(index, fs.readFileSync(index, "utf-8")
      .replace("import { defineWorkflow, type ConfigSchema }", "import { defineWorkflow, port, type ConfigSchema }")
      .replace("  needs: {},", "  needs: { tracker: port() },"));

    await expect(exportWorkflow(home, "oncall", loadConfig(home), { state: "PAGED" })).resolves.toContain("class PAGED current");
  });

  it("reads the diagram without a configuration only the mount validates", async () => {
    const index = path.join(home, "workflows", "oncall", "index.ts");
    fs.writeFileSync(index, fs.readFileSync(index, "utf-8").replace(
      "  needs: {},",
      "  needs: {},\n  trackerWrites: ({ config }: { config: Record<string, unknown> }) => ((config.repos as string[]).includes(\"acme/widgets\") ? [\"comment\"] : []),",
    ));

    await expect(exportWorkflow(home, "oncall", loadConfig(home))).resolves.toBe(DRAWN);
  });

  it("resolves a workflow configured by a path relative to amy's home, wherever it runs", async () => {
    const config = loadConfig(home);
    const relative = { ...config, workflows: { ...config.workflows, oncall: { ...config.workflows.oncall!, workflow: "./workflows/oncall/index.ts" } } };

    // The resolver the command uses, which takes a directory to its entry.
    const resolve = pluginsRootResolver(home, path.join(home, "plugins"), NO_FORK);

    await expect(exportWorkflow(home, "oncall", relative, { resolve })).resolves.toBe(DRAWN);
  });

  it("refuses a state the diagram does not draw, and a workflow that has no diagram", async () => {
    await expect(exportWorkflow(home, "oncall", loadConfig(home), { state: "LOST" })).rejects.toThrow(/draws no `LOST`/);
    await expect(exportWorkflow(home, "bare", loadConfig(home))).rejects.toThrow(/the bare workflow has no workflow\.mmd: draw one beside its entry or at its package root/);
    await expect(exportWorkflow(home, "nobody", loadConfig(home))).rejects.toThrow(/there is no `nobody` workflow/);
  });

  describe("--expand", () => {
    const CALLER = `stateDiagram-v2
    [*] --> PAGED
    PAGED --> REVIEW
    state "look at it · review" as REVIEW
    REVIEW --> RESOLVED: APPROVED
    REVIEW --> DROPPED: DECLINED
    RESOLVED --> [*]
    DROPPED --> [*]
    class REVIEW call
`;

    /** A workflow that calls one of its own, copied into its directory the way `amy workflow add --into` leaves it. */
    function pager(): void {
      const file = path.join(home, "pager.mmd");
      fs.writeFileSync(file, CALLER);
      const directory = writeWorkflow(home, "pager", loadConfig(home), file);
      fs.writeFileSync(path.join(directory, "index.ts"), `import { call, defineWorkflow, settled } from "@amykit/core";
import { plugin as review } from "./workflows/review/index.ts";

export const plugin = defineWorkflow({
  name: "pager", configSchema: {}, policy: {}, needs: {},
  calls: { REVIEW: call(review) },
  decide: { PAGED: () => settled("paged"), RESOLVED: () => settled("resolved"), DROPPED: () => settled("dropped") },
  record: () => ({}), observe: async () => ({}), actions: {},
});
`);
      const callee = path.join(directory, "workflows", "review");
      fs.mkdirSync(callee, { recursive: true });
      fs.writeFileSync(path.join(callee, "workflow.mmd"), "stateDiagram-v2\n    [*] --> READING\n    READING --> APPROVED: it holds\n    READING --> DECLINED\n    APPROVED --> [*]\n    DECLINED --> [*]\n    class READING waiting\n");
      fs.writeFileSync(path.join(callee, "index.ts"), `import { defineWorkflow, settled, withDiagramBeside } from "@amykit/core";
export const plugin = withDiagramBeside(defineWorkflow({
  name: "review", configSchema: {}, policy: {}, needs: {},
  decide: { READING: () => settled("reading"), APPROVED: () => settled("approved"), DECLINED: () => settled("declined") },
  record: () => ({}), observe: async () => ({}), actions: {},
}), import.meta.url);
`);
    }

    it("draws each call as a composite state holding the workflow it calls, which Pele parses", async () => {
      pager();

      const expanded = await exportWorkflow(home, "pager", loadConfig(home), { expand: true });
      const model = parse(expanded) as unknown as { type: string; states: ReadonlyMap<string, { doc?: readonly unknown[]; classes?: readonly string[] }> };

      expect(model.type).toBe("state");
      expect(model.states.get("REVIEW")?.doc?.length).toBeGreaterThan(0);
      expect(model.states.get("REVIEW")?.classes).toContain("call");
      expect(model.states.get("REVIEW__READING")?.classes).toContain("waiting");
      expect(expanded).toContain("state REVIEW {");
      expect(expanded).toContain("REVIEW__READING --> REVIEW__APPROVED: it holds");
    });

    it("leaves the diagram as drawn without --expand, so the source keeps refusing a composite state", async () => {
      pager();

      await expect(exportWorkflow(home, "pager", loadConfig(home))).resolves.toBe(CALLER);
    });

    it("marks a piece of work at every depth of the calls it is in", async () => {
      pager();
      const record = {
        id: "page-1", state: "REVIEW", updatedAt: "", attempts: {}, history: [], calling: "page-1/REVIEW#1",
        calls: { "page-1/REVIEW#1": { id: "page-1/REVIEW#1", state: "READING", updatedAt: "", attempts: {}, history: [] } },
      };

      const classes = classesOf(await exportWorkflow(home, "pager", loadConfig(home), { expand: true, record }));

      expect(Object.entries(classes).filter(([, names]) => names.includes("current")).map(([id]) => id).sort()).toEqual(["REVIEW", "REVIEW__READING"]);
    });
  });

  describe("--yaml", () => {
    const FANOUT = `stateDiagram-v2
    state split <<fork>>
    state merge <<join>>
    [*] --> PLANNED
    PLANNED --> split
    split --> LANE_A
    split --> LANE_B
    LANE_A --> merge: APPROVED
    LANE_B --> merge: APPROVED
    merge --> WRAPPED: every lane is done
    WRAPPED --> [*]
    state "look at it · review" as LANE_A
    class LANE_A call
    class LANE_B call
`;

    /** A workflow that calls one of its own twice, out of a fork: the shape a tool reads has both. */
    function fanout(): string {
      const file = path.join(home, "fanout.mmd");
      fs.writeFileSync(file, FANOUT);
      const directory = writeWorkflow(home, "fanout", loadConfig(home), file);
      fs.writeFileSync(path.join(directory, "index.ts"), `import { call, defineWorkflow, settled } from "@amykit/core";
import { plugin as review } from "./callee/index.ts";

export const plugin = defineWorkflow({
  name: "fanout", configSchema: {}, policy: {}, needs: {},
  calls: { LANE_A: call(review), LANE_B: call(review) },
  decide: { PLANNED: () => settled("planned"), WRAPPED: () => settled("wrapped") },
  record: () => ({}), observe: async () => ({}), actions: {},
});
`);
      const callee = path.join(directory, "callee");
      fs.mkdirSync(callee, { recursive: true });
      fs.writeFileSync(path.join(callee, "workflow.mmd"), "stateDiagram-v2\n    [*] --> READING\n    READING --> APPROVED\n    APPROVED --> [*]\n");
      fs.writeFileSync(path.join(callee, "index.ts"), `import { defineWorkflow, settled, withDiagramBeside } from "@amykit/core";
export const plugin = withDiagramBeside(defineWorkflow({
  name: "review", configSchema: {}, policy: {}, needs: {},
  decide: { READING: () => settled("reading"), APPROVED: () => settled("approved") },
  record: () => ({}), observe: async () => ({}), actions: {},
}), import.meta.url);
`);
      return directory;
    }

    it("prints states, classes, transitions, calls, forks and about, as data", async () => {
      const directory = fanout();

      const shape = parseYaml(await exportWorkflow(home, "fanout", loadConfig(home), { yaml: true })) as {
        about: { name: string; ports: readonly string[] };
        initial: string;
        terminal: readonly string[];
        states: readonly { name: string; label?: string; classes: readonly string[] }[];
        transitions: readonly { from: string; to: string; label?: string; event?: string }[];
        calls: readonly { state: string; workflow: string }[];
        forks: readonly { name: string; lanes: readonly string[]; join: string }[];
      };

      expect(shape.about.name).toBe("fanout");
      expect(shape.initial).toBe("PLANNED");
      expect(shape.terminal).toEqual(["WRAPPED"]);
      expect(shape.states.find((state) => state.name === "LANE_A")).toEqual({ name: "LANE_A", label: "look at it · review", classes: ["call"] });
      expect(shape.transitions.find((edge) => edge.from === "merge")).toEqual({ from: "merge", to: "WRAPPED", label: "every lane is done" });
      expect(shape.calls).toEqual([{ state: "LANE_A", workflow: "review" }, { state: "LANE_B", workflow: "review" }]);
      expect(shape.forks).toEqual([{ name: "split", lanes: ["LANE_A", "LANE_B"], join: "merge" }]);
      expect(shape.states.map((state) => state.name)).toEqual(["PLANNED", "split", "LANE_A", "LANE_B", "merge", "WRAPPED"]);

      // The printed view is read-only: the file the workflow is drawn in is the same one.
      expect(fs.readFileSync(path.join(directory, "workflow.mmd"), "utf-8")).toBe(FANOUT);
    });

    it("prints a label that names a published event as the event it is", async () => {
      const file = path.join(home, "event.mmd");
      fs.writeFileSync(file, "stateDiagram-v2\n    [*] --> WAITING\n    WAITING --> WORKING: agent.run\n    WORKING --> [*]\n");
      writeWorkflow(home, "event", loadConfig(home), file);

      const shape = parseYaml(await exportWorkflow(home, "event", loadConfig(home), { yaml: true })) as {
        transitions: readonly { from: string; to: string; label?: string; event?: string }[];
      };

      expect(shape.transitions).toContainEqual({ from: "WAITING", to: "WORKING", event: "agent.run" });
    });

    it("prints the waiting class and the workflow's name for the shipped shape", async () => {
      const shape = parseYaml(await exportWorkflow(home, "oncall", loadConfig(home), { yaml: true })) as {
        about: { name: string };
        states: readonly { name: string; classes: readonly string[] }[];
      };

      expect(shape.about.name).toBe("oncall");
      expect(shape.states.find((state) => state.name === "PAGED")?.classes).toEqual(["waiting"]);
    });

    it("refuses --expand, which draws the workflows a call reaches instead", async () => {
      fanout();

      await expect(exportWorkflow(home, "fanout", loadConfig(home), { yaml: true, expand: true })).rejects.toThrow(/`--yaml` prints one workflow's own shape/);
    });

    it("says in its help that the shape is edited in workflow.mmd", () => {
      const help = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("../src/index.ts", import.meta.url)), "workflow", "export", "--help"], { encoding: "utf-8" });

      expect(help.stdout).toContain("edited in workflow.mmd");
      expect(help.stdout).toContain("--yaml");
    });
  });

  describe("--yaml on the workflows this install ships", () => {
    /** The examples this repository publishes, by the profile that declares each one. */
    const SHIPPED = {
      grooming: { workflow: "@amykit/workflow-feature-grooming" },
      tickets: { workflow: "@amykit/workflow-ticket-to-qa" },
    };
    const shipped = { ...DEFAULT_CONFIG, workflows: SHIPPED, defaultWorkflow: "grooming" };
    const EXAMPLE = fileURLToPath(new URL("../../../examples/workflow-feature-grooming", import.meta.url));

    /** One shipped workflow's shape, as the command prints it. */
    async function shapeOfShipped(name: keyof typeof SHIPPED) {
      return parseYaml(await exportWorkflow(home, name, shipped, { yaml: true })) as {
        about: { name: string; ports: readonly string[]; phases?: Record<string, string>; brief?: readonly string[] };
        initial: string;
        terminal: readonly string[];
        states: readonly { name: string; label?: string; classes: readonly string[] }[];
        transitions: readonly { from: string; to: string; label?: string; event?: string }[];
      };
    }

    it("prints every port a workflow declares, not only the ones a catalogued action names", async () => {
      const shape = await shapeOfShipped("grooming");

      // feature-grooming runs no action of its own: it reads the brief through
      // the port it declares, so a catalogue never names that port.
      expect(shape.about.ports).toEqual(["brief"]);
    });

    it("prints the ports a shipped workflow declares beside the ones it catalogues", async () => {
      const shape = await shapeOfShipped("tickets");

      expect(shape.about.ports).toEqual(["agent", "brief", "code-host", "conversation", "gate", "notifier", "tracker", "worktree"]);
    });

    it("prints the brief sections the declaration names, in the order it names them", async () => {
      expect((await shapeOfShipped("grooming")).about.brief).toEqual(["Goal", "Sources", "Criteria", "Out of scope"]);
    });

    it("prints the phases a workflow declares, with what a project without one loses", async () => {
      const phases = (await shapeOfShipped("tickets")).about.phases ?? {};

      expect(Object.keys(phases)).toEqual(["brief", "prove"]);
      expect(phases.brief).toMatch(/no brief phase/);
    });

    it("prints a shipped workflow's shape without mounting the runtime its ports need", async () => {
      const shape = await shapeOfShipped("grooming");

      expect(shape.initial).toBe("GROOMING");
      expect(shape.states.map((state) => state.name)).toEqual(["GROOMING", "BRIEFED"]);
      expect(shape.transitions).toEqual([{ from: "GROOMING", to: "BRIEFED", label: "the brief answers every section and its check accepts it" }]);
    });

    it("prints parseable YAML when the command runs, and leaves every workflow file where it was", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-shipped-yaml-"));
      try {
        fs.writeFileSync(path.join(root, "config.yaml"), [
          "workflows:",
          "  grooming:",
          `    workflow: ${JSON.stringify(EXAMPLE)}`,
          "defaultWorkflow: grooming",
          "",
        ].join("\n"));
        const before = snapshot(EXAMPLE);

        const command = spawnSync(process.execPath, [
          "--import", "tsx",
          fileURLToPath(new URL("../src/index.ts", import.meta.url)),
          "workflow", "export", "grooming", "--yaml",
        ], {
          cwd: fileURLToPath(new URL("..", import.meta.url)),
          env: { ...process.env, AMY_HOME: root, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
          encoding: "utf-8",
          timeout: 120_000,
        });

        expect(`${command.stdout}${command.stderr}`).not.toContain("Error");
        expect(command.status).toBe(0);
        const shape = parseYaml(command.stdout) as { about: { name: string; ports: readonly string[] } };
        expect(shape.about.name).toBe("feature-grooming");
        expect(shape.about.ports).toEqual(["brief"]);
        expect(snapshot(EXAMPLE)).toEqual(before);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  });
});

/** Every file under one directory, by its path, so a command that writes one is seen. */
function snapshot(directory: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else files[path.relative(directory, full)] = fs.readFileSync(full, "utf-8");
    }
  };
  walk(directory);
  return files;
}


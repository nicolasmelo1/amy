import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyPlan, BINDINGS_FILE, BRANCH_SETTINGS, Builds, callPath, cameFrom, CommandRunner, connects, compositionCheck, compositionPatch, compositionProjection, DIAGRAM_FILE, diagramBeside, DrawnTransition, expandDiagram, isDeferred, isEventKind, isPortBinding, lendCheckouts, managedBindingsOf, markState, movedBy, notWrittenIn, Plan, Plugin, PluginContext, ProjectPhases, readDiagram, Registry, revisionOf, statesAsData, takeLock, undeclaredIn, unifiedDiff, Workflow, WorkflowRuntime, WorkRecord, writeAtomically, type CompositionCheck, type CompositionFiles, type CompositionProjection, type HeldLock, type Operation, type PatchProblem } from "@amykit/core";
import { stringify } from "yaml";
import { AmyConfig, writeWorkflowProfile } from "./config.js";
import { drawn } from "./drawn.js";

/** The directory where one machine keeps workflows that belong only to it. */
export function workflowsDirectory(home: string): string {
  return path.join(home, "workflows");
}

/**
 * A local workflow wins over a package with the same unscoped name.
 *
 * Scoped names remain package names: `@acme/oncall` is how an owner shares a
 * workflow later, while `oncall` stays a directory they can edit in place.
 * `index.ts` is what the scaffold writes and Node runs unbuilt; `index.js` is
 * what a workflow written before that, or by hand, still has.
 */
export function localWorkflow(home: string, spec: string): string | undefined {
  if (!isLocalName(spec)) return undefined;

  const directory = path.join(workflowsDirectory(home), spec);
  const entry = ["index.ts", "index.js"].map((file) => path.join(directory, file)).find((file) => fs.existsSync(file));
  return entry ? pathToFileURL(entry).href : undefined;
}

/** Makes an import specifier prefer this machine's workflow directory. */
export function workflowSpecifier(home: string, spec: string): string {
  return localWorkflow(home, spec) ?? spec;
}

/**
 * Writes the smallest complete workflow: a package that runs before editing.
 *
 * TypeScript, because a workflow is typed against the core it plugs into and
 * `sf` reads the shape of TypeScript and not of JavaScript. Node strips the
 * types and runs it from this directory as it is; it refuses TypeScript under
 * `node_modules`, so what is published is what `npm run build` compiles.
 */
export function writeWorkflow(home: string, name: string, config: AmyConfig, from?: string): string {
  if (!isLocalName(name)) {
    throw new Error("a workflow name is one directory name: letters, numbers, hyphens and underscores");
  }
  // Read before anything is written, so a diagram amy cannot read is refused
  // with its line and leaves no half-made directory behind.
  const drawn = from === undefined
    ? readDiagram(scaffoldDiagram(), `${name}/${DIAGRAM_FILE}`)
    : readDiagram(fs.readFileSync(from, "utf-8"), from);

  const directory = path.join(workflowsDirectory(home), name);
  if (fs.existsSync(directory)) {
    throw new Error(`${directory} already exists; choose another name or edit the workflow there`);
  }

  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({
    name: `workflow-${name}`,
    version: "0.1.0",
    private: true,
    type: "module",
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
    // The diagram is the workflow's shape: a package without it cannot mount.
    files: ["dist", DIAGRAM_FILE],
    scripts: { build: "tsc", typecheck: "tsc --noEmit", test: "node --test", prepack: "npm run build" },
    // A dependency, not a dev one: the published `dist/index.d.ts` imports
    // its types, as every shipped workflow package does.
    dependencies: { "@amykit/core": `^${groupVersion()}` },
    devDependencies: { [TESTKIT]: `^${groupVersion()}`, typescript: TYPESCRIPT },
  }, null, 2) + "\n", "utf-8");
  fs.writeFileSync(path.join(directory, "tsconfig.json"), JSON.stringify(SCAFFOLD_TSCONFIG, null, 2) + "\n", "utf-8");
  fs.writeFileSync(path.join(directory, DIAGRAM_FILE), drawn.text, "utf-8");
  const pieces = from === undefined ? scaffold(name) : scaffoldFromDiagram(name, drawn.states);
  for (const [file, text] of Object.entries(pieces)) fs.writeFileSync(path.join(directory, file), text, "utf-8");
  linkCore(directory);
  writeGuardrails(directory);
  writeWorkflowProfile(home, name, name, config);
  return directory;
}

/** Makes the declaration runnable before the workflow installs its package dependencies. */
function linkCore(directory: string): void {
  const entry = fileURLToPath(import.meta.resolve("@amykit/core"));
  const core = path.resolve(path.dirname(entry), "..");
  const scope = path.join(directory, "node_modules", "@amykit");
  fs.mkdirSync(scope, { recursive: true });
  fs.symlinkSync(core, path.join(scope, "core"), process.platform === "win32" ? "junction" : "dir");
}

/** The rules every workflow needs and no author should have to rediscover, shipped with this command. */
const GUARDRAILS = fileURLToPath(new URL("../guardrails/", import.meta.url));

/**
 * Gives a workflow its own `sf` policy: the guardrails as repo-local rules,
 * and one fixture per rule that `sf verify` proves it fires on. Each fixture
 * is a repository of its own, so it carries the one rule it trips.
 */
function writeGuardrails(directory: string): void {
  const factory = path.join(directory, ".software-factory");
  fs.cpSync(path.join(GUARDRAILS, "policy.yaml"), path.join(factory, "policy.yaml"));
  fs.cpSync(path.join(GUARDRAILS, "rules"), path.join(factory, "rules"), { recursive: true });

  for (const [id, file] of guardrailRules()) {
    const fixture = path.join(factory, "mutations", id);
    fs.cpSync(path.join(GUARDRAILS, "mutations", id), fixture, { recursive: true });
    fs.cpSync(path.join(GUARDRAILS, "rules", file), path.join(fixture, ".software-factory", "rules", file));
    fs.writeFileSync(path.join(fixture, ".software-factory", "policy.yaml"), fixturePolicy(id), "utf-8");
  }
}

/** Each guardrail's id, beside the file that declares it. */
export function guardrailRules(): Array<[id: string, file: string]> {
  return fs.readdirSync(path.join(GUARDRAILS, "rules")).sort().map((file) => {
    const id = /^id: (\S+)$/m.exec(fs.readFileSync(path.join(GUARDRAILS, "rules", file), "utf-8"))?.[1];
    if (!id) throw new Error(`guardrail ${file} declares no id`);
    return [id, file];
  });
}

function fixturePolicy(id: string): string {
  return `# Mutation fixture for ${id}. It is supposed to fail.\nversion: 1\nproject:\n  name: mutation-${id}\n  languages: [typescript]\ndocs:\n  scan: []\ngates: {}\nrules:\n  ${id}:\n    enabled: true\n`;
}

export async function checkWorkflow(
  home: string,
  name: string,
  config: AmyConfig,
  resolve: (spec: string) => string = (spec) => workflowSpecifier(home, spec),
): Promise<string[]> {
  return [...(await inspectWorkflow(home, name, config, resolve)).problems];
}

/** What a check found: what is wrong, and what is only not written or not walked yet. */
export interface WorkflowCheck {
  readonly problems: readonly string[];
  /** States whose decision is still a `notWritten()` stub. */
  readonly stubs: readonly string[];
  /** Arrows the diagram draws that the walkthrough never took. */
  readonly drawnNotWalked: readonly DrawnTransition[];
}

/**
 * Drives a workflow's lifecycle against its stub world, holding every move
 * to its diagram when it has one, and says what is left to write.
 *
 * A move the diagram does not draw is a problem, naming both ends. A
 * decision that is still a stub and an arrow nothing walked are the to-do
 * list of a workflow being written, not a failure of one.
 */
export async function inspectWorkflow(
  home: string,
  name: string,
  config: AmyConfig,
  resolve: (spec: string) => string = (spec) => workflowSpecifier(home, spec),
): Promise<WorkflowCheck> {
  const profile = config.workflows[name];
  if (!profile) return { problems: [`there is no \`${name}\` workflow in the config`], stubs: [], drawnNotWalked: [] };

  const registered = await registeredWorkflow(home, homeRelative(home, profile.workflow), resolve);
  if (typeof registered === "string") return { problems: [registered], stubs: [], drawnNotWalked: [] };
  return drive(registered);
}

/**
 * A configured workflow's diagram, as text that renders anywhere Mermaid
 * does, with one state marked when a piece of work is given.
 *
 * Expanded, each call is drawn as what it calls, and a piece of work is
 * marked at every depth of the calls it is in.
 */
export async function exportWorkflow(
  home: string,
  name: string,
  config: AmyConfig,
  options: {
    readonly state?: string;
    readonly record?: WorkRecord;
    readonly expand?: boolean;
    readonly yaml?: boolean;
    readonly resolve?: (spec: string) => string;
  } = {},
): Promise<string> {
  const profile = config.workflows[name];
  if (!profile) throw new Error(`there is no \`${name}\` workflow in the config`);
  const { workflow, brief } = await shapeOf(home, homeRelative(home, profile.workflow), options.resolve ?? ((spec) => workflowSpecifier(home, spec)));
  const diagram = workflow.diagram;
  if (!diagram) throw new Error(`${name} has no ${DIAGRAM_FILE}, so there is no diagram to export`);
  if (options.yaml) {
    if (options.expand) throw new Error("`--yaml` prints one workflow's own shape; `--expand` draws the ones it calls");
    return asYaml(workflow, brief);
  }
  if (options.expand) return expandDiagram(workflow, options.record ?? (options.state === undefined ? undefined : { id: name, state: options.state, updatedAt: "", attempts: {}, history: [] }));
  const state = options.state ?? options.record?.state;
  return state === undefined ? diagram.text : markState(diagram, state);
}

/** The operations every plugin the profile mounts offers, read by the caller that can load them. */
export type MountedOperations = () => Promise<ReadonlyMap<string, Operation>>;

/** Where one workflow's composition lives: the entry its config names, and the two files beside it. */
interface CompositionTarget {
  readonly workflow: Workflow;
  readonly entry: string;
  readonly diagramPath: string;
  readonly bindingsPath: string;
  /** The operations this workflow itself brings: the ones a managed binding may name. */
  readonly offered: ReadonlyMap<string, Operation>;
}

/** The one composition a profile names, read the way `amy workflow export` reads it: imported, never mounted. */
async function compositionTarget(
  home: string,
  name: string,
  config: AmyConfig,
  resolve: (spec: string) => string = (spec) => workflowSpecifier(home, spec),
  mounted: MountedOperations = async () => new Map(),
): Promise<CompositionTarget> {
  const profile = config.workflows[name];
  if (!profile) throw new Error(`there is no \`${name}\` workflow in the config`);
  const spec = homeRelative(home, profile.workflow);
  const plugin = await importedPlugin(spec, resolve);
  if (typeof plugin === "string") throw new Error(plugin);
  const entry = fileURLToPath(import.meta.resolve(resolve(spec)));
  const beside = diagramBeside(entry);
  if (!beside) throw new Error(`${name} has no ${DIAGRAM_FILE} beside its entry, so there is no composition to read`);
  const { workflow } = await shapeOf(home, spec, resolve);
  // What the profile mounts and what the workflow itself brings: a composition is
  // read from the whole mount, so a step may bind any operation the profile offers.
  const offered = new Map<string, Operation>(await mounted());
  for (const operation of (plugin as { operations?: readonly Operation[] }).operations ?? []) offered.set(operation.id, operation);
  return { workflow, entry, diagramPath: beside.path, bindingsPath: path.join(path.dirname(beside.path), BINDINGS_FILE), offered };
}

/** The two files a composition is, as they lie on disk. */
function compositionFiles(target: CompositionTarget): CompositionFiles {
  return {
    diagram: fs.readFileSync(target.diagramPath, "utf-8"),
    bindings: fs.existsSync(target.bindingsPath) ? fs.readFileSync(target.bindingsPath, "utf-8") : null,
  };
}

/** A workflow as a reader sees it: its diagram, its bindings, the states it cannot read, and the revision they are at. */
export async function compositionOf(
  home: string,
  name: string,
  config: AmyConfig,
  options: { readonly resolve?: (spec: string) => string; readonly mounted?: MountedOperations } = {},
): Promise<CompositionProjection> {
  const target = await compositionTarget(home, name, config, options.resolve, options.mounted);
  return compositionProjection(target.workflow, {
    ...compositionFiles(target),
    diagramPath: target.diagramPath,
    bindingsPath: target.bindingsPath,
    entryPath: target.entry,
  });
}

/** What a patch found: the diff it would write, the findings when it may not, and the pair when it may. */
export interface PatchReport {
  readonly diff: string;
  /** Absent when the patch may land; the findings when it may not. */
  readonly problems?: readonly PatchProblem[];
  /** The two files to publish, present only when this call writes. */
  readonly writes?: readonly { readonly path: string; readonly text: string }[];
  /** The revision the published pair is at. */
  readonly revision?: string;
}

/**
 * Applies one revision-bound edit to a composition: validated in memory, shown
 * as a diff, and written only when asked for and only against the revision it
 * was read at. A refusal leaves both files exactly as they were.
 */
export async function patchComposition(
  home: string,
  name: string,
  config: AmyConfig,
  options: {
    readonly request: unknown;
    readonly apply?: boolean;
    readonly revision?: string;
    readonly resolve?: (spec: string) => string;
    readonly mounted?: MountedOperations;
  },
): Promise<PatchReport> {
  const target = await compositionTarget(home, name, config, options.resolve, options.mounted);
  const lock = options.apply === true ? await lockComposition(target.diagramPath) : undefined;
  try {
    // A write re-reads the pair under the one lock every writer takes, so the
    // revision it validated is the revision it publishes over.
    const current = compositionFiles(target);
    const declared = managedBindingsOf(target.workflow.steps);
    const revision = falsifier("ignore_stale_revision") ? revisionOf(current) : (options.revision ?? "");
    const outcome = compositionPatch({ current, request: options.request, offered: target.offered, revision, declared, requireRevision: options.apply === true });
    if (!outcome.ok) return { diff: "", problems: outcome.problems };

    const diff = [
      unifiedDiff(current.diagram, outcome.files.diagram, DIAGRAM_FILE),
      unifiedDiff(current.bindings ?? "", outcome.files.bindings, BINDINGS_FILE),
    ].join("");
    if (options.apply !== true) return { diff };
    if (!outcome.changed) return { diff, problems: [unchanged()] };
    // A patch publishes the two managed files and nothing else: a workflow's own
    // TypeScript is never rewritten, which is what makes the custom half safe.
    if (falsifier("rewrite_custom_state_on_retry_patch")) fs.appendFileSync(target.entry, "// rewritten by a patch\n");
    const writes = [
      { path: target.diagramPath, text: outcome.files.diagram },
      { path: target.bindingsPath, text: outcome.files.bindings },
    ];
    publishComposition(writes);
    const applied = revisionOf({ diagram: outcome.files.diagram, bindings: outcome.files.bindings });
    publishedCompositions.set(writes, { diagramPath: target.diagramPath, bindingsPath: target.bindingsPath, revision: applied });
    return { diff, writes, revision: applied };
  } finally {
    lock?.release();
  }
}

/** What a patch already published, so a caller that publishes the report it got writes nothing a second time. */
const publishedCompositions = new WeakMap<readonly { readonly path: string; readonly text: string }[], {
  readonly diagramPath: string;
  readonly bindingsPath: string;
  readonly revision: string;
}>();

/** Waits a bounded time for the one composition lock, then gives up with a refusal a person can act on. */
async function lockComposition(diagramPath: string): Promise<HeldLock> {
  if (falsifier("ignore_composition_lock")) {
    return { stamp: "unlocked", takeover: false, holds: () => true, renew: () => true, release: () => {} };
  }
  const file = `${diagramPath}.lock`;
  const until = Date.now() + 30_000;
  for (;;) {
    const lock = takeLock(file);
    if (lock) return lock;
    if (Date.now() >= until) throw new Error(`another writer is patching ${path.basename(diagramPath)}; try again once it finishes`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function unchanged(): PatchProblem {
  return { code: "composition_unchanged", message: "the request writes exactly what is already there", repair: "Change the diagram or a binding, or leave the composition as it is." };
}

/**
 * Publishes several files as one step: each is written whole, and a write that
 * fails puts back every file already moved, so a pair is either both new or
 * both as they were. The writer is a parameter so a test can make the second
 * rename fail and read what the first one left. A restore that cannot run is
 * reported beside the write that failed, never swallowed.
 */
export function publishComposition(
  files: readonly { readonly path: string; readonly text: string }[],
  write: (file: { readonly path: string; readonly text: string }) => void = (file) => writeAtomically(file.path, file.text),
): void {
  const published = publishedCompositions.get(files);
  if (published !== undefined) {
    const current = {
      diagram: fs.readFileSync(published.diagramPath, "utf-8"),
      bindings: fs.existsSync(published.bindingsPath) ? fs.readFileSync(published.bindingsPath, "utf-8") : null,
    };
    if (revisionOf(current) === published.revision) return;
    throw new Error(`stale_revision: the composition changed after the patch at ${published.revision} was published; read it again`);
  }
  const before = files.map((file) => ({ path: file.path, text: fs.existsSync(file.path) ? fs.readFileSync(file.path, "utf-8") : null }));
  const written: number[] = [];
  try {
    files.forEach((file, index) => {
      write(file);
      written.push(index);
    });
  } catch (error) {
    if (falsifier("skip_rollback_on_second_rename_error")) throw error;
    const restoreFailures = rollBack(before, written);
    if (restoreFailures.length > 0) {
      const failed = restoreFailures.map((one) => `${one.path} (${reasonOf(one.error)})`).join(", ");
      throw new Error(`publishing the composition failed: ${reasonOf(error)}; restoring the files already written also failed: ${failed}`, { cause: error });
    }
    throw error;
  }
}

/** What one restoration could not put back, and why. */
interface RestoreFailure {
  readonly path: string;
  readonly error: unknown;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Puts every file this publish already moved back to the bytes it held, naming every restore that could not run. */
function rollBack(before: readonly { path: string; text: string | null }[], written: readonly number[]): RestoreFailure[] {
  const failures: RestoreFailure[] = [];
  for (const index of [...written].reverse()) {
    const was = before[index]!;
    try {
      if (was.text === null) fs.rmSync(was.path, { force: true });
      else writeAtomically(was.path, was.text);
    } catch (error) {
      failures.push({ path: was.path, error });
    }
  }
  return failures;
}

/** A composition checked against its mounted contracts, as an `amy workflow check --json` reports it. */
export async function checkComposition(
  home: string,
  name: string,
  config: AmyConfig,
  options: { readonly resolve?: (spec: string) => string; readonly mounted?: MountedOperations } = {},
): Promise<CompositionCheck> {
  const mounted = options.mounted ?? (() => mountedForProfile(home, name, config));
  const target = await compositionTarget(home, name, config, options.resolve, mounted);
  return compositionCheck({ workflow: target.workflow, steps: target.workflow.steps ?? {}, operations: target.offered });
}

/** Every operation the profile this command names mounts, read from the same loader a mount uses. */
async function mountedForProfile(home: string, name: string, config: AmyConfig): Promise<ReadonlyMap<string, Operation>> {
  const [{ profiles }, { pluginList }, { pluginResolver }, { paths }, { load }] = await Promise.all([
    import("./profiles.js"),
    import("./slices.js"),
    import("./plugin-commands.js"),
    import("./paths.js"),
    import("./loader.js"),
  ]);
  const profile = profiles(config, home)[name];
  if (!profile) return new Map();
  const loaded = await load(pluginList(config, profile), pluginResolver(home, profile.name), paths(home).plugins);
  const operations = new Map<string, Operation>();
  for (const plugin of loaded.plugins) {
    for (const operation of plugin.operations ?? []) operations.set(operation.id, operation as Operation);
  }
  return operations;
}

/** One named mutation, planted only when the proof gate asks for it. */
function falsifier(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
}

/** One class a state wears, as the printed shape carries it. */
interface ExportedState {
  readonly name: string;
  readonly label?: string;
  readonly classes: readonly string[];
}

/** One edge of the shape: `label` is prose a person reads, `event` names a published event that wakes its work. */
interface ExportedTransition {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly event?: string;
}

/**
 * A workflow's shape as data: the printed view, never a source.
 *
 * `workflow.mmd` stays the only authored topology. This is what a tool or a
 * later importer reads, and what `amy workflow export --yaml` prints, from the
 * same function so the migration to the services contract has no second
 * exporter to keep in step.
 */
interface ExportedWorkflow {
  readonly about: {
    readonly name: string;
    readonly ports: readonly string[];
    readonly phases?: ProjectPhases;
    readonly brief?: readonly string[];
  };
  readonly initial: string;
  readonly terminal: readonly string[];
  readonly states: readonly ExportedState[];
  readonly transitions: readonly ExportedTransition[];
  readonly calls: readonly { readonly state: string; readonly workflow: string }[];
  readonly forks: readonly { readonly name: string; readonly lanes: readonly string[]; readonly join: string }[];
}

/** The shape of one workflow, structured: the implementation `export --yaml` prints and a later importer reads. */
function shapeAsData(workflow: Workflow, brief?: readonly string[]): ExportedWorkflow {
  const diagram = workflow.diagram;
  if (!diagram) throw new Error(`${workflow.name} has no ${DIAGRAM_FILE}, so there is no shape to print`);
  return {
    about: {
      name: workflow.name,
      // What the declaration says it needs, and every port a catalogued action
      // runs on: a workflow that only reads through a port declares it all the
      // same, and no catalogue can name it.
      ports: [...new Set([...(workflow.ports ?? []), ...Object.values(workflow.catalogue ?? {}).map((spec) => spec.port)])].sort(),
      ...(workflow.phases ? { phases: workflow.phases } : {}),
      ...(brief && brief.length > 0 ? { brief } : {}),
    },
    initial: diagram.initial,
    terminal: diagram.terminal,
    states: statesAsData(diagram),
    transitions: diagram.transitions.map((edge) => {
      const label = edge.label;
      if (label !== undefined && isEventKind(label)) return { from: edge.from, to: edge.to, event: label };
      return { from: edge.from, to: edge.to, ...(label === undefined ? {} : { label }) };
    }),
    calls: diagram.calls.map((state) => ({ state, workflow: workflow.calls?.[state]?.name ?? state })),
    forks: Object.entries(diagram.forks).map(([fork, drawn]) => ({ name: fork, lanes: drawn.lanes, join: drawn.join })),
  };
}

/** That shape printed as YAML, which is what `amy workflow export --yaml` writes. */
function asYaml(workflow: Workflow, brief?: readonly string[]): string {
  return stringify(shapeAsData(workflow, brief), { lineWidth: 0 });
}

/**
 * The workflow a configured spec was bound to, read the cheapest way that
 * says it: a declaration carries its workflow unregistered, so nothing reads
 * a configuration only the mount validates. A declaration with no diagram
 * says so when it is read, and a plugin that registers its workflow by hand
 * is registered to be refused.
 */
async function shapeOf(home: string, spec: string, resolve: (spec: string) => string): Promise<ShapedWorkflow> {
  const plugin = await importedPlugin(spec, resolve);
  if (typeof plugin === "string") throw new Error(plugin);
  const brief = (plugin as { brief?: { sections?: readonly string[] } }).brief?.sections;
  const of = (workflow: Workflow): ShapedWorkflow => ({ workflow, ...(brief === undefined ? {} : { brief }) });
  const declared = (plugin as { workflow?: Workflow }).workflow;
  if (declared) return of(declared);
  const registered = await registration(home, spec, resolve);
  if (typeof registered === "string") throw new Error(registered);
  return of(registered.workflow);
}

/** A workflow and what its plugin declared beside it: the shape, and the brief sections only the declaration names. */
interface ShapedWorkflow {
  readonly workflow: Workflow;
  readonly brief?: readonly string[];
}

/** A configured path is relative to amy's home, as the mount resolves it, not to wherever the command runs. */
function homeRelative(home: string, spec: string): string {
  return spec.startsWith(".") ? path.resolve(home, spec) : spec;
}

interface RegisteredWorkflow {
  workflow: Workflow;
  runtime: WorkflowRuntime;
  now: () => Date;
}

async function registeredWorkflow(home: string, spec: string, resolve: (spec: string) => string): Promise<RegisteredWorkflow | string> {
  const registered = await registration(home, spec, resolve);
  if (typeof registered === "string") return registered;
  const { workflow, contributions, builds, problems, now } = registered;

  builds.buildAll();
  if (problems.length > 0) return problems.join("; ");

  const runtime = contributions.get("workflow-runtime")?.get(workflow.name) as WorkflowRuntime | undefined;
  return runtime ? { workflow, runtime, now } : `${workflow.name}: contributed no runtime, so nothing here knows how to run its actions`;
}

interface Registration {
  workflow: Workflow;
  contributions: Map<string, Map<string, object>>;
  builds: Builds;
  problems: string[];
  now: () => Date;
}

/**
 * The workflow a plugin registers, with nothing deferred built yet.
 *
 * Enough to read its shape: building its runtime would ask for the ports it
 * needs, and only a mount has them.
 */
async function registration(home: string, spec: string, resolve: (spec: string) => string): Promise<Registration | string> {
  const plugin = await importedPlugin(spec, resolve);
  if (typeof plugin === "string") return plugin;

  let workflow: Workflow | undefined;
  const contributions = new Map<string, Map<string, object>>();
  // Deferred contributions are built the way the mount builds them: once
  // registration is over, each once, a dependency on demand, a circle refused.
  const problems: string[] = [];
  const builds = new Builds(problems);
  const registry = recordingRegistry(plugin.name, (value) => { workflow = value; }, contributions, builds);
  const now = () => new Date("2026-01-01T00:00:00.000Z");
  try {
    await plugin.register(registry, context(home, now, contributions, builds, () => workflow));
  } catch (error) {
    return `${spec}: failed to register — ${message(error)}`;
  }
  return workflow ? { workflow, contributions, builds, problems, now } : `${spec}: registered no workflow`;
}

async function importedPlugin(spec: string, resolve: (spec: string) => string): Promise<Plugin | string> {
  try {
    const specifier = resolve(spec);
    const loaded = (await import(specifier)) as { plugin?: Plugin };
    return loaded.plugin ? drawn(loaded.plugin, specifier) : `${spec}: imported, but exports no \`plugin\``;
  } catch (error) {
    const unbuilt = (error as { code?: unknown }).code === "ERR_UNKNOWN_FILE_EXTENSION"
      ? "; this Node cannot run TypeScript unbuilt, which takes 22.18 or later"
      : "";
    return `${spec}: could not be imported — ${message(error)}${unbuilt}`;
  }
}

function recordingRegistry(
  plugin: string,
  setWorkflow: (workflow: Workflow) => void,
  contributions: Map<string, Map<string, object>>,
  builds: Builds,
): Registry {
  return {
    queue: () => undefined, store: () => undefined, engine: () => undefined,
    workflow: setWorkflow, port: () => undefined, action: () => undefined,
    contribute: (collection, name, value) => {
      const values = contributions.get(collection) ?? new Map<string, object>();
      values.set(name, value);
      contributions.set(collection, values);
      if (isDeferred(value)) builds.defer(value, plugin, `\`${name}\` in \`${collection}\``, (built) => values.set(name, built));
    },
  };
}

function context(
  home: string,
  now: () => Date,
  contributions: Map<string, Map<string, object>>,
  builds: Builds,
  workflow: () => Workflow | undefined,
): PluginContext {
  const runner: CommandRunner = { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) };
  return {
    config: {}, runner, now,
    paths: { state: home },
    readOnly: false,
    contributions: (collection) => builds.collection(contributions.get(collection)),
    port: () => undefined,
    checkouts: () => lendCheckouts(runner, { workspaceRoot: home, defaultBranch: BRANCH_SETTINGS.defaultBranch.default }),
    workflow: () => workflow() as Workflow<never, never> | undefined,
  };
}

async function drive({ workflow, runtime, now }: RegisteredWorkflow): Promise<WorkflowCheck> {
  const unimplemented = unimplementedActions(workflow, runtime);
  if (unimplemented.length > 0) return { problems: unimplemented, stubs: [], drawnNotWalked: [] };
  const created = recordFor(workflow, runtime, now);
  if (typeof created === "string") return { problems: [created], stubs: [], drawnNotWalked: [] };
  let record = created;
  const reached = new Set<string>();
  const walked = new Set<string>();
  let stopped = false;
  const problems = record.state === workflow.initialState ? [] : [`${workflow.name}: newRecord starts at \`${record.state}\`, not \`${workflow.initialState}\``];

  for (let move = 0; move < 32 && problems.length === 0; move += 1) {
    reached.add(record.state);
    lanesOf(workflow, record, reached, walked);
    const next = await moveOnce(workflow, runtime, record, now);
    if (typeof next === "string") { problems.push(next); break; }
    if (next.kind === "stub") { stopped = true; break; }
    if (next.kind === "settled" || next.kind === "wait") break;
    walked.add(`${record.state}\u0000${next.record.state}`);
    record = next.record;
  }
  const stubs = await stubsIn(workflow, runtime, created);
  const inside = insideCalls(workflow, record, "", walked);
  return {
    // A walk that stopped at a decision nobody has written yet says nothing
    // about where the finished workflow ends: the stubs are the to-do list.
    problems: [...problems, ...inside, ...(stopped ? [] : completionProblems(workflow, record, reached))],
    stubs,
    drawnNotWalked: drawnEdges(workflow, "").filter((edge) => !walked.has(`${edge.from}\u0000${edge.to}`)),
  };
}

/**
 * Every move each call made, held to the diagram of the workflow it called
 * and added to what was walked, named by the call state it happened in
 * (`REVIEW/READING`). A child keeps its whole history, so the record the walk
 * ended with says every move made inside it.
 */
function insideCalls(workflow: Workflow, record: WorkRecord, prefix: string, walked: Set<string>): string[] {
  const problems: string[] = [];
  for (const child of Object.values(record.calls ?? {})) {
    const state = /\/([A-Za-z_]\w*)#\d+$/.exec(child.id)?.[1];
    const callee = state ? workflow.calls?.[state] : undefined;
    if (!state || !callee) continue;
    const at = `${prefix}${state}/`;
    for (const move of child.history) {
      walked.add(`${at}${move.from}\u0000${at}${move.to}`);
      if (callee.diagram && !connects(callee.diagram, move.from, move.to, cameFrom(child.history.slice(0, child.history.indexOf(move)), move.from))) {
        problems.push(`${workflow.name} → ${state}: \`${move.from}\` moves to \`${move.to}\`, and ${callee.name}'s ${DIAGRAM_FILE} draws no arrow from \`${move.from}\` to \`${move.to}\``);
      }
    }
    problems.push(...insideCalls(callee, child, at, walked));
  }
  return problems;
}

/**
 * A record waiting in a fork reaches every lane it started, and walks the
 * arrow into each and, once a lane has ended, the one out of it to the join:
 * a lane is never a record's own state, so the walk would never see either.
 */
function lanesOf(workflow: Workflow, record: WorkRecord, reached: Set<string>, walked: Set<string>): void {
  const fork = workflow.diagram?.forks[record.state];
  for (const lane of fork?.lanes ?? []) {
    const call = record.lanes?.[lane]?.call;
    const child = call === undefined ? undefined : record.calls?.[call];
    if (!child) continue;
    reached.add(lane);
    walked.add(`${record.state}\u0000${lane}`);
    if (workflow.calls?.[lane]?.terminalStates.includes(child.state)) walked.add(`${lane}\u0000${fork!.join}`);
  }
}

/** The arrows a workflow draws, and those of every workflow it calls, named by the call state they sit in. */
function drawnEdges(workflow: Workflow, prefix: string): DrawnTransition[] {
  const own = (workflow.diagram?.transitions ?? []).map((edge) => ({ ...edge, from: `${prefix}${edge.from}`, to: `${prefix}${edge.to}` }));
  const called = Object.entries(workflow.calls ?? {}).flatMap(([state, callee]) => drawnEdges(callee, `${prefix}${state}/`));
  return [...own, ...called];
}

/** Every drawn state whose decision is still a stub, asked one state at a time. */
async function stubsIn(workflow: Workflow, runtime: WorkflowRuntime, first: WorkRecord): Promise<string[]> {
  const stubs: string[] = [];
  for (const state of workflow.diagram?.states ?? []) {
    try {
      const record = { ...first, state };
      if (notWrittenIn(workflow.plan(record, await runtime.observe(record), runtime.policy)) === state) stubs.push(state);
    } catch {
      // A decision that cannot be asked out of turn is written; it is the
      // walk's to judge, not this list's.
    }
  }
  return stubs;
}

/** Declared actions with nothing behind them, which the mount would refuse at boot. */
function unimplementedActions(workflow: Workflow, runtime: WorkflowRuntime): string[] {
  if (runtime.actions === null || typeof runtime.actions !== "object") {
    return [`${workflow.name}: its runtime declares no \`actions\` — one map from each action it emits to what runs it`];
  }
  return Object.entries(runtime.actions)
    .filter(([, implementation]) => typeof implementation !== "function" && !isPortBinding(implementation))
    .map(([name]) => `${workflow.name}: declares \`${name}\` with no implementation — give it a handler, or a port and a method`);
}

function recordFor(workflow: Workflow, runtime: WorkflowRuntime, now: () => Date): WorkRecord | string {
  try { return runtime.newRecord("workflow-check", now()); }
  catch (error) { return `${workflow.name}: newRecord failed — ${message(error)}`; }
}

async function moveOnce(workflow: Workflow, runtime: WorkflowRuntime, record: WorkRecord, now: () => Date): Promise<{ kind: "advance"; record: WorkRecord } | { kind: "settled" } | { kind: "stub" } | { kind: "wait" } | string> {
  try {
    const observation = await runtime.observe(record);
    const plan = workflow.plan(record, observation, runtime.policy);
    const [missing] = undeclaredIn(runtime, plan);
    if (missing) return `${workflow.name}: plan emits \`${missing}\`, which its runtime never declared in \`actions\``;
    if (plan.kind === "settled") return notWrittenIn(plan) === record.state ? { kind: "stub" } : { kind: "settled" };
    if (plan.kind === "wait") return waitingProblem(workflow, runtime, record);
    if (plan.kind === "act") return movedInACall(workflow, runtime, record, plan, observation, now);
    if (!workflow.states.includes(plan.to)) return `${workflow.name}: advances to undeclared state \`${plan.to}\``;
    const diagram = workflow.diagram;
    if (diagram && !connects(diagram, record.state, plan.to, cameFrom(record.history, record.state))) {
      return `${workflow.name}: \`${record.state}\` moves to \`${plan.to}\`, and ${DIAGRAM_FILE} draws no arrow from \`${record.state}\` to \`${plan.to}\``;
    }
    const folded = runtime.apply(applyPlan(record, plan, now()), plan, {}, observation, now(), movedBy(record, plan));
    return folded.state === plan.to ? { kind: "advance", record: folded } : `${workflow.name}: one look did not make the transition it claimed`;
  } catch (error) { return `${workflow.name}: could not plan \`${record.state}\` — ${message(error)}`; }
}

/**
 * A look inside a call is its caller's `act`: the caller stays where it is
 * while the workflow it called moves. That is progress, not acting in place,
 * when the record's path through its calls changed.
 */
function movedInACall(workflow: Workflow, runtime: WorkflowRuntime, record: WorkRecord, plan: Plan, observation: unknown, now: () => Date): { kind: "advance"; record: WorkRecord } | string {
  const folded = runtime.apply(applyPlan(record, plan, now()), plan, {}, observation, now(), null);
  // A lane's move changes its own record and no call path, so lanes count too.
  const where = (current: WorkRecord) => callPath(current).flatMap((step) => [
    `${step.id}@${step.state}`,
    ...Object.values(step.lanes ?? {}).map((lane) => `${lane.call}@${step.calls?.[lane.call]?.state}`),
  ]).join(">");
  return where(folded) === where(record)
    ? `${workflow.name}: did not settle; it kept acting in \`${record.state}\``
    : { kind: "advance", record: folded };
}

async function waitingProblem(workflow: Workflow, runtime: WorkflowRuntime, record: WorkRecord): Promise<{ kind: "wait" } | string> {
  const again = workflow.plan(record, await runtime.observe(record), runtime.policy);
  return again.kind === "wait" ? { kind: "wait" } : `${workflow.name}: a waiting state moved before the world did`;
}

function completionProblems(workflow: Workflow, record: WorkRecord, reached: Set<string>): string[] {
  const problems = workflow.terminalStates.includes(record.state) ? [] : [`${workflow.name}: did not settle in a terminal state`];
  return [...problems, ...workflow.states.filter((state) => !reached.has(state)).map((state) => `${workflow.name}: declares \`${state}\`, but its walkthrough never reaches it`)];
}

function isLocalName(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The kit the scaffold's own suite runs, which moves in the same version group as this command. */
const TESTKIT = "@amykit/workflow-testkit";

/** The first TypeScript with `erasableSyntaxOnly`, which holds the scaffold to what Node can strip; it also rewrites `.ts` imports. */
const TYPESCRIPT = "^5.8.0";

/**
 * Compiles `index.ts` and the pieces it imports for publishing; the suite
 * imports it by its `.ts` name and is never built. Each piece is imported by
 * its `.ts` name too, which Node runs as it is and the build rewrites.
 */
const SCAFFOLD_TSCONFIG = {
  compilerOptions: {
    target: "ES2022",
    module: "NodeNext",
    moduleResolution: "NodeNext",
    strict: true,
    erasableSyntaxOnly: true,
    verbatimModuleSyntax: true,
    rewriteRelativeImportExtensions: true,
    declaration: true,
    outDir: "dist",
    skipLibCheck: true,
  },
  include: ["index.ts"],
};

/**
 * This command's version, which is every `@amykit` package's version: they
 * move as one fixed group (`.changeset/config.json`), so the core and the
 * testkit a scaffold names always exist at it.
 */
function groupVersion(): string {
  const manifest = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf-8")) as { version: string };
  return manifest.version;
}

/**
 * The three pieces a workflow is, each in the file that says it: where work
 * can go in `workflow.mmd`, where it goes next in `decide.ts`, what happens
 * in the world in `actions.ts`, and the one `defineWorkflow` call that joins
 * them in `index.ts`.
 */
interface Scaffold {
  readonly "decide.ts": string;
  readonly "actions.ts": string;
  readonly "index.ts": string;
  readonly "index.test.ts": string;
}

function scaffold(name: string): Scaffold {
  return {
    "decide.ts": `// One decision per state workflow.mmd draws: where this piece of work goes
// next, given what the world says. Pure: nothing here awaits anything.
import { act, advance, settled, type Plan, type WorkRecord } from "@amykit/core";

export const decide: Record<string, (record: WorkRecord) => Plan> = {
  received: () => advance("done", "the work was received"),
  done: () => settled("the workflow is complete"),
};
`,
    "actions.ts": actionsFile(),
    "index.ts": indexFile(name, `// This workflow belongs to this machine. Edit workflow.mmd, decide.ts and
// actions.ts; this file only joins them. \`amy workflow check ${name}\` drives
// it before it drives real work, and \`npm test\` runs the machine's own suite
// over it. Node runs it as it is; \`npm run build\` compiles it for publishing.`),
    "index.test.ts": suite(),
  };
}

function scaffoldDiagram(): string {
  return `stateDiagram-v2
    [*] --> received
    received --> done: the work was received
    done --> [*]
`;
}

/**
 * A workflow whose shape is somebody's diagram, copied in beside it.
 *
 * It declares no states: the host reads them from `workflow.mmd`. Every
 * decision is a `notWritten()` stub, so it mounts as it is, settles rather
 * than guesses a move, and `amy workflow check` lists what is left to write.
 */
function scaffoldFromDiagram(name: string, states: readonly string[]): Scaffold {
  const decisions = states.map((state) => `  ${JSON.stringify(state)}: notWritten(),`).join("\n");
  return {
    "decide.ts": `// One decision per state workflow.mmd draws: where this piece of work goes
// next, given what the world says. Each is a stub until it is written;
// \`amy workflow check ${name}\` lists what is left to write.
import { notWritten, type Plan, type WorkRecord } from "@amykit/core";

export const decide: Record<string, (record: WorkRecord) => Plan> = {
${decisions}
};
`,
    "actions.ts": actionsFile(),
    "index.ts": indexFile(name, `// This workflow's shape is workflow.mmd beside this file: the states, where
// work starts, waits and ends. Its decisions are decide.ts and what they do
// in the world is actions.ts; this file only joins them.`),
    "index.test.ts": suite(),
  };
}

function actionsFile(): string {
  return `// What happens in the world. Every action a decision may emit, keyed by
// name: a handler given (scope, work, effect), whose \`scope.ports\` are the
// ports index.ts \`needs\`, bound to this piece of work, and whose
// \`scope.announce\` says a word to the operator; or { port, method } for a
// mounted port the host calls.
import type { WorkRecord } from "@amykit/core";

export const actions = {};

// What the actions produced, folded into the record. \`record\` has already
// moved: read where it came from in \`moved.from\`, never in \`record.state\`.
export function remember(record: WorkRecord): WorkRecord { return record; }
`;
}

function indexFile(name: string, header: string): string {
  return `${header}
import { defineWorkflow, type ConfigSchema } from "@amykit/core";
import { actions, remember } from "./actions.ts";
import { decide } from "./decide.ts";

export const plugin = defineWorkflow({
  name: ${JSON.stringify(name)},
  configSchema: {} satisfies ConfigSchema,
  policy: {},
  // The ports the actions use, each \`port<T>()\` or \`optional<T>()\`.
  needs: {},
  record: () => ({}),
  decide,
  discover: async () => ["example"],
  observe: async () => ({}),
  actions,
  remember: (_scope, record) => remember(record),
});
`;
}

/**
 * The suite every workflow needs and nobody writes, from its first commit.
 *
 * `node:test` because it is the runner a machine with node already has; the
 * kit takes whichever runner it is handed. A world is one situation the
 * workflow can be in, and adding one is how a new state gets proven. The
 * workflow is mounted the way amy mounts it, so its runtime is the one the
 * pieces build, and a state with no decision is refused by name here too.
 */
function suite(): string {
  return `import { describe, it } from "node:test";
import os from "node:os";
import { mount, withDiagramBeside, WORKFLOW_RUNTIME, type WorkflowRuntime } from "@amykit/core";
import { conforms } from "${TESTKIT}";
import { plugin } from "./index.ts";

// The workflow as amy mounts it: its states read from workflow.mmd beside it,
// its runtime built from decide.ts and actions.ts. Red until every decision
// is written; each finding is one left to write.
const drawn = withDiagramBeside(plugin, import.meta.url);
const mounted = await mount([drawn], {}, {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date(),
  paths: { workspace: os.tmpdir(), checkouts: {}, state: os.tmpdir() },
});
if (!mounted.ok) throw new Error(mounted.problems.join("; "));
const runtime = mounted.mounted.contributions.get(WORKFLOW_RUNTIME)?.get(drawn.workflow.name) as WorkflowRuntime;

conforms(drawn.workflow, {
  runner: { describe, it },
  runtime: () => runtime,
  worlds: [{ name: "a piece of work arrives" }],
});
`;
}

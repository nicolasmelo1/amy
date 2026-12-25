// L4.THE_SURFACE_IS_THE_REGISTRY: packages/services/surface.yaml names every
// endpoint before it is built, and agrees with the contract about what is
// delivered (plans/every-endpoint-is-named-before-it-is-built.md).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "yaml";
import { report, root } from "./read.js";

type Json = Record<string, unknown>;

export interface SurfaceOperation {
  readonly id: string;
  readonly domain: string;
  readonly method: string;
  readonly path: string;
  readonly cli?: readonly (readonly string[])[];
  readonly localOnly: boolean;
  readonly writes: readonly string[];
  readonly status: string;
  readonly plan: string;
}

export interface SurfaceView {
  readonly id: string;
  readonly slot: string;
  readonly surface: string;
  readonly params?: Json;
  readonly intents?: readonly string[];
  readonly localOnly: boolean;
  readonly status: string;
  readonly plan: string;
}

export interface Surface {
  readonly operations: readonly SurfaceOperation[];
  readonly views: readonly SurfaceView[];
}

export interface RegistryOperation {
  readonly id: string;
  readonly domain: string;
  readonly method: string;
  readonly path: string;
  readonly cli: readonly (readonly string[])[];
  readonly localOnly: boolean;
  readonly writes: readonly string[];
}

export interface RegistryView {
  readonly id: string;
  readonly slot: string;
  readonly surface: string;
  readonly params: Json;
  readonly localOnly: boolean;
}

export interface Registry {
  readonly operations: readonly RegistryOperation[];
  readonly views: readonly RegistryView[];
}

/** What the repository says about a plan: a row on the board, or a design note. */
export interface Board {
  readonly onBoard: (plan: string) => boolean;
  readonly hasNote: (plan: string) => boolean;
}

/** One command's words as written on the command line. */
const spelled = (commands: readonly (readonly string[])[]): string => commands.map((one) => one.join(" ")).join(" | ");

/** A value as JSON says it, keys in a stable order so two schemas compare by content. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  const entries = Object.entries(value as Json).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, held]) => `${JSON.stringify(key)}:${canonical(held)}`).join(",")}}`;
}

function registryOperation(id: string, method: string, at: string, operation: Json): RegistryOperation {
  const cli = (operation["x-amy-cli"] as { words?: unknown } | undefined)?.words;
  const words = Array.isArray(cli) ? cli.map((one) => String(one)) : [];
  const writes = operation["x-amy-writes"];
  return {
    id,
    domain: String(operation["x-amy-domain"] ?? ""),
    method,
    path: at,
    cli: words.length > 0 ? [words] : [],
    localOnly: operation["x-amy-local-only"] === true,
    writes: Array.isArray(writes) ? writes.map((one) => String(one)) : [],
  };
}

/** The operations and fixed views the contract document offers, by the door fields a surface names. */
export function registryOf(document: Json): Registry {
  const operations: RegistryOperation[] = [];
  for (const [at, methods] of Object.entries((document.paths ?? {}) as Record<string, Json>)) {
    for (const [method, described] of Object.entries(methods)) {
      const operation = described as Json;
      if (typeof operation.operationId === "string") operations.push(registryOperation(operation.operationId, method, at, operation));
    }
  }
  const views = ((document["x-amy-views"] ?? []) as Json[]).map((view) => ({
    id: String(view.viewId),
    slot: String(view.slot),
    surface: String(view.surface),
    params: (view.paramsSchema ?? {}) as Json,
    localOnly: view.localOnly === true,
  }));
  return { operations, views };
}

/** Each way a delivered operation and the registry's own declaration of it disagree. */
function operationDisagreements(operation: SurfaceOperation, built: RegistryOperation, where: string): string[] {
  const problems: string[] = [];
  const differs = (field: string, mine: string, theirs: string): void => {
    if (mine !== theirs) problems.push(`${where} says ${field} ${mine}, and the registry has ${theirs}`);
  };
  differs("domain", JSON.stringify(operation.domain), JSON.stringify(built.domain));
  differs("method", JSON.stringify(operation.method), JSON.stringify(built.method));
  differs("path", JSON.stringify(operation.path), JSON.stringify(built.path));
  differs("cli", JSON.stringify(spelled(operation.cli ?? [])), JSON.stringify(spelled(built.cli)));
  differs("localOnly", JSON.stringify(operation.localOnly), JSON.stringify(built.localOnly));
  differs("writes", canonical([...operation.writes].sort()), canonical([...built.writes].sort()));
  return problems;
}

function deliveredOperationProblems(operation: SurfaceOperation, built: RegistryOperation | undefined, board: Board): string[] {
  const where = `delivered operation \`${operation.id}\``;
  if (built === undefined) return [`${where} is not in the registry; build it, or mark it planned`];
  const problems = operationDisagreements(operation, built, where);
  if (!board.hasNote(operation.plan)) problems.push(`${where} names ${operation.plan}, and no design note carries it`);
  return problems;
}

function plannedOperationProblems(operation: SurfaceOperation, built: RegistryOperation | undefined, board: Board): string[] {
  const problems: string[] = [];
  if (built !== undefined) {
    problems.push(`operation \`${operation.id}\` is planned in surface.yaml and already in the registry; flip it to delivered in the pull request that builds it`);
  }
  if (!board.onBoard(operation.plan)) {
    problems.push(`entry \`${operation.id}\` names ${operation.plan}, which is not a row of plans/next-steps.md`);
  }
  return problems;
}

/** Each way a delivered view and what listViews answers disagree. */
function viewDisagreements(view: SurfaceView, answered: RegistryView, where: string): string[] {
  const problems: string[] = [];
  const differs = (field: string, mine: string, theirs: string): void => {
    if (mine !== theirs) problems.push(`${where} says ${field} ${mine}, and listViews answers ${theirs}`);
  };
  differs("slot", JSON.stringify(view.slot), JSON.stringify(answered.slot));
  differs("surface", JSON.stringify(view.surface), JSON.stringify(answered.surface));
  differs("params", canonical(view.params ?? {}), canonical(answered.params));
  differs("localOnly", JSON.stringify(view.localOnly), JSON.stringify(answered.localOnly));
  return problems;
}

function deliveredViewProblems(view: SurfaceView, answered: RegistryView | undefined, board: Board): string[] {
  const where = `delivered view \`${view.id}\``;
  if (answered === undefined) return [`${where} is not answered by listViews; build it, or mark it planned`];
  const problems = viewDisagreements(view, answered, where);
  if (!board.hasNote(view.plan)) problems.push(`${where} names ${view.plan}, and no design note carries it`);
  return problems;
}

function plannedViewProblems(view: SurfaceView, answered: RegistryView | undefined, board: Board): string[] {
  const problems: string[] = [];
  if (answered !== undefined) {
    problems.push(`\`${view.id}\` is planned in surface.yaml and already answered by listViews; flip it to delivered in the pull request that builds it`);
  }
  if (!board.onBoard(view.plan)) {
    problems.push(`entry \`${view.id}\` names ${view.plan}, which is not a row of plans/next-steps.md`);
  }
  return problems;
}

/** Every intent a view names has to be an operation the surface itself lists. */
function intentProblems(view: SurfaceView, listed: ReadonlySet<string>): string[] {
  return (view.intents ?? [])
    .filter((intent) => !listed.has(intent))
    .map((intent) => `view \`${view.id}\` names intent \`${intent}\`, which is no operation in surface.yaml`);
}

function operationStatusProblems(operation: SurfaceOperation, held: RegistryOperation | undefined, board: Board): string[] {
  if (operation.status === "delivered") return deliveredOperationProblems(operation, held, board);
  if (operation.status === "planned") return plannedOperationProblems(operation, held, board);
  return [`entry \`${operation.id}\` has unknown status \`${operation.status}\`; use \`planned\` or \`delivered\``];
}

function viewStatusProblems(view: SurfaceView, held: RegistryView | undefined, board: Board): string[] {
  if (view.status === "delivered") return deliveredViewProblems(view, held, board);
  if (view.status === "planned") return plannedViewProblems(view, held, board);
  return [`entry \`${view.id}\` has unknown status \`${view.status}\`; use \`planned\` or \`delivered\``];
}

/** Everything that makes the surface and the registry disagree, each finding naming its entry. */
export function surfaceProblems(surface: Surface, registry: Registry, board: Board): string[] {
  const problems: string[] = [];
  const operations = new Set<string>();
  const listed = new Set(surface.operations.map((one) => one.id));
  const built = new Map(registry.operations.map((one) => [one.id, one]));
  const answered = new Map(registry.views.map((one) => [one.id, one]));

  for (const operation of surface.operations) {
    if (operations.has(operation.id)) problems.push(`entry \`${operation.id}\` is listed more than once in surface.yaml`);
    operations.add(operation.id);
    problems.push(...operationStatusProblems(operation, built.get(operation.id), board));
  }
  for (const operation of registry.operations) {
    if (!listed.has(operation.id)) problems.push(`operation \`${operation.id}\` is in the registry and in no entry of surface.yaml; name it before it is built`);
  }

  const views = new Set<string>();
  for (const view of surface.views) {
    if (views.has(view.id)) problems.push(`entry \`${view.id}\` is listed more than once in surface.yaml`);
    views.add(view.id);
    problems.push(...intentProblems(view, listed));
    problems.push(...viewStatusProblems(view, answered.get(view.id), board));
  }
  for (const view of registry.views) {
    if (!views.has(view.id)) problems.push(`fixed view \`${view.id}\` is answered by listViews and in no entry of surface.yaml`);
  }
  return problems;
}

/** What the tree says about a plan: a row of plans/next-steps.md, or a note under docs/design. */
export function boardOf(directory: string): Board {
  const rows = path.join(directory, "plans/next-steps.md");
  return {
    onBoard: (plan: string) => {
      if (!fs.existsSync(rows)) return false;
      const target = plan.replace(/^plans\//, "");
      return fs.readFileSync(rows, "utf8").split("\n").some((line) => line.includes(`](${target})`) || line.includes(`](plans/${target})`));
    },
    hasNote: (plan: string) => plan.startsWith("docs/design/") && plan.endsWith(".md") && fs.existsSync(path.join(directory, plan)),
  };
}

function main(): void {
  const surfacePath = path.join(root, "packages/services/surface.yaml");
  const documentPath = path.join(root, "packages/services/openapi.json");
  const problems: string[] = [];
  if (!fs.existsSync(surfacePath)) problems.push("packages/services/surface.yaml is missing; the surface names every endpoint before it is built");
  if (!fs.existsSync(documentPath)) problems.push("packages/services/openapi.json is missing; run `npm run build`, which writes it from the contract");
  if (problems.length === 0) {
    const surface = yaml.parse(fs.readFileSync(surfacePath, "utf8")) as Partial<Surface> | null;
    const document = JSON.parse(fs.readFileSync(documentPath, "utf8")) as Json;
    const declared: Surface = { operations: surface?.operations ?? [], views: surface?.views ?? [] };
    problems.push(...surfaceProblems(declared, registryOf(document), boardOf(root)));
  }
  report("L4.THE_SURFACE_IS_THE_REGISTRY", problems);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

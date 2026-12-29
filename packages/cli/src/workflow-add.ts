import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CommandRunner, DIAGRAM_FILE } from "@amykit/core";
import { packageEntrySpecifier } from "./spec.js";
import { workflowsDirectory } from "./workflow.js";
import { fetchSource, sourceOfManifest } from "./fork.js";
import { runNpm } from "./install.js";

interface Manifest {
  name?: string;
  main?: unknown;
  exports?: unknown;
  dependencies?: Record<string, string>;
}

/** Where a copied callee comes from: its root, its entry, and what it says it depends on. */
interface Source {
  readonly root: string;
  readonly entry: string;
  readonly manifest: Manifest;
}

/** One file to copy, and the relative specifiers in it that have to be rewritten to the file they reached. */
interface Copied {
  readonly file: string;
  readonly rewrites: ReadonlyMap<string, string>;
}

export interface AddInto {
  readonly runner: CommandRunner;
  /** Where a package specifier is resolved from: the plugins amy installed. */
  readonly pluginsRoot?: string;
}

export interface AddedInto {
  /** The directory the copy is in. */
  readonly directory: string;
  /** The copied entry, which is what the caller imports. */
  readonly entry: string;
}

/**
 * Copies a workflow into another one's directory, so the caller owns it: its
 * diagram, its entry and every file the entry imports by a relative path,
 * and its manifest — and the same for any workflow it imports in turn. What
 * it depends on is added to the caller's manifest and installed, and a
 * dependency that cannot be resolved, or that the caller already holds at a
 * version the copy cannot use, refuses the copy before anything is written.
 *
 * Nothing updates the copy afterwards. That is the point of it — the way
 * shadcn/ui hands out a component: the source becomes the caller's to read
 * and change — and it is called the same way the package would be.
 */
export async function addWorkflowInto(home: string, spec: string, into: string, options: AddInto): Promise<AddedInto> {
  const caller = path.join(workflowsDirectory(home), into);
  const callerManifest = path.join(caller, "package.json");
  if (!fs.existsSync(callerManifest)) {
    throw new Error(`there is no workflow of your own called \`${into}\` under ${workflowsDirectory(home)}; write one with \`amy workflow new ${into}\``);
  }
  const located = await sourceOf(spec, options.pluginsRoot ?? path.join(home, "plugins"), options.runner);
  try {
    return await copyInto(caller, callerManifest, located.source, spec, options);
  } finally {
    located.dispose();
  }
}

async function copyInto(caller: string, callerManifest: string, source: Source, spec: string, options: AddInto): Promise<AddedInto> {
  const name = copyName(source);
  const target = path.join(caller, "workflows", name);
  if (fs.existsSync(target)) throw new Error(`${target} already exists; it is yours to edit there, or remove it first`);

  const files = filesOf(source);
  const owned = JSON.parse(fs.readFileSync(callerManifest, "utf-8")) as Manifest;
  const needed = await dependenciesToInstall(source, files, owned, caller, options.runner, spec);

  for (const { file, rewrites } of files) {
    const to = path.join(target, path.relative(source.root, file));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (rewrites.size === 0) {
      fs.copyFileSync(file, to);
      continue;
    }
    let text = fs.readFileSync(file, "utf-8");
    for (const [written, reached] of rewrites) text = text.split(`"${written}"`).join(`"${reached}"`).split(`'${written}'`).join(`'${reached}'`);
    fs.writeFileSync(to, text, "utf-8");
  }
  const entry = path.join(target, path.relative(source.root, source.entry));
  if (needed.length === 0) return { directory: target, entry };
  const installed = await runNpm(options.runner, ["install", "--no-audit", "--no-fund", ...needed], { cwd: caller });
  if (!installed.ok) {
    throw new Error(`copied ${name} into ${target}, and installing what it depends on failed: ${installed.stderr || installed.stdout}`);
  }
  return { directory: target, entry };
}

/**
 * A path to a directory or an entry, or a package installed where amy keeps
 * its plugins. An installed package is copied from its source, not its
 * `dist`: the repository its manifest names, at the tag its installed version
 * was released under (S12), so the copy is code a person reads and edits.
 */
async function sourceOf(spec: string, pluginsRoot: string, runner: CommandRunner): Promise<{ source: Source; dispose: () => void }> {
  const local = path.resolve(spec);
  if (fs.existsSync(local)) {
    const directory = fs.statSync(local).isDirectory();
    const root = directory ? local : packageRootOf(path.dirname(local)) ?? path.dirname(local);
    const manifest = manifestAt(root);
    return { source: { root, entry: directory ? entryOf(root, manifest) : local, manifest }, dispose: () => {} };
  }
  // Read off the directory rather than resolved through the package: a
  // package whose `exports` names only `.` refuses `pkg/package.json`.
  const installed = path.join(pluginsRoot, "node_modules", ...spec.split("/"));
  if (!fs.existsSync(path.join(installed, "package.json"))) {
    throw new Error(`${spec} is neither a path nor a package installed under ${pluginsRoot}; \`amy add ${spec}\` installs it first`);
  }
  const fetched = await fetchSource(runner, sourceOfManifest(manifestAt(installed), spec), spec);
  try {
    const manifest = manifestAt(fetched.directory);
    return { source: { root: fetched.directory, entry: sourceEntryOf(fetched.directory, manifest), manifest }, dispose: fetched.dispose };
  } catch (error) {
    fetched.dispose();
    throw error;
  }
}

/**
 * The source file a package's built entry is compiled from: the declared
 * entry when it is there, and otherwise the same path under the tsconfig's
 * `rootDir` instead of its `outDir`, as TypeScript rather than JavaScript.
 */
function sourceEntryOf(root: string, manifest: Manifest): string {
  if (manifest.exports === undefined && manifest.main === undefined) return entryOf(root, manifest);
  // The source a declared entry is compiled from wins over the entry itself:
  // a repository that also commits its build would otherwise hand out `dist`.
  const declared = fileURLToPath(packageEntrySpecifier(root));
  const options = tsconfigOptions(root);
  const outDir = path.resolve(root, options.outDir ?? "dist");
  const rootDir = path.resolve(root, options.rootDir ?? "src");
  const relative = path.relative(outDir, declared);
  const candidates = relative.startsWith("..") ? [] : [path.join(rootDir, relative.replace(/\.js$/, ".ts")), path.join(rootDir, relative)];
  const entry = [...candidates, declared].find((candidate) => fs.existsSync(candidate));
  if (!entry) throw new Error(`${root} declares ${path.relative(root, declared)} as its entry, and its source has neither it nor the file it is compiled from`);
  return entry;
}

function tsconfigOptions(root: string): { outDir?: string; rootDir?: string } {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, "tsconfig.json"), "utf-8")) as { compilerOptions?: { outDir?: string; rootDir?: string } };
    return parsed.compilerOptions ?? {};
  } catch {
    return {};
  }
}

function manifestAt(root: string): Manifest {
  const file = path.join(root, "package.json");
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf-8")) as Manifest) : {};
}

function packageRootOf(from: string): string | undefined {
  for (let directory = from; ; directory = path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, "package.json"))) return directory;
    if (path.dirname(directory) === directory) return undefined;
  }
}

/**
 * The file a workflow is entered by: what its manifest declares, read the way
 * Node reads it, or the index beside it when it declares nothing.
 */
function entryOf(root: string, manifest: Manifest): string {
  if (manifest.exports !== undefined || manifest.main !== undefined) {
    const declared = fileURLToPath(packageEntrySpecifier(root));
    if (!fs.existsSync(declared)) throw new Error(`${root} declares ${path.relative(root, declared)} as its entry, which is not there`);
    return declared;
  }
  const entry = ["index.ts", "index.js"].map((file) => path.join(root, file)).find((file) => fs.existsSync(file));
  if (!entry) throw new Error(`${root} has no entry: no \`exports\`, \`main\`, index.ts or index.js`);
  return entry;
}

/** The directory a copy goes into: the package's unscoped name without its `workflow-` prefix. */
function copyName(source: Source): string {
  const named = source.manifest.name?.split("/").at(-1) ?? path.basename(source.root);
  return named.replace(/^workflow-/, "");
}

/**
 * Every file the copy needs: the entry with every file it reaches by a
 * relative import, however deep, and for each directory those files sit in,
 * the diagram and manifest it holds — so a workflow imported by the one being
 * copied keeps its own shape and its own package boundary. A file outside the
 * source's root is refused, because the copy could not keep its path.
 */
function filesOf(source: Source): Copied[] {
  const copied = new Map<string, Copied>();
  const pending = [source.entry];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (copied.has(file)) continue;
    if (path.relative(source.root, file).startsWith("..")) {
      throw new Error(`${file} is imported from outside ${source.root}, so a copy could not keep its path`);
    }
    const rewrites = new Map<string, string>();
    for (const written of relativeImports(fs.readFileSync(file, "utf-8"))) {
      const reached = resolved(path.dirname(file), written, file);
      const asWritten = path.resolve(path.dirname(file), written);
      // Node imports the file a specifier names and nothing else, so a
      // `.js` that stood for its `.ts` is rewritten to the file copied.
      if (reached !== asWritten) rewrites.set(written, relativeSpecifier(path.dirname(file), reached));
      pending.push(reached);
    }
    copied.set(file, { file, rewrites });
  }
  for (const directory of directoriesOf(source.root, [...copied.keys()])) {
    for (const boundary of [DIAGRAM_FILE, "package.json"]) {
      const file = path.join(directory, boundary);
      if (fs.existsSync(file) && !copied.has(file)) copied.set(file, { file, rewrites: new Map() });
    }
  }
  const diagram = [path.dirname(source.entry), source.root].map((directory) => path.join(directory, DIAGRAM_FILE)).find((candidate) => copied.has(candidate));
  if (!diagram) throw new Error(`${source.root} has no ${DIAGRAM_FILE}, so what it would copy is not a workflow`);
  return [...copied.values()];
}

/** Every directory from the source's root down to each file. */
function directoriesOf(root: string, files: readonly string[]): Set<string> {
  const directories = new Set<string>([root]);
  for (const file of files) {
    for (let directory = path.dirname(file); directory.startsWith(root); directory = path.dirname(directory)) {
      directories.add(directory);
      if (directory === root) break;
    }
  }
  return directories;
}

/**
 * The relative specifiers a module imports: the string after `from`, after a
 * bare `import`, or inside `import(…)`. Read token by token, so a comment
 * between the tokens is skipped and an import written inside a comment or
 * another string is not one.
 */
export function relativeImports(text: string): string[] {
  const found = new Set<string>();
  let previous = "";
  for (const token of tokens(text)) {
    if (token.kind === "string" && ["from", "import", "import("].includes(previous) && /^\.{1,2}\//.test(token.value)) found.add(token.value);
    previous = token.kind === "punctuation" && token.value === "(" && previous === "import" ? "import(" : token.kind === "string" ? "string" : token.value;
  }
  return [...found];
}

type Token = { readonly kind: "string" | "word" | "punctuation"; readonly value: string };

/** A module's code as words, punctuation and plain strings, with comments and template literals left out. */
function* tokens(text: string): Generator<Token> {
  for (let at = 0; at < text.length;) {
    const [token, next] = tokenAt(text, at);
    if (token) yield token;
    at = next;
  }
}

/** The token that starts at `at`, if any, and where the next one may start. */
function tokenAt(text: string, at: number): [Token | undefined, number] {
  const char = text[at]!;
  if (char === "/" && text[at + 1] === "/") return [undefined, lineEnd(text, at)];
  if (char === "/" && text[at + 1] === "*") return [undefined, commentEnd(text, at)];
  if (char === "\"" || char === "'" || char === "`") {
    const end = stringEnd(text, at, char);
    return [char === "`" ? { kind: "punctuation", value: "`" } : { kind: "string", value: text.slice(at + 1, end) }, end + 1];
  }
  if (/\s/.test(char)) return [undefined, at + 1];
  const word = /^[A-Za-z_$][\w$]*/.exec(text.slice(at, at + 64))?.[0];
  return word ? [{ kind: "word", value: word }, at + word.length] : [{ kind: "punctuation", value: char }, at + 1];
}

function lineEnd(text: string, from: number): number {
  const end = text.indexOf("\n", from);
  return end < 0 ? text.length : end;
}

function commentEnd(text: string, from: number): number {
  const end = text.indexOf("*/", from + 2);
  return end < 0 ? text.length : end + 2;
}

/** Where a string that opens at `from` closes, past every escaped quote. */
function stringEnd(text: string, from: number, quote: string): number {
  for (let at = from + 1; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === quote) return at;
  }
  return text.length;
}

/** A relative specifier as a file: as written, or the TypeScript a `.js` specifier stands for. */
function resolved(directory: string, specifier: string, from: string): string {
  const exact = path.resolve(directory, specifier);
  const candidates = [exact, exact.replace(/\.js$/, ".ts"), `${exact}.ts`, `${exact}.js`, path.join(exact, "index.ts"), path.join(exact, "index.js")];
  const file = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!file) throw new Error(`${from} imports ${specifier}, which is not there`);
  return file;
}

function relativeSpecifier(from: string, to: string): string {
  const relative = path.relative(from, to).split(path.sep).join("/");
  return relative.startsWith(".") ? relative : `./${relative}`;
}

/**
 * What the copy depends on that its caller does not, as `name@range`, every
 * one checked against the registry before anything is written. A dependency
 * the caller already holds is skipped only when the version it holds is one
 * the copy can use; one it cannot is refused, because the copy would resolve
 * the caller's.
 */
async function dependenciesToInstall(
  source: Source,
  files: readonly Copied[],
  owned: Manifest,
  caller: string,
  runner: CommandRunner,
  spec: string,
): Promise<string[]> {
  const needed: string[] = [];
  const problems: string[] = [];
  for (const [dependency, ranges] of wantedBy(files)) {
    // Every copied module resolves the caller's one copy of a package, so
    // two ranges for it are one too many.
    if (ranges.size > 1) {
      problems.push(`${dependency} at both ${[...ranges].join(" and ")}, and the copy can only hold one`);
      continue;
    }
    const [range] = [...ranges] as [string];
    const held = owned.dependencies?.[dependency];
    const problem = held === undefined
      ? await unresolvable(runner, dependency, range)
      : unusable(caller, dependency, range, held);
    if (problem) problems.push(problem);
    else if (held === undefined) needed.push(`${dependency}@${range}`);
  }
  if (problems.length > 0) {
    throw new Error(`${source.manifest.name ?? spec} depends on ${problems.join("; ")}; nothing was copied`);
  }
  return needed;
}

/** Every range any manifest in the copy asks of each dependency. */
function wantedBy(files: readonly Copied[]): Map<string, Set<string>> {
  const wanted = new Map<string, Set<string>>();
  for (const { file } of files) {
    if (path.basename(file) !== "package.json") continue;
    for (const [dependency, range] of Object.entries(manifestAt(path.dirname(file)).dependencies ?? {})) {
      wanted.set(dependency, (wanted.get(dependency) ?? new Set()).add(range));
    }
  }
  return wanted;
}

async function unresolvable(runner: CommandRunner, dependency: string, range: string): Promise<string | undefined> {
  return (await resolvable(runner, dependency, range)) ? undefined : `${dependency}@${range}, which cannot be resolved`;
}

/** Why the version the caller holds will not do for the copy, or nothing when it will. */
function unusable(caller: string, dependency: string, range: string, declared: string): string | undefined {
  if (declared === range) return undefined;
  const held = installedVersion(caller, dependency);
  if (held !== undefined && satisfies(held, range)) return undefined;
  return `${dependency}@${range}, and ${path.basename(caller)} holds ${held ?? declared}`;
}

function installedVersion(caller: string, dependency: string): string | undefined {
  const file = path.join(caller, "node_modules", ...dependency.split("/"), "package.json");
  if (!fs.existsSync(file)) return undefined;
  return (JSON.parse(fs.readFileSync(file, "utf-8")) as { version?: string }).version;
}

/** A plain `x.y.z`; a prerelease or build suffix is not compared, so it is not read. */
function versionOf(value: string): number[] | undefined {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  return parts ? parts.slice(1, 4).map(Number) : undefined;
}

/** Negative, zero or positive, as `a` sorts before, with or after `b`. */
function compared(a: readonly number[], b: readonly number[]): number {
  return a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
}

/**
 * Whether a version is in a range, for the ranges a workflow's manifest
 * writes: exact, `^`, `~` and `*`. Anything else is not guessed at.
 */
function satisfies(version: string, range: string): boolean {
  if (range === "*" || range === "latest") return true;
  const operator = /^[\^~]/.exec(range)?.[0] ?? "";
  const held = versionOf(version);
  const floor = versionOf(range.slice(operator.length));
  if (!held || !floor) return false;
  if (operator === "") return compared(held, floor) === 0;
  // A tilde keeps the minor fixed; a caret keeps the leftmost non-zero part.
  const fixed = operator === "~" ? 1 : floor.findIndex((part, index) => part > 0 || index === 2);
  return compared(held, floor) >= 0 && held.slice(0, fixed + 1).every((part, index) => part === floor[index]);
}

/** Whether the registry knows a version of a dependency in the range a callee asks for. */
async function resolvable(runner: CommandRunner, dependency: string, range: string): Promise<boolean> {
  const asked = await runNpm(runner, ["view", `${dependency}@${range}`, "version", "--json"]);
  return asked.ok && asked.stdout.trim() !== "" && asked.stdout.trim() !== "[]";
}

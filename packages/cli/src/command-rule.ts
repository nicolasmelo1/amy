import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * The command line holds no rule: the host list is the only place a
 * commander command is written, a port is reached only by the host's own
 * modules, an operation id is never spelled as a literal under packages/cli,
 * and no path under the services points at PAUSED (S2, S4, S6, S7).
 *
 * The check reads the tree it is given, so a test can hand it a small one.
 */

/**
 * The command paths the host keeps: the loop's two halves, remove, the
 * workflow group, and export only under that group. A standalone `export`
 * command is not the host's: the authorized spelling is `workflow export`.
 */
const HOST_COMMANDS = new Set(["daemon", "after-daemon", "remove", "workflow", "workflow export"]);

/** The state ports a service must reach by name only inside its repositories. */
const PORT_NAMES = new Set([
  "StopSwitch",
  "Store",
  "Queue",
  "BriefStore",
  "Budget",
  "EventLog",
  "Conversation",
  "Harness",
  "Notifier",
  "Ticketing",
  "Workspace",
  "Worktree",
  "CodeHost",
  "Gate",
  "GraphQLClient",
  "Agent",
  "Commands",
  "BaseSource",
]);

/** The host's own modules that may reach a port directly. */
const HOST_MODULES = new Set([
  "index.ts",
  "project.ts",
  "doctor.ts",
  "workflow-add.ts",
  "workflow.ts",
  "install.ts",
  "setup.ts",
  "assemble.ts",
  "chat-action.ts",
  "plugin-commands.ts",
  "remove.ts",
  "fork.ts",
  "add.ts",
  "update.ts",
  "supervisor/index.ts",
  "operations/commands.ts",
  "operations/answer.ts",
  "operations/argv.ts",
  "operations/schema.ts",
]);

/** Every TypeScript source under one directory, as a path relative to the tree root. */
function sourcesUnder(root: string, directory: string): string[] {
  const found: string[] = [];
  const walk = (at: string): void => {
    if (!fs.existsSync(at)) return;
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) found.push(path.relative(root, full).split(path.sep).join("/"));
    }
  };
  walk(path.join(root, directory));
  return found.sort();
}

function parse(root: string, relative: string): ts.SourceFile {
  const full = path.join(root, relative);
  return ts.createSourceFile(full, fs.readFileSync(full, "utf8"), ts.ScriptTarget.Latest, true, relative.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** A node as typed text, when it is a plain string literal or const the file resolves statically. */
function staticText(node: ts.Node | undefined, known: ReadonlyMap<string, string>): string | undefined {
  if (node === undefined) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  // SF_FALSIFIER=ignore_indirect_command_names: a command name held in a const is no longer read.
  if (ts.isIdentifier(node)) return process.env.SF_FALSIFIER === "ignore_indirect_command_names" ? undefined : known.get(node.text);
  return undefined;
}

/** The command path a `.command(...)` call registers, or undefined when its name is not statically known. */
function commandPathOf(
  node: ts.Node,
  known: ReadonlyMap<string, string>,
  paths: ReadonlyMap<string, readonly string[]>,
): string[] | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  if (node.expression.name.text !== "command") return undefined;
  const name = staticText(node.arguments[0], known);
  if (name === undefined) return undefined;
  const parent = chainedPath(node.expression.expression, known, paths) ?? [];
  return [...parent, ...name.split(/\s+/).filter(Boolean)];
}

/** The command path a receiver stands for, unwrapping `.description(...)` and other chained calls. */
function chainedPath(
  node: ts.Node,
  known: ReadonlyMap<string, string>,
  paths: ReadonlyMap<string, readonly string[]>,
): readonly string[] | undefined {
  if (ts.isIdentifier(node)) return paths.get(node.text);
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    if (node.expression.name.text === "command") return commandPathOf(node, known, paths);
    return chainedPath(node.expression.expression, known, paths);
  }
  return undefined;
}

/** Collects the string constants and command paths one file spells, so an indirect registration is read too. */
function staticallyKnown(source: ts.SourceFile): { known: Map<string, string>; paths: Map<string, readonly string[]> } {
  const known = new Map<string, string>();
  const paths = new Map<string, readonly string[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const text = staticText(node.initializer, known);
      if (text !== undefined) known.set(node.name.text, text);
      const path = chainedPath(node.initializer, known, paths);
      if (path !== undefined) paths.set(node.name.text, path);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { known, paths };
}

/** Every operationId the services document names. */
function operationIds(root: string): Set<string> {
  const file = path.join(root, "packages/services/openapi.json");
  const ids = new Set<string>();
  if (!fs.existsSync(file)) return ids;
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { paths?: Record<string, Record<string, { operationId?: unknown }>> };
  for (const methods of Object.values(parsed.paths ?? {})) {
    for (const operation of Object.values(methods)) {
      if (typeof operation.operationId === "string") ids.add(operation.operationId);
    }
  }
  return ids;
}

/** A commander command written outside the host list. */
function commandProblem(
  file: string,
  node: ts.Node,
  known: ReadonlyMap<string, string>,
  paths: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  const path = commandPathOf(node, known, paths);
  if (path === undefined) return undefined;
  const command = path.join(" ");
  return HOST_COMMANDS.has(command)
    ? undefined
    : `${file} writes the commander command \`${command}\`, which is outside the host list`;
}

/** A port imported by a file that is not one of the host's own modules. */
function portProblem(file: string, node: ts.Node, hostModule: boolean): string | undefined {
  if (hostModule || !ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== "@amykit/core") return undefined;
  const bindings = node.importClause?.namedBindings;
  if (bindings === undefined || !ts.isNamedImports(bindings)) return undefined;
  for (const element of bindings.elements) {
    const imported = (element.propertyName ?? element.name).text;
    if (PORT_NAMES.has(imported)) return `${file} imports the port \`${imported}\` outside the host commands`;
  }
  return undefined;
}

/** An operation id spelled as a string, where the host should have read it from the contract. */
function idProblem(file: string, node: ts.Node, ids: ReadonlySet<string>): string | undefined {
  if (ids.size === 0) return undefined;
  if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return undefined;
  return ids.has(node.text) ? `${file} spells the operation id \`${node.text}\` as a literal` : undefined;
}

function scanCliFile(root: string, file: string, ids: ReadonlySet<string>, problems: string[]): void {
  const sf = parse(root, file);
  const hostModule = HOST_MODULES.has(file.replace(/^packages\/cli\/src\//, ""));
  const { known, paths } = staticallyKnown(sf);
  const visit = (node: ts.Node): void => {
    const found = commandProblem(file, node, known, paths) ?? portProblem(file, node, hostModule) ?? idProblem(file, node, ids);
    if (found !== undefined) problems.push(found);
    if (ts.isIdentifier(node) && (node.text === "HOST_BY_WORDS" || node.text === "servicesHost" || node.text === "cliHostSpoke")) {
      problems.push(`${file} defines or references \`${node.text}\`: operation execution must live in domain services, not a CLI dispatch or suppression shim`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function scanServicesFile(root: string, file: string, problems: string[]): void {
  const sf = parse(root, file);
  const visit = (node: ts.Node): void => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /\bPAUSED\b/.test(node.text)) {
      problems.push(`${file} names \`PAUSED\`: the services reach the handbrake through the StopSwitch, never its file`);
    }
    if (ts.isIdentifier(node) && node.text === "HostService") {
      problems.push(`${file} references \`HostService\`: domain services must own their behavior instead of forwarding to a generic host`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

/** @public The static check, run from the tests that keep the command line free of rules. */
export function commandRuleProblems(root: string): readonly string[] {
  const problems: string[] = [];
  const ids = operationIds(root);
  for (const file of sourcesUnder(root, "packages/cli/src")) scanCliFile(root, file, ids, problems);
  for (const file of sourcesUnder(root, "packages/services/src")) scanServicesFile(root, file, problems);
  return problems;
}

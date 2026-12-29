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

/** The commands the host keeps: the loop's two halves, remove, and the workflow group with export. */
const HOST_COMMANDS = new Set(["daemon", "after-daemon", "remove", "workflow", "export"]);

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
  "operations/contract.ts",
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

/** What a commander command is called, when the call names one. */
function literalCommand(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  if (node.expression.name.text !== "command") return undefined;
  const first = node.arguments[0];
  return first !== undefined && ts.isStringLiteral(first) ? first.text.split(/\s+/)[0] : undefined;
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
function commandProblem(file: string, node: ts.Node): string | undefined {
  const command = literalCommand(node);
  return command !== undefined && !HOST_COMMANDS.has(command)
    ? `${file} writes the commander command \`${command}\`, which is outside the host list`
    : undefined;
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
  const visit = (node: ts.Node): void => {
    const found = commandProblem(file, node) ?? portProblem(file, node, hostModule) ?? idProblem(file, node, ids);
    if (found !== undefined) problems.push(found);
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

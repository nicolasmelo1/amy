import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The check this plan adds: packages/cli/src/command-rule.ts, over the TS
 * compiler's view of a tree. At the base the module does not exist, so every
 * test fails by assertion on the export it needs, not by a missing import.
 */
const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

type CommandRule = (root: string) => readonly string[];

async function ruleOf(): Promise<CommandRule> {
  const specifier = "../src/command-rule.js";
  const loaded = (await import(specifier).catch(() => ({}))) as { commandRuleProblems?: CommandRule };
  expect(typeof loaded.commandRuleProblems).toBe("function");
  return loaded.commandRuleProblems as CommandRule;
}

/** A tree with the files a check reads, and the services document it names operation ids from. */
function tree(files: Readonly<Record<string, string>>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-command-rule-"));
  made.push(root);
  for (const [at, body] of Object.entries(files)) {
    const full = path.join(root, at);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body, "utf8");
  }
  return root;
}

describe("the command line holds no rule", () => {
  it("names a commander command outside the host list", async () => {
    const check = await ruleOf();
    const root = tree({
      "packages/cli/src/extra.ts": 'export function wire(program: { command(name: string): unknown }): void {\n  program.command("teleport");\n}\n',
    });
    expect(check(root).join("\n")).toContain("teleport");
  });

  it("refuses a standalone export command and accepts export under the workflow group", async () => {
    const check = await ruleOf();
    const bare = tree({
      "packages/cli/src/extra.ts": 'export function wire(program: { command(name: string): unknown }): void {\n  program.command("export");\n}\n',
    });
    expect(check(bare).join("\n")).toContain("export");

    const nested = tree({
      "packages/cli/src/host.ts":
        'export function wire(program: { command(name: string): { description(text: string): { command(name: string): unknown } } }): void {\n' +
        '  const workflowCommand = program.command("workflow").description("what this install can drive");\n' +
        '  workflowCommand.command("export");\n' +
        "}\n",
    });
    expect(check(nested)).toEqual([]);
  });

  it("follows a command name held in a const, not only one written at the call", async () => {
    const check = await ruleOf();
    const root = tree({
      "packages/cli/src/indirect.ts":
        'export function wire(program: { command(name: string): unknown }): void {\n' +
        '  const name = "forbidden";\n' +
        "  program.command(name);\n" +
        "}\n",
    });
    expect(check(root).join("\n")).toContain("forbidden");
  });

  it("names a port import outside the host commands", async () => {
    const check = await ruleOf();
    const root = tree({
      "packages/cli/src/borrower.ts": 'import type { StopSwitch } from "@amykit/core";\nexport const port = (s: StopSwitch) => s;\n',
    });
    expect(check(root).join("\n")).toMatch(/borrower\.ts/);
  });

  it("names an operation id written as a literal", async () => {
    const check = await ruleOf();
    const root = tree({
      "packages/services/openapi.json": JSON.stringify({ paths: { "/v1/status": { get: { operationId: "getStatus" } } } }),
      "packages/cli/src/direct.ts": 'export const id = "getStatus";\n',
    });
    expect(check(root).join("\n")).toContain("getStatus");
  });

  it("names a path to PAUSED under services", async () => {
    const check = await ruleOf();
    const root = tree({
      "packages/services/src/domains/machine/switch.ts": 'export const file = () => "PAUSED";\n',
    });
    expect(check(root).join("\n")).toMatch(/PAUSED/);
  });

  it("holds on this repository", async () => {
    const check = await ruleOf();
    expect(check(path.resolve(import.meta.dirname, "../../.."))).toEqual([]);
  });
});

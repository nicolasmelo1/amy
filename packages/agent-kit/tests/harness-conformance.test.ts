import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AskContext, CommandRunner, Harness } from "@amykit/core";
import { ScriptedRunner, fakeRun } from "@amykit/test-fixtures";
import { AntigravityHarness } from "../../../plugins/antigravity/src/AntigravityHarness.js";
import { ClaudeHarness } from "../../../plugins/claude/src/ClaudeHarness.js";
import { CodexAppServer, CodexHarness, StdioCodexAppServer } from "../../../plugins/codex/src/CodexHarness.js";
import { HermesHarness } from "../../../plugins/hermes-agent/src/HermesHarness.js";
import { Granted, HarnessUnderTest, harnessConformance } from "../src/index.js";

/** A context that also names the tools a run may use, until the port carries them. */
type ToolsContext = AskContext & { readonly tools?: readonly string[] };

/** A harness and how its own CLI reads what reached it, the tools included. */
type ToolsProbe = HarnessUnderTest & {
  readonly heldTo?: () => readonly string[] | undefined;
  readonly started?: () => boolean;
};

/**
 * A harness that hands each run what `hand` says, and remembers it the way a
 * CLI's arguments would.
 *
 * `held` is what it would say about a run handed tools: the tools its own CLI
 * was held to, or nothing when it does not say. Unless told otherwise it held
 * the run to what it was handed, which is what a conforming harness does.
 * `started` is the observable half: whether the run got as far as starting
 * anything. A fake that answers has started one.
 */
function handing(
  hand: (context: ToolsContext) => Granted,
  lendsSkill = true,
  seams: { held?: (context: ToolsContext) => readonly string[] | undefined; started?: () => boolean } = {},
) {
  let last: Granted = "nothing";
  let lastContext: ToolsContext = {};
  const harness: Harness = {
    name: "handing",
    ...(lendsSkill ? { lendsSkill: true } : {}),
    ask: async (_prompt: string, _cwd: string, context: ToolsContext = {}) => {
      lastContext = context;
      last = hand(context);
      return { text: "done", run: fakeRun() };
    },
  };
  const probe: ToolsProbe = {
    harness,
    granted: () => last,
    heldTo: () => (seams.held ? seams.held(lastContext) : lastContext.tools),
    started: seams.started ?? (() => true),
  };
  return () => probe;
}

describe("a harness's writing and read-only runs", () => {
  it("conforms when the writing run may write and the read-only one may only read", async () => {
    expect(await harnessConformance(handing((context) => (context.readOnly ? "read-only" : "write")))).toEqual([]);
  });

  it("fails a harness whose writing run is handed nothing, the way claude 0.7.1 passed no mode", async () => {
    expect(await harnessConformance(handing((context) => (context.readOnly ? "read-only" : "nothing")))).toEqual([
      "a writing run is handed no way to write",
    ]);
  });

  it("fails a harness whose read-only run is handed a way to write", async () => {
    expect(await harnessConformance(handing(() => "write"))).toEqual(["a read-only run is handed a way to write"]);
  });

  it("names the run that threw rather than calling it conforming", async () => {
    const harness: Harness = { name: "missing", ask: async () => { throw new Error("no CLI"); } };
    expect(await harnessConformance(() => ({ harness, granted: () => "write" }))).toEqual([
      "a writing run threw: no CLI",
      "a read-only run threw: no CLI",
      "a run handed tools threw: no CLI",
    ]);
  });
});

describe("a skill turn on a harness that cannot take one (A8)", () => {
  it("fails a harness that answers it instead of refusing", async () => {
    const findings = await harnessConformance(
      handing((context) => (context.readOnly ? "read-only" : "write"), false),
    );

    expect(findings).toContain("a skill turn was answered by a harness that does not lend the skill");
  });

  it("accepts a harness that refuses the skill turn it cannot take", async () => {
    let readOnly = false;
    const harness: Harness = {
      name: "bare",
      ask: async (_prompt, _cwd, context = {}) => {
        readOnly = Boolean(context.readOnly);
        // It refuses what it cannot do, in its own words: a skill it cannot be
        // handed, and a tool list it cannot be held to.
        return { text: "", run: fakeRun({ outcome: "failed", output: "bare cannot hold a run to a tool list" }) };
      },
    };

    const probe: ToolsProbe = {
      harness,
      granted: () => (readOnly ? "read-only" : "write"),
      started: () => false,
    };
    expect(await harnessConformance(() => probe)).toEqual([]);
  });
});

/** A stand-in codex app-server that says whether the lent skill reached its home. */
const CODEX_STAND_IN = `
const fs = require("node:fs");
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
process.stdin.on("data", chunk => {
  for (const line of String(chunk).trim().split("\\n")) {
    if (!line) continue;
    const request = JSON.parse(line);
    if (request.method === "initialize") reply(request.id, {});
    else if (request.method === "thread/start") {
      const lent = fs.existsSync(process.env.CODEX_HOME + "/skills/amy-groom/SKILL.md");
      fs.writeFileSync(process.env.AMY_LENT_FILE, lent ? "lent" : "bare");
      reply(request.id, { thread: { id: "thread-1" } });
    } else if (request.method === "turn/start") {
      reply(request.id, {});
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "turn/completed", params: { turn: { status: "completed", items: [{ type: "agentMessage", text: "done" }] } } }) + "\\n");
    }
  }
});
`;

describe("a run handed tools (A6)", () => {
  it("asks every harness for a run held to the tools it was handed — conformance_tools", async () => {
    // A harness that holds the run to the list and the readers conforms.
    const held = handing(
      (context) => (context.readOnly ? "read-only" : "write"),
      true,
      { held: (context) => (context.tools?.length ? ["Read", "Grep", "Glob", ...context.tools] : undefined) },
    );
    expect(await harnessConformance(held)).toEqual([]);

    // One that completes the run without saying it was held to them has kept
    // no promise: from outside it looks as done as a run that was.
    expect(
      await harnessConformance(
        handing((context) => (context.readOnly ? "read-only" : "write"), true, { held: () => undefined }),
      ),
    ).toContain("a run handed tools completed without saying it was held to them");

    // Nor has one that holds it to some of them and silently drops the rest.
    const partial = await harnessConformance(
      handing((context) => (context.readOnly ? "read-only" : "write"), true, { held: () => ["Read"] }),
    );
    expect(partial.join("\n")).toMatch(/a run handed tools was not held to .*Bash\(git log:\*\)/);

    // Holding the run to a tool nobody asked for fails from the other side:
    // the list is a ceiling as well as a floor, and a tool that writes is not
    // made safe by the ones beside it.
    const wider = await harnessConformance(
      handing((context) => (context.readOnly ? "read-only" : "write"), true, {
        held: () => ["Read", "Grep", "Glob", "Bash(git log:*)", "Write", "Edit"],
      }),
    );
    expect(wider.join("\n")).toMatch(/a run handed tools was held to Write, Edit, which it was not given/);

    // A harness that cannot hold it refuses before starting, in its own words.
    const refusal = (started: boolean): ToolsProbe => {
      let readOnly = false;
      const harness: Harness = {
        name: "refusing",
        lendsSkill: true,
        ask: async (_prompt: string, _cwd: string, context: ToolsContext = {}) => {
          readOnly = Boolean(context.readOnly);
          return { text: "", run: fakeRun({ outcome: "failed", output: "refusing cannot hold a run to a tool list" }) };
        },
      };
      return { harness, granted: () => (readOnly ? "read-only" : "write"), started: () => started };
    };
    expect(await harnessConformance(() => refusal(false))).toEqual([]);

    // The same words after a process started are a failure dressed as a
    // refusal: the account is what the run did, not what it says.
    const afterStart = await harnessConformance(() => refusal(true));
    expect(afterStart).toContain("a run handed tools refused after starting a process, so it is not a refusal");
  });
});

describe("an empty tool list (A7)", () => {
  it("reads an empty or blank tool list as none, leaving every run unchanged — blank_tools_unchanged", async () => {
    const cwd = os.tmpdir();

    for (const tools of [[], ["", "   "]] as const) {
      const context: ToolsContext = { tools };

      // claude: the same command line as a run handed nothing.
      const claudeRunner = new ScriptedRunner([
        { match: (command: string) => command === "claude", result: { stdout: "", exitCode: 0 } },
      ]);
      const claude = new ClaudeHarness(claudeRunner);
      await claude.ask("change it", cwd);
      await claude.ask("change it", cwd, context);
      const claudeCalls = claudeRunner.callsTo("claude");
      expect(claudeCalls[1]!.args).toEqual(claudeCalls[0]!.args);

      // codex: the app-server still starts, and the turn it is given is the same.
      const turns: unknown[] = [];
      const app: CodexAppServer = {
        run: async (input) => {
          turns.push(input);
          return { turn: { status: "completed", items: [] } };
        },
      };
      const codex = new CodexHarness(new ScriptedRunner(), {}, app);
      await codex.ask("change it", cwd);
      await codex.ask("change it", cwd, context);
      expect(turns).toHaveLength(2);
      expect(turns[1]).toEqual(turns[0]);

      // hermes: -z runs, with the same arguments as a run handed nothing. The
      // report path is fresh per run, so it is the one argument normalized away.
      const hermesRunner = new ScriptedRunner([
        { match: (command: string) => command === "hermes", result: { stdout: "done", exitCode: 0 } },
      ]);
      const hermes = new HermesHarness(hermesRunner);
      await hermes.ask("change it", cwd);
      await hermes.ask("change it", cwd, context);
      const withoutReport = (args: readonly string[]) =>
        args.map((arg) => (arg.includes("amy-hermes-") ? "<report>" : arg));
      const hermesCalls = hermesRunner.callsTo("hermes");
      expect(withoutReport(hermesCalls[1]!.args)).toEqual(withoutReport(hermesCalls[0]!.args));

      // antigravity: agy runs, with the same arguments as a run handed nothing.
      const agyArgs: (readonly string[])[] = [];
      const agyRunner: CommandRunner = {
        run: async (_command: string, args: readonly string[]) => {
          agyArgs.push(args);
          return { ok: true, exitCode: 0, stdout: "", stderr: "" };
        },
      };
      const antigravity = new AntigravityHarness(agyRunner);
      await antigravity.ask("change it", cwd);
      await antigravity.ask("change it", cwd, context);
      expect(agyArgs[1]).toEqual(agyArgs[0]);
    }
  });
});
describe("a skill reaches every harness (A9)", () => {
  it("hands /amy-groom to claude, codex and hermes through each one's own CLI", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skill-every-"));
    const skill = path.join(root, "amy-groom");
    fs.mkdirSync(skill);
    fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: amy-groom\ndescription: groom a ticket\n---\n# amy-groom\n");
    const context = { skill: { name: "amy-groom", path: skill } };
    const before = process.env.HERMES_HOME;
    process.env.HERMES_HOME = root;
    try {
      // claude: a fresh --add-dir whose skills link to the skill.
      let claudeLent = false;
      const claude = new ClaudeHarness(
        new ScriptedRunner([
          {
            match: (_command, args) => {
              const at = args.indexOf("--add-dir");
              claudeLent = at >= 0 && fs.existsSync(path.join(args[at + 1]!, ".claude", "skills", "amy-groom", "SKILL.md"));
              return true;
            },
            result: { exitCode: 0, stdout: "" },
          },
        ]),
        {},
        root,
      );
      await claude.ask("/amy-groom\n\ngo", root, context);
      expect(claude.lendsSkill).toBe(true);
      expect(claudeLent).toBe(true);

      // hermes: -s, resolved through the profile's external_dirs.
      let hermesArgs: string[] = [];
      const hermes = new HermesHarness(
        new ScriptedRunner([
          {
            match: (_command, args) => {
              if (!args.includes("get")) return false;
              hermesArgs = [...args];
              return true;
            },
            result: { exitCode: 0, stdout: `  - ${root}\n` },
          },
          {
            match: (_command, args) => {
              hermesArgs = [...args];
              return true;
            },
            result: { exitCode: 0, stdout: "done" },
          },
        ]),
        { profile: "amy" },
        root,
      );
      await hermes.ask("/amy-groom\n\ngo", root, context);
      expect(hermes.lendsSkill).toBe(true);
      expect(hermesArgs[hermesArgs.indexOf("-s") + 1]).toBe("amy-groom");

      // codex: a link in the fresh home the run gets.
      const script = path.join(root, "codex-stand-in.cjs");
      fs.writeFileSync(script, CODEX_STAND_IN);
      const lent = path.join(root, "codex-lent");
      const codex = new CodexHarness(
        new ScriptedRunner(),
        {},
        new StdioCodexAppServer({
          timeoutMs: 2_000,
          command: process.execPath,
          args: [script],
          env: { AMY_LENT_FILE: lent },
          shutdownGraceMs: 20,
        }),
      );
      await codex.ask("/amy-groom\n\ngo", root, context);
      expect(codex.lendsSkill).toBe(true);
      expect(fs.readFileSync(lent, "utf8")).toBe("lent");
    } finally {
      if (before === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = before;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

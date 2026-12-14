import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AskContext, NodeCommandRunner } from "@amykit/core";
import { HarnessUnderTest, harnessConformance } from "@amykit/agent-kit";
import { ScriptedRunner } from "@amykit/test-fixtures";
import {
  CodexAppServer,
  CodexHarness,
  CodexTurn,
  StdioCodexAppServer,
  classify,
  isLimited,
  resetAt,
  tokensOfTurn,
} from "../src/CodexHarness.js";
import { skillRoot } from "../src/CodexHarness.js";

/** A probe that also says whether its last run started anything, until the suite carries the seam. */
type CodexProbe = HarnessUnderTest & { readonly started?: () => boolean };

const completed: CodexTurn = {
  status: "completed",
  items: [{ type: "agentMessage", text: "done" }],
  usage: {
    input_tokens: 17_571,
    cached_input_tokens: 11_008,
    cache_write_input_tokens: 0,
    output_tokens: 5,
  },
};
const fixture = path.join(
  import.meta.dirname,
  "fixtures",
  "codex-0.166.0-app-server.json",
);

function harnessFor(result: Awaited<ReturnType<CodexAppServer["run"]>>) {
  const app: CodexAppServer = { run: async () => result };
  return new CodexHarness(new ScriptedRunner(), { model: "gpt-5" }, app);
}

function fakeServer(
  mode: string,
  env: NodeJS.ProcessEnv = {},
  runner = new NodeCommandRunner(),
): StdioCodexAppServer {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-codex-server-"));
  const script = path.join(root, "server.cjs");
  fs.writeFileSync(
    script,
    `
const fs = require("node:fs");
let requests = [];
const reply = (id, result) => process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,result})+"\\n");
const hasOnly = (value, keys) => Object.keys(value).sort().join(",") === keys.sort().join(",");
const send = value => { const line = Buffer.from(JSON.stringify(value)+"\\n"); const marker = Buffer.from("é"); const at = line.indexOf(marker); if (${JSON.stringify(mode)} === "split-utf8" && at >= 0) { process.stdout.write(line.subarray(0, at + 1)); setTimeout(() => process.stdout.write(line.subarray(at + 1)), 2); } else process.stdout.write(line); };
const complete = (limited = false) => { send({jsonrpc:"2.0",method:"thread/tokenUsage/updated",params:{threadId:"thread-1",turnId:"turn-1",tokenUsage:{total:{input_tokens:17571,cached_input_tokens:11008,output_tokens:5},last:{input_tokens:2,cached_input_tokens:1,output_tokens:1}}}}); if (${JSON.stringify(mode)} === "streamed-limit") send({jsonrpc:"2.0",method:"item/completed",params:{item:{type:"agentMessage",text:"half-done é"}}}); send({jsonrpc:"2.0",method:"turn/completed",params:{turn:{status:limited?"failed":"completed",items:${JSON.stringify(mode)} === "streamed-limit"?[]:[{type:"agentMessage",text:${JSON.stringify(mode)} === "split-utf8"?"café":(fs.existsSync(process.env.CODEX_HOME + "/config.toml") ? "contaminated" : (fs.existsSync(process.env.CODEX_HOME + "/auth.json") ? "authenticated" : "unauthenticated"))}],error: limited ? {message:"limited",codexErrorInfo:"usageLimitExceeded"} : null}}}); };
if (process.env.AMY_SANDBOX_FILE) process.stdin.on("data", chunk => { for (const line of String(chunk).trim().split("\\n")) { if (line && JSON.parse(line).method === "thread/start") fs.writeFileSync(process.env.AMY_SANDBOX_FILE, JSON.parse(line).params.sandbox); } });
if (${JSON.stringify(mode)} === "ignore-term") process.on("SIGTERM", () => {});
if (${JSON.stringify(mode)} === "split-stderr") { const bytes=Buffer.from("café"); process.stderr.write(bytes.subarray(0,4)); setTimeout(() => process.stderr.write(bytes.subarray(4)), 2); }
process.stdin.on("data", chunk => { for (const line of String(chunk).trim().split("\\n")) { if (!line) continue; const r=JSON.parse(line); requests.push(r); if (["initialize-timeout","ignore-term","cancellable","split-stderr"].includes(${JSON.stringify(mode)})) continue; if (${JSON.stringify(mode)} === "premature-exit") process.exit(9); if (r.method === "initialize") reply(r.id, {}); else if (r.method === "thread/start") { if (process.env.AMY_SKILL_FILE) fs.writeFileSync(process.env.AMY_SKILL_FILE, fs.existsSync(process.env.CODEX_HOME + "/skills/amy-groom/SKILL.md") ? "lent" : "bare"); if (process.env.AMY_HOME_FILE) fs.writeFileSync(process.env.AMY_HOME_FILE, process.env.CODEX_HOME); const f=r.params.config?.features; const valid = r.params.approvalPolicy === "never" && r.params.sandbox === "read-only" && r.params.ephemeral === true && hasOnly(r.params, ["cwd","model","sandbox","ephemeral","config","approvalPolicy"]) && f?.hooks === false && f?.plugins === false && f?.apps === false && f?.memories === false && hasOnly(f, ["hooks","plugins","apps","memories"]); if (${JSON.stringify(mode)} === "protocol-config" && !valid) reply(r.id, {thread:{}}); else reply(r.id, {thread:{id:"thread-1"}}); } else if (r.method === "turn/start") { if (${JSON.stringify(mode)} === "protocol-config" && (!hasOnly(r.params, ["threadId","input"]) || !Array.isArray(r.params.input) || r.params.input.length !== 1 || r.params.input[0]?.type !== "text" || r.params.input[0]?.text !== "read it" || requests.map(request => request.method).join(",") !== "initialize,thread/start,turn/start")) process.exit(9); reply(r.id, {}); complete(${JSON.stringify(mode)} === "rate-exit" || ${JSON.stringify(mode)} === "streamed-limit" || ${JSON.stringify(mode)} === "rate-cancellable"); } else if (r.method === "account/rateLimits/read") { if (${JSON.stringify(mode)} === "rate-exit") process.exit(8); else if (${JSON.stringify(mode)} !== "rate-cancellable") reply(r.id, {rateLimits:{primary:{resetsAt:1800000000}}}); } } });
`,
  );
  return new StdioCodexAppServer({
    timeoutMs: ["normal", "split-utf8", "split-stderr", "streamed-limit", "protocol-config", "rate-exit"].includes(mode) ? 500 : (["cancellable", "rate-cancellable"].includes(mode) ? 5_000 : 40),
    command: process.execPath,
    args: [script],
    env,
    runner,
    shutdownGraceMs: 30,
  });
}

describe("the app-server harness", () => {
  it("hands a writing run a workspace it may write and a read-only run none, read off what reached the app-server", async () => {
    const findings = await harnessConformance(() => {
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "amy-codex-sandbox-")), "sandbox");
      const server = fakeServer("normal", { AMY_SANDBOX_FILE: file });
      const sandbox = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : "");
      const probe: CodexProbe = {
        harness: new CodexHarness(new ScriptedRunner(), { model: "gpt-5" }, server),
        granted: () => (sandbox() === "workspace-write" ? "write" : sandbox() === "read-only" ? "read-only" : "nothing"),
        // The app-server writes the sandbox when it reaches thread/start: a
        // file is the observable half of a run that started.
        started: () => sandbox() !== "",
      };
      return probe;
    });
    expect(findings).toEqual([]);
  });

  it("preserves app-server usage, computed pricing and completed outcome", async () => {
    const reply = await harnessFor({ turn: completed }).ask("fix it", "/work");
    expect(reply).toMatchObject({
      text: "done",
      run: {
        outcome: "completed",
        harness: "codex",
        model: "gpt-5",
        tokens: { input: 6563, output: 5, cacheRead: 11008, cacheWrite: 0 },
        costSource: "computed",
      },
    });
    expect(reply.run.costUsd).toBeCloseTo(0.00962975, 10);
  });

  it("preserves a failed app-server reply rather than manufacturing a completion", async () => {
    const reply = await harnessFor({
      turn: {
        status: "failed",
        items: [],
        error: { message: "bad request", codexErrorInfo: "badRequest" },
        usage: { inputTokens: 2, outputTokens: 3 },
      },
    }).ask("fix it", "/work");
    expect(reply.run).toMatchObject({
      outcome: "failed",
      tokens: { input: 2, output: 3 },
      costSource: "computed",
    });
  });

  it.each(["usageLimitExceeded", "rateLimitExceeded"])(
    "recognizes the structured %s signal",
    async (code) => {
      const reply = await harnessFor({
        turn: {
          status: "failed",
          items: [],
          error: { message: "limited", codexErrorInfo: code },
        },
        limits: { rateLimits: { primary: { resetsAt: 1_800_000_000 } } },
      }).ask("fix it", "/work");
      expect(reply.run.outcome).toBe("rate-limited");
      expect(reply.run.retryAfterMs).toEqual(expect.any(Number));
    },
  );

  it("does not infer a limit from prose", () => {
    expect(isLimited("you have been rate limited")).toBe(false);
    expect(
      classify({
        status: "failed",
        items: [],
        error: { message: "rate limited in prose" },
      }),
    ).toBe("failed");
    expect(
      resetAt({
        rateLimits: { primary: { resetsAt: 10 }, secondary: { resetsAt: 5 } },
      }),
    ).toBe(5_000);
  });

  it("uses actual app-server lifecycle and an isolated fresh CODEX_HOME", async () => {
    const userHome = fs.mkdtempSync(path.join(os.tmpdir(), "amy-user-codex-"));
    fs.writeFileSync(
      path.join(userHome, "config.toml"),
      "[hooks]\nenabled=true\n",
    );
    fs.writeFileSync(path.join(userHome, "auth.json"), "credential");
    const reply = await new CodexHarness(
      new ScriptedRunner(),
      { model: "gpt-5" },
      fakeServer("normal", { CODEX_HOME: userHome }),
    ).ask("read it", process.cwd(), { readOnly: true });
    expect(reply.text).toBe("authenticated");
    expect(reply.run.tokens).toEqual({
      input: 6563,
      output: 5,
      cacheRead: 11008,
      cacheWrite: 0,
    });
    expect(reply.run.costUsd).toBeCloseTo(0.00962975, 10);
  });

  it("sends complete 0.166 requests with the expected methods and parameters", async () => {
    const result = await fakeServer("protocol-config").run({
      prompt: "read it",
      cwd: process.cwd(),
      readOnly: true,
    });
    expect(result.turn.status).toBe("completed");
  });

  it("keeps its thirty-minute default when an optional timeout is undefined", () => {
    const app = new StdioCodexAppServer({ timeoutMs: undefined });
    expect((app as unknown as { options: { timeoutMs: number } }).options.timeoutMs).toBe(
      30 * 60 * 1000,
    );
  });

  it("preserves split multibyte stdout and stderr", async () => {
    const result = await fakeServer("split-utf8").run({
      prompt: "read it",
      cwd: process.cwd(),
      readOnly: true,
    });
    expect(result.turn.items[0]?.text).toBe("café");

    const stderr = await fakeServer("split-stderr").run({
      prompt: "read it",
      cwd: process.cwd(),
      readOnly: true,
    });
    expect(stderr.turn.error?.message).toContain("café");
  });

  it("keeps a streamed partial reply when a limited turn has no items", async () => {
    const reply = await new CodexHarness(
      new ScriptedRunner(),
      { model: "gpt-5" },
      fakeServer("streamed-limit"),
    ).ask("read it", process.cwd());
    expect(reply).toMatchObject({
      text: "half-done é",
      run: {
        outcome: "rate-limited",
        tokens: { input: 6563, output: 5, cacheRead: 11008 },
      },
    });
  });

  it("settles when a child ignores SIGTERM", async () => {
    const result = await fakeServer("ignore-term").run({
      prompt: "read it",
      cwd: process.cwd(),
      readOnly: true,
    });
    expect(result.turn.status).toBe("failed");
  });

  it("keeps the app-server child on the runner cancellation lifecycle", async () => {
    const runner = new NodeCommandRunner();
    const running = fakeServer("cancellable", {}, runner).run({
      prompt: "read it",
      cwd: process.cwd(),
      readOnly: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runner.killAll()).toBe(1);
    await expect(running).resolves.toMatchObject({ turn: { status: "abandoned" } });
  });

  it("keeps a handbrake terminal while the limited-turn reset lookup is pending", async () => {
    const runner = new NodeCommandRunner();
    const running = fakeServer("rate-cancellable", {}, runner).run({
      prompt: "read it",
      cwd: process.cwd(),
      readOnly: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runner.killAll()).toBe(1);
    await expect(running).resolves.toMatchObject({ turn: { status: "abandoned" } });
  });

  it.each([
    [
      "missing executable",
      new StdioCodexAppServer({
        timeoutMs: 40,
        command: path.join(os.tmpdir(), "does-not-exist-codex"),
      }),
    ],
    ["premature child exit", fakeServer("premature-exit")],
    ["initialization timeout", fakeServer("initialize-timeout")],
    ["rate-limit lookup exit", fakeServer("rate-exit")],
  ])("settles instead of hanging on %s", async (_name, server) => {
    const result = await Promise.race([
      server.run({ prompt: "go", cwd: process.cwd(), readOnly: false }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("test timed out")), 500),
      ),
    ]);
    if (_name === "rate-limit lookup exit") {
      expect(result.turn.error?.codexErrorInfo).toBe("usageLimitExceeded");
    } else {
      expect(result.turn.status).toBe("failed");
      expect(result.turn.error?.message).toMatch(/codex app-server|spawn/);
    }
  });
});

describe("the captured protocol schema", () => {
  it("parses the captured 0.166.0 schema and retains every field the client sends", () => {
    // The capture has a literal trailing `\\n` from the app-server transport.
    const schema = JSON.parse(
      fs.readFileSync(fixture, "utf8").replace(/\\n\s*$/, ""),
    ) as {
      generatedBy: string;
      definitions: Record<
        string,
        { properties?: Record<string, unknown>; required?: string[] }
      >;
    };
    expect(schema.generatedBy).toBe("codex-cli 0.166.0");
    expect(Object.keys(schema.definitions.ThreadStartParams!.properties ?? {})).toEqual(
      expect.arrayContaining(["cwd", "model", "sandbox", "ephemeral", "config", "approvalPolicy"]),
    );
    expect(schema.definitions.Turn!.properties).not.toHaveProperty("usage");
    expect(Object.keys(schema.definitions.TurnStartParams!.properties ?? {})).toEqual(expect.arrayContaining(["input", "threadId"]));
    expect(schema.definitions.TurnStartParams!.required).toEqual(expect.arrayContaining(["input", "threadId"]));
    expect(schema.definitions.GetAccountRateLimitsResponse!.required).toContain(
      "rateLimits",
    );
  });
});

describe("usage mapping", () => {
  it("subtracts cached input exactly once and says absent usage is absent", () => {
    expect(tokensOfTurn(completed)).toEqual({
      input: 6563,
      output: 5,
      cacheRead: 11008,
      cacheWrite: 0,
    });
    expect(tokensOfTurn({ status: "completed", items: [] })).toBeUndefined();
  });
});

describe("where the harness's own skills are (A6)", () => {
  it("follows the roots codex 0.166 reads, preferring ~/.agents/skills when it exists", () => {
    // Measured on the installed codex-cli 0.166.0: its skill loader scans the
    // deprecated $CODEX_HOME/skills and the documented $HOME/.agents/skills as
    // user roots, so the newer one is where a moved install keeps them.
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-codex-skills-root-"));
    try {
      expect(skillRoot(home, "/elsewhere/codex")).toBe(path.join("/elsewhere/codex", "skills"));
      fs.mkdirSync(path.join(home, ".agents", "skills"), { recursive: true });
      expect(skillRoot(home, "/elsewhere/codex")).toBe(path.join(home, ".agents", "skills"));
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("lending a skill (A1, A2)", () => {
  it("links the skill under the fresh home and the link goes with the home", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-codex-lend-"));
    const skill = path.join(root, "amy-groom");
    fs.mkdirSync(skill);
    fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: amy-groom\ndescription: groom a ticket\n---\n# amy-groom\n");
    const userHome = path.join(root, "user-codex");
    fs.mkdirSync(userHome);
    fs.writeFileSync(path.join(userHome, "config.toml"), "[hooks]\nenabled=true\n");
    fs.writeFileSync(path.join(userHome, "auth.json"), "credential");
    const seen = path.join(root, "seen");
    const homeFile = path.join(root, "home");
    try {
      const harness = new CodexHarness(
        new ScriptedRunner(),
        { model: "gpt-5" },
        fakeServer("normal", { CODEX_HOME: userHome, AMY_SKILL_FILE: seen, AMY_HOME_FILE: homeFile }),
      );
      const reply = await harness.ask("go", process.cwd(), { skill: { name: "amy-groom", path: skill } });

      expect(harness.lendsSkill).toBe(true);
      expect(reply.run.outcome).toBe("completed");
      // The app-server's own home held the skill, and only the credential of
      // the operator's: no config.toml reached it.
      expect(fs.readFileSync(seen, "utf8")).toBe("lent");
      expect(reply.text).toBe("authenticated");
      // The home, and the link in it, are gone after the turn.
      expect(fs.existsSync(fs.readFileSync(homeFile, "utf8"))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a directory holding no SKILL.md before the turn starts", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-codex-no-skill-"));
    const seen = path.join(root, "seen");
    try {
      const harness = new CodexHarness(
        new ScriptedRunner(),
        { model: "gpt-5" },
        fakeServer("normal", { AMY_SKILL_FILE: seen }),
      );
      const reply = await harness.ask("go", process.cwd(), { skill: { name: "amy-groom", path: path.join(root, "empty") } });

      // No thread was started, so the app-server never ran: the turn is
      // refused rather than sent without the skill it is addressed to.
      expect(fs.existsSync(seen)).toBe(false);
      expect(reply.run.outcome).toBe("failed");
      expect(reply.run.output).toContain("amy-groom");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a run handed tools", () => {
  /** A context that also names the tools a run may use, until the port carries them. */
  type ToolsContext = AskContext & { readonly tools?: readonly string[] };

  it("refuses it before the app-server starts, spending nothing — codex_refuses_tools", async () => {
    let started = 0;
    const app: CodexAppServer = {
      run: async () => {
        started += 1;
        return { turn: completed };
      },
    };
    const harness = new CodexHarness(new ScriptedRunner(), { model: "gpt-5" }, app);
    const context: ToolsContext = { tools: ["Bash(git log:*)"] };

    const reply = await harness.ask("run one command and nothing else", process.cwd(), context);

    // Nothing was spent: no thread, no turn, no tokens and no cost.
    expect(started).toBe(0);
    expect(reply.run.outcome).toBe("failed");
    expect(reply.run.durationMs).toBe(0);
    expect(reply.run.costSource).toBe("unknown");
    expect(reply.run.output).toMatch(/cannot hold a run to a tool list/);
  });
});

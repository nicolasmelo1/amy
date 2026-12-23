import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { OPERATOR, TOKEN } from "../../../plugins/telegram/tests/stand-in.js";

/**
 * The chat's `/action`, end to end and with nothing of the host stood in: the
 * built loop reads a Telegram chat, a harness answers with a command, and the
 * built command line runs the mounted workflow's own operation. What stands in
 * is what lies outside amy: the Bot API, the `claude` executable and the
 * repository host. The operation is the errand workflow's `btw`, which
 * is on no fixed list, so the chat can run it only by offering what its profile
 * mounted; its effect is a task file and a line in the chat.
 */
const REPO = path.resolve(import.meta.dirname, "../../..");
const CLI = path.join(REPO, "packages/cli/dist/index.js");
const TSX = path.join(REPO, "node_modules/.bin/tsx");
const BOT_API = path.join(REPO, ".software-factory/evidence/plugin-telegram/bot-api.ts");
const STAND_INS = path.join(REPO, ".software-factory/evidence/ticket-to-qa/bin");

interface World {
  inTheChat: { id: number; text: string }[];
}

const children: ChildProcess[] = [];
const roots: string[] = [];

afterAll(async () => {
  for (const child of children) {
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  // A detached child still flushing its files when the root is removed leaves
  // the remove half done (ENOTEMPTY). Wait for each child to end, then remove.
  await Promise.all(children.map((child) => new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const deadline = Date.now() + 5_000;
    const check = () => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      if (Date.now() > deadline) {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          // already gone
        }
        return resolve();
      }
      setTimeout(check, 25);
    };
    child.once("exit", () => resolve());
    check();
  })));
  for (const root of roots) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        fs.rmSync(root, { recursive: true, force: true });
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 20 || (code !== "ENOTEMPTY" && code !== "EBUSY")) throw error;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
  }
});

/** This process's environment as a program of its own sees it: the test runner marks its children as tests, and a loop that reads that mark stops being one. */
function outside(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith("VITEST")));
}

async function until<T>(what: string, read: () => Promise<T | undefined> | T | undefined, ms: number): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await read();
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Every workspace package, linked where the host looks for installed plugins, as an install would leave them. */
function linkWorkspace(plugins: string): void {
  const scope = path.join(plugins, "node_modules", "@amykit");
  fs.mkdirSync(scope, { recursive: true });
  for (const group of ["plugins", "examples", "packages"]) {
    for (const entry of fs.readdirSync(path.join(REPO, group))) {
      const dir = path.join(REPO, group, entry);
      const manifest = path.join(dir, "package.json");
      if (!fs.existsSync(manifest)) continue;
      const name = (JSON.parse(fs.readFileSync(manifest, "utf-8")) as { name?: string }).name;
      if (name?.startsWith("@amykit/")) fs.symlinkSync(dir, path.join(scope, name.slice("@amykit/".length)), "dir");
    }
  }
  fs.symlinkSync(path.join(REPO, "node_modules/zod"), path.join(plugins, "node_modules/zod"), "dir");
  fs.writeFileSync(path.join(plugins, "package.json"), '{"dependencies":{}}\n');
}

describe.skipIf(process.platform === "win32")("the chat runs what its profile mounted", () => {
  it("runs a mounted workflow's operation from /action through the built command line and leaves its effect (chat_runs_a_mounted_operation)", { timeout: 240_000 }, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-chat-mounted-"));
    roots.push(root);
    const home = path.join(root, "home");
    const amyHome = path.join(home, ".amy");
    const world = path.join(root, "world");
    const bin = path.join(root, "bin");
    for (const dir of [amyHome, world, bin]) fs.mkdirSync(dir, { recursive: true });
    linkWorkspace(path.join(amyHome, "plugins"));
    for (const file of ["claude", "claude.ts"]) fs.copyFileSync(path.join(STAND_INS, file), path.join(bin, file));
    fs.chmodSync(path.join(bin, "claude"), 0o755);

    const portFile = path.join(world, "telegram.port");
    const botApi = spawn(TSX, [BOT_API, portFile], { detached: true, stdio: "ignore", env: outside() });
    children.push(botApi);
    const port = await until("the Bot API stand-in", () => (fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf-8").trim() || undefined : undefined), 90_000);
    const bot = `http://127.0.0.1:${port}`;

    fs.writeFileSync(path.join(amyHome, "config.yaml"), [
      "workflows:",
      "  errand:",
      '    workflow: "@amykit/workflow-errand"',
      "    tasks: true",
      "defaultWorkflow: errand",
      "extraPlugins:",
      '  - "@amykit/plugin-telegram"',
      "agent:",
      "  ladder:",
      "    - claude",
      "plugins:",
      '  "@amykit/plugin-telegram":',
      `    operator: "${OPERATOR}"`,
      `    server: ${bot}`,
      "autoUpdate:",
      "  enabled: false",
      "",
    ].join("\n"));
    fs.writeFileSync(path.join(home, ".env"), `TELEGRAM_BOT_TOKEN=${TOKEN}\n`);
    // What the stand-in harness says to the one message this run sends.
    fs.writeFileSync(path.join(world, "agent.json"), '{"file":"AGENT.md","steps":[]}\n');
    fs.writeFileSync(path.join(world, "chat.json"), JSON.stringify([
      { when: "note it", answer: 'Noting it.\n\n```amy\nbtw "the deps are stale" --repo acme/api\n```' },
    ]));

    const env = { ...outside(), HOME: home, AMY_HOME: amyHome, AMY_E2E_TSX: TSX, AMY_E2E_WORLD: world, PATH: `${bin}${path.delimiter}${process.env.PATH}` } as Record<string, string>;
    delete env.CLAUDE_CONFIG_DIR;
    const loopLog = path.join(root, "loop.log");
    const loop = spawn(process.execPath, [CLI, "daemon", "--every", "1", "--log", loopLog], { cwd: home, env, detached: true, stdio: "ignore" });
    children.push(loop);
    await until("the loop reading the chat", () => (fs.existsSync(loopLog) && /reading the chat/.test(fs.readFileSync(loopLog, "utf-8")) ? true : undefined), 120_000);

    await fetch(`${bot}/operator/say`, { method: "POST", body: JSON.stringify({ text: "/action note it" }) });
    // The harness's answer is said back in the chat in either case, with what
    // the commands it named came to, so waiting for it is not waiting for the effect.
    const said = await until("the chat's answer", async () => {
      const seen = (await (await fetch(`${bot}/operator/world`)).json()) as World;
      return seen.inTheChat.find((one) => one.text.includes("Noting it."))?.text;
    }, 120_000);

    const tasks = path.join(amyHome, "tasks");
    const written = fs.existsSync(tasks) ? fs.readdirSync(tasks).filter((name) => name.endsWith(".md")) : [];
    expect(said).toContain("amy btw the deps are stale --repo acme/api: done");
    expect(written).toHaveLength(1);
    expect(fs.readFileSync(path.join(tasks, written[0]!), "utf-8")).toContain("the deps are stale");
  });
});

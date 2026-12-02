import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AskContext, ChatAction, ChatDesk, ChatMessage, CommandResult, Conversation, Event, Harness, NO_TOKENS, answerTheChat } from "../../src/index.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A harness that answers from a script and remembers every prompt and context it was given. */
function harness(name: string, answers: string[] = [], refuse?: string) {
  const asked: { prompt: string; context?: AskContext }[] = [];
  const cli: Harness = {
    name,
    lendsSkill: true,
    ask: async (prompt, _cwd, context) => {
      asked.push({ prompt, context });
      if (refuse) throw new Error(refuse);
      return { text: answers.shift() ?? `answer ${asked.length}`, run: { outcome: "completed", tokens: NO_TOKENS, durationMs: 1 } as never };
    },
  };
  return { cli, asked };
}

/** A chat holding messages until they are settled, and what amy said in it. */
function chatOf(edit = false) {
  const pending: ChatMessage[] = [];
  const said: { place: string; text: string }[] = [];
  let next = 0;
  const conversation: Conversation = {
    known: async () => undefined,
    open: async () => ({ id: "x" }),
    post: async () => "x",
    replies: async () => [],
    ...(edit ? { edit: true as const } : {}),
    chat: async () => [...pending],
    settle: async (id) => {
      pending.splice(pending.findIndex((one) => one.id === id), 1);
    },
    say: async (place, text) => {
      said.push({ place, text });
      return String(++next);
    },
    revise: async () => undefined,
  };
  const write = (text: string, extra: Partial<ChatMessage> = {}) => pending.push({ id: `m${pending.length}-${Date.now()}-${Math.random()}`, at: new Date().toISOString(), author: "op", text, place: "chat", ...extra });
  return { conversation, said, write, pending };
}

function deskOf(conversation: Conversation, harnesses: Record<string, Harness>, extra: Partial<ChatDesk> = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-desk-"));
  dirs.push(directory);
  const acted: ChatAction[] = [];
  const events: Event[] = [];
  const desk: ChatDesk = {
    conversation,
    harnesses: new Map(Object.entries(harnesses)),
    cwd: directory,
    log: { append: (event) => void events.push(event), read: () => [...events] },
    // Nothing here is a repository unless a test says so.
    runner: { run: async (): Promise<CommandResult> => ({ ok: false, exitCode: 128, stdout: "", stderr: "not a git repository" }) },
    directory,
    commands: [{ words: ["status"], summary: "what is running" }, { words: ["restart"], summary: "restart" }],
    act: async (action) => {
      acted.push(action);
      return { text: `ran ${action.asked.commands.map((one) => one.line).join(", ")}` };
    },
    ...extra,
  };
  return { desk, acted, events };
}

/**
 * A directory that is a real repository, one commit in it, and a runner that
 * runs git there for real: a fake porcelain cannot show a commit.
 */
async function realRepo(prefix: string, seed: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "amy", GIT_AUTHOR_EMAIL: "amy@example.test",
    GIT_COMMITTER_NAME: "amy", GIT_COMMITTER_EMAIL: "amy@example.test",
  };
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", env });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "README.md"), "one\n");
  for (const [name, body] of Object.entries(seed)) fs.writeFileSync(path.join(dir, name), body);
  git("add", ".");
  git("commit", "-qm", "first");
  const run = async (command: string, args: readonly string[], options?: { cwd?: string }): Promise<CommandResult> => {
    try {
      const stdout = execFileSync(command, [...args], { cwd: options?.cwd ?? dir, encoding: "utf8", env });
      return { ok: true, exitCode: 0, stdout, stderr: "" };
    } catch (error) {
      const failed = error as { status?: number; stdout?: string; stderr?: string };
      return { ok: false, exitCode: failed.status ?? 1, stdout: String(failed.stdout ?? ""), stderr: String(failed.stderr ?? String(error)) };
    }
  };
  return { dir, git, runner: { run } };
}

/** Where the desk keeps what became of one message's action, for a loop that died mid-turn. */
function actionState(directory: string, id: string): string {
  return path.join(directory, "actions", `${createHash("sha256").update(id).digest("hex").slice(0, 32)}.json`);
}

const last = (said: { text: string }[]) => said.at(-1)!.text;

describe("an ask writes nothing (A2)", () => {
  it("runs the harness read-only and runs nothing it names", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Here is how.\n```amy\nstatus\n```"]);
    const { desk, acted } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("what is running?");

    expect(await answerTheChat(desk)).toMatchObject({ answered: 1 });
    expect(claude.asked[0]!.context).toMatchObject({ readOnly: true });
    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/Nothing ran: a command runs only when the message starts with \/action/);
    expect(chat.pending).toEqual([]);
  });

  it("says nothing ran when the harness cannot run read-only, naming one that can", async () => {
    const chat = chatOf();
    const { desk, acted } = deskOf(chat.conversation, { hermes: harness("hermes", [], "hermes cannot run read-only").cli, claude: harness("claude").cli });
    chat.write("/harness hermes");
    chat.write("hi");

    await answerTheChat(desk);

    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/hermes could not answer read-only, so nothing ran: hermes cannot run read-only\nAnother can: \/harness claude/);
  });
});

describe("only an action acts (A3)", () => {
  it("runs the commands an answer names under /action, and the same answer without it runs none", async () => {
    const answer = "Restarting.\n```amy\nrestart\n```";
    const chat = chatOf();
    const { desk, acted } = deskOf(chat.conversation, { claude: harness("claude", [answer, answer]).cli });

    chat.write("restart please");
    await answerTheChat(desk);
    expect(acted).toEqual([]);

    chat.write("/action restart please");
    await answerTheChat(desk);
    expect(acted.map((one) => one.asked.commands.map((command) => command.argv))).toEqual([[["restart"]]]);
    expect(last(chat.said)).toMatch(/ran restart/);
  });

  it("refuses the whole batch by name when one line is off the list", async () => {
    const chat = chatOf();
    const { desk, acted } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nstatus\nrm -rf /\n```"]).cli });
    chat.write("/action clean up");

    await answerTheChat(desk);

    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/Refused, and nothing ran:\n- `rm -rf \/`: `rm -rf` is not a command amy runs from the chat/);
  });

  it("hands back what to do once the answer is said", async () => {
    const chat = chatOf();
    let exited = false;
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nrestart\n```"]).cli }, {
      act: async () => ({ text: "restarting", after: async () => { exited = true; } }),
    });
    chat.write("/action restart");

    const pass = await answerTheChat(desk);
    expect(exited).toBe(false);
    await Promise.all(pass.after.map((after) => after()));
    expect(exited).toBe(true);
  });

  it("keeps an accepted restart when settlement fails", async () => {
    const chat = chatOf();
    let exited = false;
    const { desk } = deskOf({
      ...chat.conversation,
      settle: async () => { throw new Error("chat temporarily unavailable"); },
    }, { claude: harness("claude", ["```amy\nrestart\n```"]).cli }, {
      act: async () => ({ text: "restarting", after: async () => { exited = true; } }),
    });
    chat.write("/action restart");

    const pass = await answerTheChat(desk);

    expect(pass.after).toHaveLength(1);
    await pass.after[0]!();
    expect(exited).toBe(true);
  });
});

describe("a conversation carries its turns (A5)", () => {
  it("gives the third turn the first two, and a harness switched to them too", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["first answer", "second answer"]);
    const codex = harness("codex", ["third answer"]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli, codex: codex.cli });

    chat.write("first question");
    await answerTheChat(desk);
    chat.write("second question");
    await answerTheChat(desk);
    chat.write("/harness codex");
    await answerTheChat(desk);
    expect(last(chat.said)).toMatch(/answered by codex from now on, and it is given the 4 turns before/);
    chat.write("third question");
    await answerTheChat(desk);

    const prompt = codex.asked[0]!.prompt;
    expect(prompt).toMatch(/Person: first question\n\namy: first answer\n\nPerson: second question\n\namy: second answer/);
    expect(prompt.endsWith("Person: third question")).toBe(true);
  });

  it("starts another conversation in a chat without threads only on /new", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });

    chat.write("remember the word kiwi");
    await answerTheChat(desk);
    chat.write("/new");
    await answerTheChat(desk);
    chat.write("what was the word?");
    await answerTheChat(desk);

    expect(claude.asked[1]!.prompt).not.toMatch(/kiwi/);
  });

  it("keeps a thread one conversation", async () => {
    const chat = chatOf();
    const { desk } = deskOf(chat.conversation, { claude: harness("claude").cli });
    chat.write("/new", { place: "thread-1", threaded: true });

    await answerTheChat(desk);

    expect(last(chat.said)).toMatch(/A thread is one conversation/);
  });

  it("refuses a harness that is not mounted, naming those that are", async () => {
    const chat = chatOf();
    const { desk } = deskOf(chat.conversation, { claude: harness("claude").cli });
    chat.write("/harness gpt");

    await answerTheChat(desk);

    expect(last(chat.said)).toBe("No harness is named `gpt`. Mounted: claude.");
  });
});

describe("the chat outlives a broken mount", () => {
  it("names what did not mount with every answer", async () => {
    const chat = chatOf();
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["fine"]).cli }, { mountProblem: "workflow ./broken: no such file" });
    chat.write("hello");

    await answerTheChat(desk);

    expect(last(chat.said)).toBe("⚠️ The workflow did not mount, so only the chat is running: workflow ./broken: no such file\n\nfine");
  });

  it("says no harness can answer when none is mounted", async () => {
    const chat = chatOf();
    const { desk } = deskOf(chat.conversation, {});
    chat.write("hello");

    await answerTheChat(desk);

    expect(last(chat.said)).toBe("No harness is mounted, so nothing can answer here.");
  });
});

describe("a message is answered once", () => {
  it("is skipped by a second desk while the first holds its claim", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("hello");
    const message = chat.pending[0]!;

    await answerTheChat(desk);
    chat.pending.push(message);
    await answerTheChat(desk);

    expect(claude.asked).toHaveLength(1);
  });

  it("answers nothing on a conversation that has no chat", async () => {
    const { desk } = deskOf({ known: async () => undefined, open: async () => ({ id: "x" }), post: async () => "x", replies: async () => [] }, {});
    expect(await answerTheChat(desk)).toEqual({ answered: 0, after: [] });
  });

  it("says when a quote reached no work", async () => {
    const chat = chatOf(true);
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["ok"]).cli });
    chat.write("this?", { unaddressed: true });

    await answerTheChat(desk);

    expect(last(chat.said)).toMatch(/^That quoted message is not one I filed under a work/);
  });
});

describe("one conversation is answered by one loop at a time", () => {
  it("leaves a place another loop is answering, and answers it once that loop lets go", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    let release!: () => void;
    const slow: Harness = { name: "claude", ask: (prompt, cwd, context) => new Promise((resolve) => { release = () => resolve(claude.cli.ask(prompt, cwd, context)); }) };
    const first = { ...desk, harnesses: new Map([["claude", slow]]) };
    chat.write("first");

    const answering = answerTheChat(first);
    await new Promise((resolve) => setTimeout(resolve, 20));
    chat.write("second");
    expect(await answerTheChat(desk)).toMatchObject({ answered: 0 });

    release();
    await answering;
    await answerTheChat(desk);
    expect(claude.asked.map((one) => one.prompt.split("\n\n").at(-1))).toEqual(["Person: first", "Person: second"]);
    expect(claude.asked[1]!.prompt).toMatch(/Person: first\n\namy: answer 1/);
  });
});

describe("a conversation is held to the budget only when it is asked to be", () => {
  const run = { harness: "claude", model: "sonnet", outcome: "completed", durationMs: 5, costSource: "reported", costUsd: 0.25, tokens: { input: 10, output: 5 } };
  const paid: Harness = { name: "claude", ask: async () => ({ text: "fine", run: run as never }) };
  const ledger = () => {
    const events: { kind: string; workId?: string; detail?: Record<string, unknown> }[] = [];
    return { events, log: { append: (event: never) => void events.push(event), read: () => [] } as never };
  };

  it("counts nothing by default", async () => {
    const chat = chatOf();
    const { desk } = deskOf(chat.conversation, { claude: paid });
    chat.write("hello");

    await answerTheChat(desk);

    expect(chat.said.at(-1)!.text).toBe("fine");
  });

  it("records each run against the chat when counted, and refuses a turn the ceiling stops", async () => {
    const chat = chatOf();
    const { events, log } = ledger();
    let open = true;
    const budget = { mayStart: () => (open ? { ok: true as const } : { ok: false as const, window: "perDay", measure: "costUsd" as const, used: 9, limit: 10, stopAt: 0.9, retryAfterMs: 1000, reason: "the perDay budget has spent 9 of its 10 costUsd ceiling, and new work stops at 90%" }) };
    const { desk } = deskOf(chat.conversation, { claude: paid }, { spend: { budget, log } });

    chat.write("hello");
    await answerTheChat(desk);
    open = false;
    chat.write("again");
    await answerTheChat(desk);

    expect(events).toEqual([{ at: expect.any(String), kind: "agent.run", workId: "chat", detail: { harness: "claude", model: "sonnet", outcome: "completed", durationMs: 5, costSource: "reported", costUsd: 0.25, tokens: { input: 10, output: 5 } } }]);
    expect(chat.said.at(-1)!.text).toBe("Not answered: the perDay budget has spent 9 of its 10 costUsd ceiling, and new work stops at 90%.");
  });
});

describe("what a pass does not lose and does not act on", () => {
  it("keeps inbox order across conversations, so an earlier stop leaves later messages queued", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["first", "```amy\nrestart\n```"]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, {
      act: async () => ({ text: "restarting", after: async () => undefined }),
    });
    chat.write("first", { place: "a" });
    chat.write("/action restart", { place: "b" });
    chat.write("must wait", { place: "a" });

    const pass = await answerTheChat(desk);

    expect(pass).toMatchObject({ answered: 2, after: [expect.any(Function)] });
    expect(chat.pending.map((one) => one.text)).toEqual(["must wait"]);
    expect(claude.asked).toHaveLength(2);
  });

  it("ends the pass once a turn hands back something to do, leaving later messages for the next pass", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["```amy\nrestart\n```", "later"]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, { act: async () => ({ text: "restarting", after: async () => undefined }) });
    chat.write("/action restart");
    chat.write("and then?");

    const pass = await answerTheChat(desk);

    expect(pass).toMatchObject({ answered: 1, after: [expect.any(Function)] });
    expect(chat.pending.map((one) => one.text)).toEqual(["and then?"]);
  });

  it.each([
    ["a run that did not complete", { outcome: "failed" }, "```amy\nrestart\n```", /claude did not finish this turn \(failed\)/],
    ["an empty answer", { outcome: "completed" }, "   ", /claude answered nothing, and it may have changed this place before it stopped\./],
  ])("acts on nothing from %s", async (_case, run, text, said) => {
    const chat = chatOf();
    const cli: Harness = { name: "claude", ask: async () => ({ text, run: run as never }) };
    const { desk, acted } = deskOf(chat.conversation, { claude: cli });
    chat.write("/action restart");

    await answerTheChat(desk);

    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(said);
  });

  it("names a read-only refusal returned by the harness and another harness that can answer", async () => {
    const chat = chatOf();
    const hermes: Harness = { name: "hermes", ask: async () => ({ text: "", run: { outcome: "failed", output: "Hermes refuses read-only execution" } as never }) };
    const { desk, acted } = deskOf(chat.conversation, { hermes, claude: harness("claude").cli });
    chat.write("/harness hermes");
    await answerTheChat(desk);
    chat.write("can you inspect this?");

    await answerTheChat(desk);

    expect(acted).toEqual([]);
    expect(last(chat.said)).toContain("Hermes refuses read-only execution");
    expect(last(chat.said)).toContain("Another can: /harness claude");
  });

  it("keeps two sources' conversations apart, even where they number a place alike", async () => {
    const one = chatOf();
    const two = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf({ ...one.conversation, source: "telegram:1" }, { claude: claude.cli });
    one.write("remember kiwi");
    await answerTheChat(desk);
    two.write("what was it?");

    await answerTheChat({ ...desk, conversation: { ...two.conversation, source: "telegram:2" } });

    expect(claude.asked[1]!.prompt).not.toMatch(/kiwi/);
  });

  it("takes over a claim left by a loop that died mid-turn", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("hello");
    const claims = path.join(desk.directory, "claims");
    fs.mkdirSync(claims, { recursive: true });
    fs.writeFileSync(path.join(claims, createHash("sha256").update(`|${chat.pending[0]!.id}`).digest("hex").slice(0, 32)), "a loop that died");

    await answerTheChat(desk);
    expect(claude.asked).toHaveLength(0);
    await answerTheChat({ ...desk, now: () => new Date(Date.now() + 11 * 60 * 1000) });

    expect(claude.asked).toHaveLength(1);
  });
});

describe("a turn that fails", () => {
  it("lets go of a message nothing ran for, so the next pass asks it again before later ones", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    let failing = true;
    const say = chat.conversation.say!;
    chat.conversation.say = async (place, text) => {
      if (failing) throw new Error("telegram is down");
      return say(place, text);
    };
    chat.write("first");
    chat.write("second");

    await expect(answerTheChat(desk)).rejects.toThrow(/telegram is down/);
    failing = false;
    await answerTheChat(desk);

    expect(claude.asked.map((one) => one.prompt.split("\n\n").at(-1))).toEqual(["Person: first", "Person: second"]);
  });

  it("settles a message whose commands ran, so a retry never runs them twice", async () => {
    const chat = chatOf();
    let ran = 0;
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nstatus\n```"]).cli }, {
      act: async ({ running }) => {
        running();
        ran += 1;
        throw new Error("the command crashed");
      },
    });
    chat.write("/action status");

    await expect(answerTheChat(desk)).rejects.toThrow(/the command crashed/);
    await answerTheChat(desk);

    expect(ran).toBe(1);
    expect(chat.pending).toEqual([]);
  });

  it("does not act on /action in a quote that reached no work", async () => {
    const chat = chatOf();
    const { desk, acted } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nrestart\n```"]).cli });
    chat.write("/action restart", { unaddressed: true });

    await answerTheChat(desk);

    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/answered as a question[\s\S]*Nothing ran: a command runs only when the message starts with \/action/);
  });

  it("leaves a stale claim another loop is recovering", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("hello");
    const claims = path.join(desk.directory, "claims");
    fs.mkdirSync(claims, { recursive: true });
    const file = path.join(claims, createHash("sha256").update(`|${chat.pending[0]!.id}`).digest("hex").slice(0, 32));
    fs.writeFileSync(file, "a loop that died");
    // Another loop linked the dead claim to its tombstone and is about to remove it.
    fs.linkSync(file, `${file}.dead-${createHash("sha256").update("a loop that died").digest("hex").slice(0, 16)}`);

    await answerTheChat({ ...desk, now: () => new Date(Date.now() + 11 * 60 * 1000) });

    expect(claude.asked).toHaveLength(0);
  });

  it("settles a copy of a message already answered, without answering it again", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("hello");
    const message = chat.pending[0]!;
    await answerTheChat(desk);
    chat.pending.push(message);

    await answerTheChat({ ...desk, now: () => new Date(Date.now() + 11 * 60 * 1000) });

    expect(claude.asked).toHaveLength(1);
    expect(chat.pending).toEqual([]);
  });

  it("still restarts when the answer saying so cannot be sent", async () => {
    const chat = chatOf();
    let restarted = false;
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nrestart\n```"]).cli }, {
      act: async ({ running }) => {
        running();
        return { text: "restarting", after: async () => { restarted = true; } };
      },
    });
    const say = chat.conversation.say!;
    chat.conversation.say = async (place, text) => {
      if (text.includes("restarting")) throw new Error("telegram is down");
      return say(place, text);
    };
    chat.write("/action restart");

    const pass = await answerTheChat(desk);
    await Promise.all(pass.after.map((after) => after()));

    expect(restarted).toBe(true);
    expect(chat.pending).toEqual([]);
  });

  it("starts nothing and switches nothing from a quote that reached no work", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk } = deskOf(chat.conversation, { claude: claude.cli, codex: harness("codex").cli });
    chat.write("remember kiwi");
    await answerTheChat(desk);
    chat.write("/new", { unaddressed: true });
    chat.write("/harness codex", { unaddressed: true });
    await answerTheChat(desk);

    expect(claude.asked).toHaveLength(3);
    expect(claude.asked[2]!.prompt).toMatch(/remember kiwi/);
  });
});

describe("a turn whose host failed after its harness ran", () => {
  it("is not asked again, and runs nothing it named on the retry", async () => {
    const chat = chatOf();
    let tries = 0;
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nstatus\n```"]).cli }, {
      act: async () => {
        tries += 1;
        throw new Error("the progress edit failed");
      },
    });
    chat.write("/action status");

    await expect(answerTheChat(desk)).rejects.toThrow(/the progress edit failed/);
    await answerTheChat(desk);

    // The harness had already acted, so it is never asked twice and its block is never run.
    expect(tries).toBe(1);
    expect(last(chat.said)).toMatch(/started and its effect is unknown/);
    expect(chat.pending).toEqual([]);
  });
});

describe("a refusal is part of the conversation", () => {
  it("gives a harness switched to after a refusal the question that was refused", async () => {
    const chat = chatOf();
    const codex = harness("codex");
    const { desk } = deskOf(chat.conversation, { hermes: harness("hermes", [], "hermes cannot run read-only").cli, codex: codex.cli });
    chat.write("how is the api project?");
    await answerTheChat(desk);
    chat.write("/harness codex");
    await answerTheChat(desk);
    chat.write("try that again");

    await answerTheChat(desk);

    expect(codex.asked[0]!.prompt).toMatch(/Person: how is the api project\?\n\namy: hermes could not answer read-only/);
  });
});

describe("what ran is remembered", () => {
  it("keeps an exchange whose commands ran, though the answer could not be said", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["```amy\nstatus\n```", "it ran status"]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, { act: async ({ running }) => { running(); return { text: "status: done" }; } });
    const say = chat.conversation.say!;
    chat.conversation.say = async (place, text) => {
      if (text.includes("status: done")) throw new Error("telegram is down");
      return say(place, text);
    };
    chat.write("/action status");
    await expect(answerTheChat(desk)).rejects.toThrow(/telegram is down/);
    chat.conversation.say = say;
    chat.write("what did you run?");

    await answerTheChat(desk);

    expect(claude.asked[1]!.prompt).toMatch(/Person: \/action status\n\namy: [\s\S]*status: done/);
  });

  it("marks a message done the moment its commands run, so a loop killed after never runs it again", async () => {
    const chat = chatOf();
    let runs = 0;
    const { desk } = deskOf(chat.conversation, { claude: harness("claude", ["```amy\nstatus\n```"]).cli }, {
      act: async ({ running }) => {
        running();
        runs += 1;
        return new Promise(() => undefined);
      },
    });
    chat.write("/action status");
    const message = chat.pending[0]!;

    void answerTheChat(desk);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await answerTheChat({ ...desk, now: () => new Date(Date.now() + 11 * 60 * 1000) });

    expect(runs).toBe(1);
    expect(chat.pending).not.toContain(message);
  });
});

/** A skill installed where the chat's table says it is: a directory holding its SKILL.md. */
const GROOM = installedSkill("amy-groom");

function installedSkill(name: string): string {
  const at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "amy-desk-skill-")), name);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, "SKILL.md"), `# ${name}\n`);
  return at;
}

describe("a skill is asked for in the chat (A4, A5, A6, A7, A9)", () => {
  const groom = new Map<string, string | undefined>([["amy-groom", GROOM]]);

  it("answers a message starting with /amy-groom as an action turn, with the skill lent", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Ask away.\n```amy\nstatus\n```"]);
    const { desk, acted } = deskOf(chat.conversation, { claude: claude.cli }, { skills: groom });
    chat.write("  /amy-groom@amy_work_bot PROJ-1");

    expect(await answerTheChat(desk)).toMatchObject({ answered: 1 });
    expect(claude.asked[0]!.prompt.startsWith("/amy-groom\n\n")).toBe(true);
    expect(claude.asked[0]!.prompt).toMatch(/Person: PROJ-1$/);
    expect(claude.asked[0]!.context).toMatchObject({
      readOnly: true,
      step: "chat",
      skill: { name: "amy-groom", path: GROOM },
    });
    expect(acted.map((one) => one.asked.commands.map((command) => command.argv))).toEqual([[["status"]]]);
  });

  it("keeps the skill for the thread, and /new ends it", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["first", "second", "third"]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, { skills: groom });

    chat.write("/amy-groom PROJ-1");
    await answerTheChat(desk);
    chat.write("the scope is the api");
    await answerTheChat(desk);

    expect(claude.asked[1]!.prompt.startsWith("/amy-groom\n\n")).toBe(true);
    expect(claude.asked[1]!.context?.skill).toEqual({ name: "amy-groom", path: GROOM });

    chat.write("/new");
    await answerTheChat(desk);
    chat.write("hello");
    await answerTheChat(desk);

    expect(claude.asked[2]!.context?.skill).toBeUndefined();
    expect(claude.asked[2]!.prompt.startsWith("/amy-groom")).toBe(false);
  });

  it("names the ladder when the skill is not on it, and nothing runs", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk, acted } = deskOf(chat.conversation, { claude: claude.cli }, { skills: groom });
    chat.write("/northwind-code-review PROJ-1");

    await answerTheChat(desk);

    expect(claude.asked).toEqual([]);
    expect(acted).toEqual([]);
    expect(last(chat.said)).toBe("No skill named `/northwind-code-review` is on this chat's ladder. The skills it names: /amy-groom.");
  });

  it("refuses a skill the ladder names but this machine does not hold, naming amy skills", async () => {
    const chat = chatOf();
    const claude = harness("claude");
    const { desk, acted } = deskOf(chat.conversation, { claude: claude.cli }, { skills: new Map([["amy-groom", undefined]]) });
    chat.write("/amy-groom PROJ-1");

    await answerTheChat(desk);

    expect(claude.asked).toEqual([]);
    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/`\/amy-groom` is on this chat's ladder, but it is not installed here: nothing ran\. Run `amy skills`/);
  });

  it("stays read-only in a skill turn, and refuses a command off the list", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["```amy\nstatus\nrm -rf /\n```"]);
    const { desk, acted } = deskOf(chat.conversation, { claude: claude.cli }, { skills: groom });
    chat.write("/amy-groom PROJ-1");

    await answerTheChat(desk);

    expect(claude.asked[0]!.context?.readOnly).toBe(true);
    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/Refused, and nothing ran:/);
  });

  it("writes a multiline section from a block, and the next check reads it", async () => {
    const chat = chatOf();
    const body = "the scope:\n- the api\n- the ui\n";
    const written = new Map<string, string>();
    const claude = harness("claude", [
      `Here it is.\n\`\`\`markdown answer.md\n${body}\`\`\`\n\`\`\`amy\nbrief write PROJ-1 scope --from answer.md\n\`\`\``,
      "```amy\nbrief check PROJ-1 --json\n```",
    ]);
    const ran: string[] = [];
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, {
      skills: groom,
      commands: [
        { words: ["brief", "write"], args: "<id> <section>", flags: { "--from": true }, blocks: ["--from"], summary: "answer one section" },
        { words: ["brief", "check"], args: "<id>", flags: { "--json": false }, summary: "whether it is ready" },
      ],
      act: async ({ asked }) => {
        for (const command of asked.commands) {
          const name = command.argv.slice(0, 2).join(" ");
          if (name === "brief write") {
            const from = command.argv[command.argv.indexOf("--from") + 1]!;
            written.set(`${command.argv[2]}/scope`, asked.blocks.get(from)!);
            ran.push(`wrote ${command.argv[3]}`);
          }
          if (name === "brief check") ran.push(written.get(`${command.argv[2]}/scope`) ?? "no brief");
        }
        return { text: ran.join("\n") };
      },
    });

    chat.write("/amy-groom PROJ-1");
    await answerTheChat(desk);
    chat.write("and the check?");
    await answerTheChat(desk);

    expect(written.get("PROJ-1/scope")).toBe(body);
    expect(last(chat.said)).toContain(body);
  });
});

describe("a harness that cannot be handed a skill (A4, A7)", () => {
  it("refuses a skill turn on it, names one that can, and runs nothing", async () => {
    const chat = chatOf();
    const codex: Harness = {
      name: "codex",
      ask: async () => ({ text: "```amy\nstatus\n```", run: { outcome: "completed" } as never }),
    };
    const { desk, acted } = deskOf(chat.conversation, { codex, claude: harness("claude").cli }, {
      skills: new Map<string, string | undefined>([["amy-groom", GROOM]]),
    });
    chat.write("/amy-groom PROJ-1");

    await answerTheChat(desk);

    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/codex cannot be handed a skill, so nothing ran: a skill turn on it would act without the method\.\nAnother can: \/harness claude/);
  });

  it("still answers a plain question on it", async () => {
    const chat = chatOf();
    const codex: Harness = {
      name: "codex",
      ask: async () => ({ text: "Here is how.", run: { outcome: "completed" } as never }),
    };
    const { desk } = deskOf(chat.conversation, { codex }, {
      skills: new Map<string, string | undefined>([["amy-groom", GROOM]]),
    });
    chat.write("what is running?");

    await answerTheChat(desk);

    expect(last(chat.said)).toBe("Here is how.");
  });
});

describe("/new in a thread ends the skill it was started with (A5)", () => {
  it("clears the lent skill even though the thread goes on", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["first", "second"]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, {
      skills: new Map<string, string | undefined>([["amy-groom", GROOM]]),
    });
    chat.write("/amy-groom PROJ-1", { threaded: true });
    await answerTheChat(desk);
    chat.write("/new", { threaded: true });
    await answerTheChat(desk);
    chat.write("hello", { threaded: true });
    await answerTheChat(desk);

    expect(chat.said.some((one) => /no longer lent/.test(one.text))).toBe(true);
    expect(claude.asked[1]!.context?.skill).toBeUndefined();
    expect(claude.asked[1]!.prompt.startsWith("/amy-groom")).toBe(false);
  });
});

describe("a skill deleted while its pass is still answering (failures: chat)", () => {
  it("refuses the turns queued behind the deletion, naming amy skills, and nothing runs", async () => {
    const skill = installedSkill("amy-groom");
    const chat = chatOf();
    const claude = harness("claude", ["```amy\nstatus\n```", "```amy\nstatus\n```"]);
    const acted: ChatAction[] = [];
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, {
      skills: new Map<string, string | undefined>([["amy-groom", skill]]),
      act: async (action) => {
        acted.push(action);
        // The first turn's commands remove the skill from disk; the table
        // this pass read still holds its path.
        fs.rmSync(skill, { recursive: true, force: true });
        return { text: "done" };
      },
    });
    chat.write("/amy-groom PROJ-1");
    chat.write("/amy-groom PROJ-2");

    await answerTheChat(desk);

    expect(claude.asked).toHaveLength(1);
    expect(acted).toHaveLength(1);
    expect(last(chat.said)).toMatch(/`\/amy-groom` is on this chat's ladder, but it is not installed here: nothing ran\. Run `amy skills`/);
  });
});

describe("an action turn asks its harness to write (A1, A3, A4)", () => {
  it("asks read-only false, and says it may change things and must say what it changed", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Added the line to README.md."]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("/action add a line to README.md");

    await answerTheChat(desk);

    expect(claude.asked[0]!.context?.readOnly).toBe(false);
    expect(claude.asked[0]!.prompt).toContain("may change things");
    expect(claude.asked[0]!.prompt).toContain("Say in your answer what you changed, and where.");
    expect(claude.asked[0]!.prompt).not.toContain("This turn is read-only");
  });

  it("names the place it ran in and the files it changed, and records them once", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-place-");
    const claude = harness("claude", ["Added the line."]);
    const answers = claude.cli.ask;
    claude.cli.ask = async (prompt, cwd, context) => {
      fs.appendFileSync(path.join(cwd, "README.md"), "a line\n");
      fs.mkdirSync(path.join(cwd, "notes"), { recursive: true });
      fs.writeFileSync(path.join(cwd, "notes", "new.txt"), "new\n");
      return answers(prompt, cwd, context);
    };
    const asked: { args: readonly string[]; cwd?: string }[] = [];
    const runner = { run: (command: string, args: readonly string[], options?: { cwd?: string }) => { asked.push({ args, ...(options?.cwd === undefined ? {} : { cwd: options.cwd }) }); return repo.runner.run(command, args, options); } };
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner });
    chat.write("/action add a line to README.md");
    const id = `|${chat.pending[0]!.id}`;

    await answerTheChat(desk);

    // The place is read before the turn and after it, always where the turn ran.
    expect(asked.filter((one) => one.args[0] === "status")).toHaveLength(2);
    expect(asked.every((one) => one.cwd === desk.cwd)).toBe(true);
    expect(last(chat.said)).toContain(`Ran in \`${desk.cwd}\``);
    expect(last(chat.said)).toContain("changing README.md, notes/new.txt");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "chat.action",
      workId: "chat",
      detail: { harness: "claude", place: desk.cwd, outcome: "completed", repository: "yes", files: ["README.md", "notes/new.txt"] },
    });
    // The line the log keeps for this action is the journal's own name: one identity, however it is read.
    expect(events[0]!.detail!.action).toBe(createHash("sha256").update(id).digest("hex").slice(0, 32));
    expect(path.basename(actionState(desk.directory, id), ".json")).toBe(events[0]!.detail!.action);
  });

  it("says when the place is no repository, and records no file", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Added the line."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli });
    chat.write("/action add a line to README.md");

    await answerTheChat(desk);

    expect(last(chat.said)).toContain(`which is no repository, so nothing there is tracked`);
    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ harness: "claude", place: desk.cwd, outcome: "completed", repository: "no" });
  });

  it("records the turn once when the harness cannot answer, and nothing more runs", async () => {
    const chat = chatOf();
    const { desk, events, acted } = deskOf(chat.conversation, { claude: harness("claude", [], "claude cannot write").cli });
    chat.write("/action add a line to README.md");

    await answerTheChat(desk);

    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ harness: "claude", outcome: "failed", repository: "no" });
    expect(last(chat.said)).toMatch(/claude could not finish this turn: claude cannot write/);
    expect(acted).toEqual([]);
  });

  it("writes no chat.action for an ask, nor for a skill turn", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Here is how."]);
    const skill = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skill-"));
    dirs.push(skill);
    fs.writeFileSync(path.join(skill, "SKILL.md"), "# amy-groom\n");
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { skills: new Map<string, string | undefined>([["amy-groom", skill]]) });

    chat.write("what is running?");
    await answerTheChat(desk);
    chat.write("/amy-groom PROJ-1");
    await answerTheChat(desk);

    // A skill turn acts on amy through the commands it names, and still writes nothing.
    expect(claude.asked.map((one) => one.context?.readOnly)).toEqual([true, true]);
    expect(events).toEqual([]);
  });
});

describe("an action is run once, whatever could not be said afterwards (A4)", () => {
  it("does not ask its harness again when the answer cannot be sent", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-once-");
    const claude = harness("claude", ["Wrote notes.md."]);
    const ask = claude.cli.ask;
    claude.cli.ask = async (prompt, cwd) => {
      fs.writeFileSync(path.join(cwd, "notes.md"), "a note\n");
      return ask(prompt, cwd);
    };
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    const say = chat.conversation.say!;
    let down = true;
    // The progress line still goes through: it is the answer itself that cannot be sent.
    chat.conversation.say = async (place, text) => {
      if (down && text.includes("notes.md")) {
        down = false;
        throw new Error("telegram is down");
      }
      return say(place, text);
    };
    chat.write("/action write notes.md");

    await expect(answerTheChat(desk)).rejects.toThrow(/telegram is down/);
    await answerTheChat(desk);

    // The harness wrote once, so it is asked once: the turn is answered, not run again.
    expect(claude.asked).toHaveLength(1);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(fs.readFileSync(path.join(repo.dir, "notes.md"), "utf8")).toBe("a note\n");
    expect(chat.pending).toEqual([]);
    expect(last(chat.said)).toContain("notes.md");
  });

  it("does not ask again when the harness failed and the answer cannot be sent", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-failed-once-");
    const claude = harness("claude", [], "the harness died mid-turn");
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    const say = chat.conversation.say!;
    let down = true;
    chat.conversation.say = async (place, text) => {
      if (down && text.includes("harness died")) {
        down = false;
        throw new Error("telegram is down");
      }
      return say(place, text);
    };
    chat.write("/action write notes.md");

    await expect(answerTheChat(desk)).rejects.toThrow(/telegram is down/);
    await answerTheChat(desk);

    expect(claude.asked).toHaveLength(1);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ outcome: "failed" });
    expect(chat.pending).toEqual([]);
  });

  it("answers an action a dead loop started as uncertain, and asks again nothing", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-dead-");
    const claude = harness("claude", ["Wrote notes.md."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    const id = `|${chat.pending[0]!.id}`;
    // The loop died after it asked, before it could record: its claim and its start are on disk.
    fs.mkdirSync(path.join(desk.directory, "claims"), { recursive: true });
    fs.writeFileSync(path.join(desk.directory, "claims", createHash("sha256").update(id).digest("hex").slice(0, 32)), "a loop that died");
    fs.mkdirSync(path.join(desk.directory, "actions"), { recursive: true });
    fs.writeFileSync(actionState(desk.directory, id), JSON.stringify({ state: "started", harness: "claude", place: repo.dir, at: new Date().toISOString(), before: { repository: "yes", shown: [] } }));

    await answerTheChat({ ...desk, now: () => new Date(Date.now() + 11 * 60 * 1000) });

    // Nothing is run again: what the harness did is unknown, and the log says exactly that.
    expect(claude.asked).toHaveLength(0);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ harness: "claude", outcome: "uncertain", place: repo.dir });
    expect(last(chat.said)).toMatch(/started and its effect is unknown/);
    expect(chat.pending).toEqual([]);
  });
});

describe("an action refused before it runs is still recorded (A5)", () => {
  it("records one refused turn when the skill its thread started with is gone", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Groomed it."]);
    const skill = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skill-"));
    dirs.push(skill);
    fs.writeFileSync(path.join(skill, "SKILL.md"), "# amy-groom\n");
    const { desk, events, acted } = deskOf(chat.conversation, { claude: claude.cli }, { skills: new Map<string, string | undefined>([["amy-groom", skill]]) });
    chat.write("/amy-groom PROJ-1");
    await answerTheChat(desk);

    // The skill is removed while the thread goes on, and the turn that follows is an action.
    fs.rmSync(path.join(skill, "SKILL.md"));
    chat.write("/action groom PROJ-1");
    await answerTheChat(desk);

    expect(claude.asked).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]!).toMatchObject({ kind: "chat.action", detail: { harness: "none", outcome: "refused" } });
    expect(acted).toEqual([]);
    expect(last(chat.said)).toMatch(/is on this chat's ladder, but it is not installed here/);
  });
});

describe("an action's files are the ones it changed (A4)", () => {
  it("does not claim a change the person already had, nor miss one it committed", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-files-");
    // A change already in the tree when the turn starts is the person's, not the action's.
    fs.appendFileSync(path.join(repo.dir, "README.md"), "the person's line\n");
    const claude = harness("claude", ["Wrote notes.md, and committed it."]);
    const ask = claude.cli.ask;
    claude.cli.ask = async (prompt, cwd) => {
      fs.writeFileSync(path.join(cwd, "notes.md"), "a note\n");
      repo.git("add", "notes.md");
      repo.git("commit", "-qm", "notes: what the action did");
      return ask(prompt, cwd);
    };
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md and commit it");

    await answerTheChat(desk);

    expect(events[0]!.detail).toMatchObject({ repository: "yes", files: ["notes.md"] });
    expect(last(chat.said)).toContain("notes.md");
    expect(last(chat.said)).not.toContain("README.md");
    // A tree that is clean because the work was committed is not a turn that did nothing.
    expect(last(chat.said)).not.toContain("changing no file");
  });

  it("says what it could not read when git itself fails", async () => {
    const chat = chatOf();
    const claude = harness("claude", ["Wrote notes.md."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, {
      runner: { run: async (): Promise<CommandResult> => { throw new Error("git: command not found"); } },
    });
    chat.write("/action write notes.md");

    await answerTheChat(desk);

    expect(events[0]!.detail).toMatchObject({ repository: "unknown", unread: expect.stringContaining("git") });
    expect(last(chat.said)).toMatch(/could not be read/);
  });

  it("keeps the audit of a turn that changed a file and then failed", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-half-");
    fs.appendFileSync(path.join(repo.dir, "README.md"), "the person's line\n");
    const claude = harness("claude");
    claude.cli.ask = async (_prompt, cwd) => {
      fs.writeFileSync(path.join(cwd, "half.md"), "a half change\n");
      throw new Error("the harness died mid-turn");
    };
    const { desk, events, acted } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write half.md");

    await answerTheChat(desk);

    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ outcome: "failed", repository: "yes", files: ["half.md"] });
    expect(acted).toEqual([]);
    // The file is there, so the answer does not say nothing happened.
    expect(last(chat.said)).toContain("half.md");
    expect(last(chat.said)).not.toMatch(/nothing ran/);
  });
});

describe("an action's journal is written once and read safely (A4, A5)", () => {
  /** The claim of a loop that died mid-turn, which the next pass may take over. */
  function abandoned(desk: ChatDesk, id: string): void {
    fs.mkdirSync(path.join(desk.directory, "claims"), { recursive: true });
    fs.writeFileSync(path.join(desk.directory, "claims", createHash("sha256").update(id).digest("hex").slice(0, 32)), "a loop that died");
  }

  /** A start a loop put on disk before asking its harness, and never ended. */
  function started(desk: ChatDesk, id: string, place: string): void {
    fs.mkdirSync(path.join(desk.directory, "actions"), { recursive: true });
    fs.writeFileSync(actionState(desk.directory, id), JSON.stringify({ state: "started", harness: "claude", place, at: new Date().toISOString(), before: { repository: "yes", shown: [] } }));
  }

  /** A pass late enough to take over a claim its loop will never release. */
  const later = (desk: ChatDesk, minutes = 11): ChatDesk => ({ ...desk, now: () => new Date(Date.now() + minutes * 60 * 1000) });

  /** Every turn the desk kept for the conversation, oldest first. */
  function historyOf(directory: string): { who: string; text: string }[] {
    const sources = path.join(directory, "sources");
    if (!fs.existsSync(sources)) return [];
    return fs.readdirSync(sources, { recursive: true, encoding: "utf8" })
      .filter((one) => one.includes("conversations") && one.endsWith(".json"))
      .flatMap((one) => (JSON.parse(fs.readFileSync(path.join(sources, one), "utf8")) as { turns: { who: string; text: string }[] }).turns);
  }

  it("writes one event when the journal cannot be ended, and asks the harness once", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-between-");
    const claude = harness("claude", ["Wrote notes.md."]);
    const answers = claude.cli.ask;
    claude.cli.ask = async (prompt, cwd, context) => {
      fs.writeFileSync(path.join(cwd, "notes.md"), "a note\n");
      return answers(prompt, cwd, context);
    };
    const base = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    const { desk, events } = base;
    const actions = path.join(desk.directory, "actions");
    // The loop dies between the event and the journal's end: the line is on the log, the journal still only holds a start,
    // and the place it wrote to is no longer writable by this process.
    const log = desk.log;
    let frozen: string | undefined;
    const crashing: ChatDesk = {
      ...desk,
      log: {
        append: (event) => {
          log.append(event);
          if (event.kind !== "chat.action") return;
          frozen = actionState(desk.directory, `|${chat.pending[0]!.id}`);
          fs.chmodSync(frozen, 0o400);
          fs.chmodSync(actions, 0o500);
        },
        read: (since) => log.read(since),
      },
    };
    chat.write("/action write notes.md");

    await expect(answerTheChat(crashing)).rejects.toThrow();
    fs.chmodSync(actions, 0o700);
    fs.chmodSync(frozen!, 0o600);

    // What the journal held is still whole: the end that could not be written left no half-file behind.
    expect(JSON.parse(fs.readFileSync(actionState(desk.directory, `|${chat.pending[0]!.id}`), "utf8")).state).toBe("started");
    expect(fs.readdirSync(actions).filter((one) => !one.endsWith(".json"))).toEqual([]);

    await answerTheChat(later(desk));

    // One run, one line: the event the dead pass wrote is the event the recovered one keeps.
    expect(claude.asked).toHaveLength(1);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ outcome: "completed", files: ["notes.md"] });
    expect(chat.pending).toEqual([]);
    expect(last(chat.said)).toMatch(/started and its effect is unknown/);
  });

  it("answers a start whose answer cannot be sent as one event, and never asks again", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-uncertain-say-");
    const claude = harness("claude", ["Never asks."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    abandoned(desk, `|${chat.pending[0]!.id}`);
    started(desk, `|${chat.pending[0]!.id}`, repo.dir);
    const say = chat.conversation.say!;
    let down = true;
    chat.conversation.say = async (place, text) => {
      if (down) {
        down = false;
        throw new Error("telegram is down");
      }
      return say(place, text);
    };

    await expect(answerTheChat(later(desk))).rejects.toThrow(/telegram is down/);
    await answerTheChat(later(desk, 30));

    // Saying it twice must not log it twice, and nothing about it is asked again.
    expect(claude.asked).toHaveLength(0);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ outcome: "uncertain" });
    expect(chat.pending).toEqual([]);
    expect(last(chat.said)).toMatch(/started and its effect is unknown/);
  });

  it("answers a journal it cannot read without asking the harness again", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-corrupt-");
    const claude = harness("claude", ["Written by a harness nothing should have asked."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    const id = `|${chat.pending[0]!.id}`;
    abandoned(desk, id);
    fs.mkdirSync(path.join(desk.directory, "actions"), { recursive: true });
    fs.writeFileSync(actionState(desk.directory, id), "{ this is not a journal");

    await answerTheChat(later(desk));

    // A record that cannot be read is an effect nobody can rule out: it is said, never run again.
    expect(claude.asked).toHaveLength(0);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ outcome: "uncertain" });
    expect(String(events[0]!.detail!.unread)).toMatch(/journal/i);
    expect(last(chat.said)).toMatch(/cannot be read/);
    expect(last(chat.said)).not.toMatch(/nothing ran/);
    expect(chat.pending).toEqual([]);
  });

  it("keeps the recovered action and its answer once in the history", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-history-");
    const claude = harness("claude", ["Never asks."]);
    const { desk } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    const id = `|${chat.pending[0]!.id}`;
    abandoned(desk, id);
    started(desk, id, repo.dir);
    const say = chat.conversation.say!;
    let down = true;
    chat.conversation.say = async (place, text) => {
      if (down) {
        down = false;
        throw new Error("telegram is down");
      }
      return say(place, text);
    };

    await expect(answerTheChat(later(desk))).rejects.toThrow(/telegram is down/);
    await answerTheChat(later(desk, 30));

    // The thread goes on: the next question is answered with the action already in its history, exactly once.
    chat.write("and now?");
    await answerTheChat(desk);

    const turns = historyOf(desk.directory);
    expect(turns.filter((one) => one.text === "/action write notes.md")).toHaveLength(1);
    expect(turns.filter((one) => /started and its effect is unknown/.test(one.text))).toHaveLength(1);
  });

  it("answers a recovered action whose audit cannot be read without logging it twice", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-log-shut-");
    const claude = harness("claude", ["Never asks."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    const id = `|${chat.pending[0]!.id}`;
    abandoned(desk, id);
    started(desk, id, repo.dir);
    // The pass that died had already written the action's line, and the log cannot be read from here to see it.
    events.push({
      at: new Date().toISOString(),
      kind: "chat.action",
      workId: "chat",
      detail: { action: createHash("sha256").update(id).digest("hex").slice(0, 32), harness: "claude", place: repo.dir, outcome: "completed", repository: "yes", files: [] },
    } as Event);
    const blind: ChatDesk = {
      ...desk,
      log: {
        append: (event) => void events.push(event),
        read: () => {
          throw new Error("the log is closed to this pass");
        },
      },
    };

    await answerTheChat(later(blind));

    // A log that cannot be asked whether the line is there gets no second line, and nothing is asked again.
    expect(claude.asked).toHaveLength(0);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(chat.pending).toEqual([]);
    expect(last(chat.said)).toMatch(/started and its effect is unknown/);
  });

  it("runs nothing and keeps the action queued when the audit cannot be read", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-audit-shut-");
    const claude = harness("claude", ["Written by a harness no audit could have recorded."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    const blind: ChatDesk = {
      ...desk,
      log: {
        append: (event) => void events.push(event),
        read: () => {
          throw new Error("the log is closed to this pass");
        },
      },
    };

    await answerTheChat(blind);

    // The action cannot be decided, so it is not run: no effect without an audit, and nothing quietly dropped.
    expect(claude.asked).toHaveLength(0);
    expect(chat.pending).toHaveLength(1);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(0);
    expect(last(chat.said)).toMatch(/audit cannot be read/i);
  });

  it("does not run a refusal again when the audit cannot be read", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-refused-audit-shut-");
    const claude = harness("claude", ["Groomed it, though it was refused before."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action groom PROJ-1");
    const id = `|${chat.pending[0]!.id}`;
    // A refusal this place made before, with no journal to read and a line the log cannot be asked about.
    events.push({
      at: new Date().toISOString(),
      kind: "chat.action",
      workId: "chat",
      detail: { action: createHash("sha256").update(id).digest("hex").slice(0, 32), harness: "none", place: repo.dir, outcome: "refused", repository: "yes", files: [] },
    } as Event);
    const blind: ChatDesk = {
      ...desk,
      log: {
        append: (event) => void events.push(event),
        read: () => {
          throw new Error("the log is closed to this pass");
        },
      },
    };

    await answerTheChat(blind);

    // An audit nobody can consult is not an action nobody made: the harness is not asked, and the turn waits.
    expect(claude.asked).toHaveLength(0);
    expect(chat.pending).toHaveLength(1);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
  });

  it("does not run an action its own recorded refusal already answered", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-refused-lost-");
    const claude = harness("claude", ["Groomed it."]);
    const skill = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skill-"));
    dirs.push(skill);
    fs.writeFileSync(path.join(skill, "SKILL.md"), "# amy-groom\n");
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner, skills: new Map<string, string | undefined>([["amy-groom", skill]]) });
    chat.write("/amy-groom PROJ-1");
    await answerTheChat(desk);

    // The refusal is on the log, and the pass that recorded it could not finish: nothing else about it was written.
    fs.rmSync(path.join(skill, "SKILL.md"));
    chat.write("/action groom PROJ-1");
    const log = desk.log;
    const crashing: ChatDesk = {
      ...desk,
      log: {
        append: (event) => {
          log.append(event);
          if (event.kind === "chat.action") throw new Error("the record could not be finished");
        },
        read: (since) => log.read(since),
      },
    };
    await expect(answerTheChat(crashing)).rejects.toThrow(/could not be finished/);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);

    // The skill comes back, so the condition that refused the turn is gone: the action is still the one it was.
    fs.writeFileSync(path.join(skill, "SKILL.md"), "# amy-groom\n");
    await answerTheChat(desk);

    expect(claude.asked).toHaveLength(1);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(1);
    expect(events[0]!.detail).toMatchObject({ outcome: "refused" });
    expect(chat.pending).toEqual([]);
  });

  it("keeps two actions whose answers read the same as two answers, once each", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-same-words-");
    const claude = harness("claude", ["Wrote notes.md."]);
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write notes.md");
    await answerTheChat(desk);
    const answered = historyOf(desk.directory).filter((one) => one.who === "amy").at(-1)!.text;

    // A second action whose answer is those same words, recorded before its own pass could say it.
    chat.write("/action write notes.md");
    const id = `|${chat.pending[0]!.id}`;
    abandoned(desk, id);
    fs.mkdirSync(path.join(desk.directory, "actions"), { recursive: true });
    fs.writeFileSync(actionState(desk.directory, id), JSON.stringify({ state: "recorded", answer: answered, outcome: "completed", place: repo.dir, at: new Date().toISOString() }));
    // Its line reached the log before the pass died, as every action's does: what is missing is only the thread.
    events.push({
      at: new Date().toISOString(),
      kind: "chat.action",
      workId: "chat",
      detail: { action: createHash("sha256").update(id).digest("hex").slice(0, 32), harness: "claude", place: repo.dir, outcome: "completed", repository: "yes", files: [] },
    } as Event);
    await answerTheChat(later(desk));

    // A thread holds both actions, and each of them once: what tells them apart is the action, not its words.
    const turns = historyOf(desk.directory);
    // Two answers, not one: an action is told apart by its own name, never by the words it answered with.
    expect(turns.filter((one) => one.who === "amy" && one.text === answered)).toHaveLength(2);
    expect(turns.filter((one) => one.text === "/action write notes.md")).toHaveLength(2);
    expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(2);
  });

  it("credits the action with a change to a file that was already dirty", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-already-dirty-");
    // The person's own work in progress, before the action starts.
    fs.appendFileSync(path.join(repo.dir, "README.md"), "the person's line\n");
    const claude = harness("claude");
    claude.cli.ask = async (_prompt, cwd) => {
      fs.appendFileSync(path.join(cwd, "README.md"), "the harness's line\n");
      return { text: "Edited README.md.", run: { outcome: "completed", tokens: NO_TOKENS, durationMs: 1 } as never };
    };
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action add a line to README.md");

    await answerTheChat(desk);

    // The file was already dirty, so its status line did not change: what it holds did.
    expect(events[0]!.detail).toMatchObject({ outcome: "completed", repository: "yes" });
    expect(events[0]!.detail!.files).toContain("README.md");
    expect(last(chat.said)).toContain("README.md");
  });

  it("credits the action with a dirty file it put back the way git holds it", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-restored-");
    fs.appendFileSync(path.join(repo.dir, "README.md"), "the person's line\n");
    const claude = harness("claude");
    claude.cli.ask = async (_prompt, cwd) => {
      // Put back exactly what the commit holds: the tree is clean afterwards, and the turn did it.
      fs.writeFileSync(path.join(cwd, "README.md"), "one\n");
      return { text: "Cleaned README.md.", run: { outcome: "completed", tokens: NO_TOKENS, durationMs: 1 } as never };
    };
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action revert my README.md changes");

    await answerTheChat(desk);

    // A clean tree is not an untouched one: the line the person had is gone, and the action took it.
    expect(events[0]!.detail).toMatchObject({ outcome: "completed", repository: "yes" });
    expect(events[0]!.detail!.files).toContain("README.md");
    expect(last(chat.said)).toContain("README.md");
  });

  it("keeps the audit and does not say nothing ran when a harness writes and answers nothing", async () => {
    const chat = chatOf();
    const repo = await realRepo("amy-action-empty-answer-");
    const claude = harness("claude");
    claude.cli.ask = async (_prompt, cwd) => {
      fs.writeFileSync(path.join(cwd, "empty.md"), "written\n");
      return { text: "  \n ", run: { outcome: "completed", tokens: NO_TOKENS, durationMs: 1 } as never };
    };
    const { desk, events } = deskOf(chat.conversation, { claude: claude.cli }, { cwd: repo.dir, runner: repo.runner });
    chat.write("/action write empty.md");

    await answerTheChat(desk);

    expect(events[0]!.detail).toMatchObject({ outcome: "failed", files: ["empty.md"] });
    expect(last(chat.said)).toContain("empty.md");
    expect(last(chat.said)).not.toMatch(/nothing ran/);
  });
});

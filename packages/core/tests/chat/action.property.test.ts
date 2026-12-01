import fc from "fast-check";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AskContext, ChatDesk, ChatMessage, Conversation, Event, EventLog, Harness, answerTheChat } from "../../src/index.js";

/** The mutation a plan turn must not survive: the harness is asked to write anyway. */
const WRITES = "a_plan_turn_writes";
const writesAnyway = process.env.SF_FALSIFIER === WRITES;
/** The mutation a quoted action must not survive: a quote that reached no work asks to write. */
const QUOTED = "a_quoted_action_writes";
const quotedWritesAnyway = process.env.SF_FALSIFIER === QUOTED;
/** The mutation an action must not survive: its event is never written. */
const UNRECORDED = "an_action_left_unrecorded";
const drops = process.env.SF_FALSIFIER === UNRECORDED;

const LETTERS = ["a", "b", "c", "k", "1", "2", " ", "?", ".", "\t"] as const;

/** A phrase a person could type, holding no slash: the shape of an ordinary message. */
const phrase = fc.array(fc.constantFrom(...LETTERS), { minLength: 0, maxLength: 20 })
  .map((letters) => letters.join("").trim())
  .filter((text) => !text.startsWith("/"));

/** What a message says about the turn it asks for: whether the harness may write. */
interface Turn {
  text: string;
  unaddressed?: true;
  writes: boolean;
}

/**
 * Every shape a chat message comes in: an ask, an action, an action for the
 * bot by name, an action inside a quote that reached no work, a word that only
 * looks like a command, and a skill turn.
 */
const turns: fc.Arbitrary<Turn> = fc.oneof(
  { weight: 4, arbitrary: phrase.map((text) => ({ text, writes: false })) },
  { weight: 3, arbitrary: phrase.map((text) => ({ text: `/action ${text}`.trim(), writes: true })) },
  { weight: 1, arbitrary: phrase.map((text) => ({ text: `/action@amy_work_bot ${text}`.trim(), writes: true })) },
  { weight: 2, arbitrary: phrase.map((text) => ({ text: `/action ${text}`.trim(), writes: false, unaddressed: true as const })) },
  { weight: 2, arbitrary: fc.constantFrom("/actions x", "//action x", "/ action x", "/Action x").map((text) => ({ text, writes: false })) },
  { weight: 2, arbitrary: phrase.map((text) => ({ text: `/amy-groom ${text}`.trim(), writes: false })) },
);

/** What a turn's run came to, as the three outcomes an action is recorded under. */
const outcome = fc.constantFrom("completed", "failed", "refused");

/** A chat nothing is addressed in: one place, one message, and what was said there. */
function chatOf(): { conversation: Conversation; write: (text: string, unaddressed?: true) => void; said: string[] } {
  const pending: ChatMessage[] = [];
  const said: string[] = [];
  const conversation: Conversation = {
    known: async () => undefined,
    open: async () => ({ id: "x" }),
    post: async () => "x",
    replies: async () => [],
    chat: async () => [...pending],
    settle: async (id) => void pending.splice(pending.findIndex((one) => one.id === id), 1),
    say: async (_place, text) => {
      said.push(text);
      return String(said.length);
    },
    revise: async () => undefined,
  };
  const write = (text: string, unaddressed?: true): void =>
    void pending.push({ id: `m${pending.length}`, at: new Date().toISOString(), author: "op", text, place: "chat", ...(unaddressed ? { unaddressed } : {}) });
  return { conversation, write, said };
}

/**
 * The harness a run is asked through, and every context it was asked with.
 *
 * Under `WRITES` it is asked as a writing turn whatever the message said, and
 * under `QUOTED` whatever reached no work is asked to write: the mutations the
 * property rejects.
 */
function askedAs(asked: AskContext[], quoted: boolean): Harness {
  return {
    name: "claude",
    lendsSkill: true,
    ask: async (_prompt, _cwd, context) => {
      const planted = writesAnyway || (quotedWritesAnyway && quoted);
      asked.push(planted ? { ...context, readOnly: false } : { ...context });
      return { text: "an answer", run: { outcome: "completed" } as never };
    },
  };
}

/** A log that keeps what it was given, and nothing of it under `UNRECORDED`. */
function logOf(): { events: Event[]; log: EventLog } {
  const events: Event[] = [];
  return {
    events,
    log: {
      append: (event) => void (drops && event.kind === "chat.action" ? undefined : events.push(event)),
      read: () => [...events],
    },
  };
}

/** A skill the ladder names and this machine holds, so a skill turn is answered with it. */
function skillOf(): { ladder: Map<string, string | undefined>; directory: string } {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skill-"));
  fs.writeFileSync(path.join(directory, "SKILL.md"), "# amy-groom\n");
  return { ladder: new Map([["amy-groom", directory]]), directory };
}

/** A desk in a directory of its own, and the temp directory to remove after. */
function deskIn(
  conversation: Conversation,
  harnesses: Record<string, Harness>,
  events: EventLog,
  skills?: Map<string, string | undefined>,
): { desk: ChatDesk; directory: string } {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-action-"));
  const desk: ChatDesk = {
    conversation,
    harnesses: new Map(Object.entries(harnesses)),
    cwd: directory,
    log: events,
    runner: { run: async () => ({ ok: false, exitCode: 128, stdout: "", stderr: "not a git repository" }) },
    directory: path.join(directory, "chat"),
    commands: [{ words: ["status"], summary: "what is running" }],
    act: async () => ({ text: "nothing ran" }),
    ...(skills === undefined ? {} : { skills }),
  };
  return { desk, directory };
}

/** A harness whose run came to what the case names, and refused before it when it says so. */
function runAs(kind: string, asked: AskContext[]): Record<string, Harness> {
  if (kind === "refused") return {};
  const harness: Harness = {
    name: "claude",
    ask: async (_prompt, _cwd, context) => {
      asked.push({ ...context });
      if (kind === "failed") return { text: "", run: { outcome: "failed", output: "it would not write" } as never };
      return { text: "changed README.md", run: { outcome: "completed" } as never };
    },
  };
  return { claude: harness };
}

describe("a message that does not start with /action asks for a plan turn (A2)", () => {
  // A desk per case is a temp directory per case: slow beside the whole suite.
  it(WRITES, async () => {
    await fc.assert(
      fc.asyncProperty(turns, async (turn) => {
        const asked: AskContext[] = [];
        const chat = chatOf();
        const skill = skillOf();
        const { events, log } = logOf();
        const { desk, directory } = deskIn(chat.conversation, { claude: askedAs(asked, turn.unaddressed === true) }, log, skill.ladder);
        try {
          chat.write(turn.text, turn.unaddressed);
          await answerTheChat(desk);

          // Whatever the message was, only a well-formed /action asks the harness to write.
          if (turn.writes) expect(asked.some((one) => one.readOnly === false)).toBe(true);
          else expect(asked.every((one) => one.readOnly === true)).toBe(true);
          // One action turn, one line: a message that is no action writes none.
          expect(events.filter((one) => one.kind === "chat.action")).toHaveLength(turn.writes ? 1 : 0);
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
          fs.rmSync(skill.directory, { recursive: true, force: true });
        }
      }),
      // A desk per case means a temp directory per case: slow under the whole suite.
      { numRuns: 25 },
    );
  }, 30_000);

  // The generator's shapes, one by one, so a shape the draw never reached still holds.
  it("reads every shape of message the chat carries", async () => {
    const shapes: { what: string; text: string; unaddressed?: true; asks: number; writes: boolean }[] = [
      { what: "an ask", text: "what is running?", asks: 1, writes: false },
      { what: "an /action", text: "/action add a line to README.md", asks: 1, writes: true },
      { what: "an /action addressed to the bot", text: "/action@amy_work_bot add a line", asks: 1, writes: true },
      { what: "an /action inside a quote that reached no work", text: "/action add a line", unaddressed: true, asks: 1, writes: false },
      { what: "a word that only looks like a command", text: "//action add a line", asks: 1, writes: false },
      { what: "a skill the ladder does not hold", text: "/actions add a line", asks: 0, writes: false },
      { what: "a skill turn", text: "/amy-groom PROJ-1", asks: 1, writes: false },
    ];
    for (const shape of shapes) {
      const asked: AskContext[] = [];
      const chat = chatOf();
      const skill = skillOf();
      const { events, log } = logOf();
      const { desk, directory } = deskIn(chat.conversation, { claude: askedAs(asked, false) }, log, skill.ladder);
      try {
        chat.write(shape.text, shape.unaddressed);
        await answerTheChat(desk);
        expect(asked.length, shape.what).toBe(shape.asks);
        expect(asked.every((one) => one.readOnly === !shape.writes), shape.what).toBe(true);
        expect(events.filter((one) => one.kind === "chat.action").length, shape.what).toBe(shape.writes ? 1 : 0);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
        fs.rmSync(skill.directory, { recursive: true, force: true });
      }
    }
  }, 30_000);
});

describe("an action turn is one event (A5)", () => {
  // The same, one turn at a time.
  it(UNRECORDED, async () => {
    await fc.assert(
      fc.asyncProperty(outcome, async (kind) => {
        const asked: AskContext[] = [];
        const chat = chatOf();
        const { events, log } = logOf();
        const { desk, directory } = deskIn(chat.conversation, runAs(kind, asked), log);
        try {
          chat.write("/action change README.md");
          await answerTheChat(desk);

          // One turn, one line: completed, failed, or refused before it ran.
          expect(events).toHaveLength(1);
          expect(events[0]).toMatchObject({ kind: "chat.action", workId: "chat", detail: { place: directory, outcome: asked.length === 0 ? "refused" : kind } });
          // A turn that answered names the place it ran in (A3); a refused one never ran there.
          if (kind === "completed") expect(chat.said.at(-1)).toContain(directory);
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      }),
      // A desk per case means a temp directory per case: slow under the whole suite.
      { numRuns: 25 },
    );
  }, 30_000);
});

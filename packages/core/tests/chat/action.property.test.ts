import fc from "fast-check";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AskContext, ChatDesk, ChatMessage, Conversation, Event, EventLog, Harness, answerTheChat } from "../../src/index.js";

/** The mutation a plan turn must not survive: the harness is asked to write anyway. */
const WRITES = "a_plan_turn_writes";
const writesAnyway = process.env.SF_FALSIFIER === WRITES;
/** The mutation an action must not survive: its event is never written. */
const UNRECORDED = "an_action_left_unrecorded";
const drops = process.env.SF_FALSIFIER === UNRECORDED;

const LETTERS = ["a", "b", "c", "k", "1", "2", " ", "?", "."] as const;

/** A message that starts with no slash, so it can only be an ask. */
const planMessage = fc.array(fc.constantFrom(...LETTERS), { minLength: 1, maxLength: 24 })
  .map((letters) => letters.join("").replace(/^\/+/, ""))
  .filter((text) => text.trim() !== "");

/** What a turn's run came to, as the three outcomes an action is recorded under. */
const outcome = fc.constantFrom("completed", "failed", "refused");

/** A chat nothing is addressed in: one place, one message, and what was said there. */
function chatOf(): { conversation: Conversation; write: (text: string) => void; said: string[] } {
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
  const write = (text: string): void => void pending.push({ id: `m${pending.length}`, at: new Date().toISOString(), author: "op", text, place: "chat" });
  return { conversation, write, said };
}

/**
 * The harness a run is asked through. Under `WRITES` it is asked as a writing
 * turn whatever the message said, which is the mutation the property rejects.
 */
function askedAs(asked: AskContext[]): Harness {
  return {
    name: "claude",
    ask: async (_prompt, _cwd, context) => {
      asked.push(writesAnyway ? { ...context, readOnly: false } : { ...context });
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

/** A desk in a directory of its own, and the temp directory to remove after. */
function deskIn(conversation: Conversation, harnesses: Record<string, Harness>, events: EventLog): { desk: ChatDesk; directory: string } {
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
      fc.asyncProperty(planMessage, async (text) => {
        const asked: AskContext[] = [];
        const chat = chatOf();
        const { events, log } = logOf();
        const { desk, directory } = deskIn(chat.conversation, { claude: askedAs(asked) }, log);
        try {
          chat.write(text);
          await answerTheChat(desk);

          // The harness was asked, and asked to change nothing.
          expect(asked.length).toBeGreaterThan(0);
          expect(asked.every((one) => one.readOnly === true)).toBe(true);
          // An ask writes nothing, so there is no action turn to record.
          expect(events).toEqual([]);
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      }),
      // A desk per case means a temp directory per case: slow under the whole suite.
      { numRuns: 25 },
    );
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

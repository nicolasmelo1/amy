import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BotApi, TelegramConversation } from "../src/index.js";
import { botApiStandIn, OPERATOR, SOMEBODY_ELSE, TOKEN } from "./stand-in.js";

function conversation(telegram: ReturnType<typeof botApiStandIn>, directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"))) {
  return { amy: new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory }), directory };
}

function callback(telegram: ReturnType<typeof botApiStandIn>, index: number | "send"): string {
  const sent = telegram.calls.filter((call) => call.method === "sendMessage").at(-1)!;
  const keyboard = sent.args.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] };
  return keyboard.inline_keyboard.flat().find((button) => index === "send" ? button.text === "Send" : button.callback_data.endsWith(`:${index}`))!.callback_data;
}

/** The ask as the profile keeps it, read off the disk rather than through a method. */
function askState(directory: string, topic: string, id: string): { messageId: number; selected: number[]; callbacks: string[]; accepted?: { at: string; chosen: string[] }; acknowledged?: boolean } {
  const key = createHash("sha256").update(id).digest("hex").slice(0, 24);
  return JSON.parse(fs.readFileSync(path.join(directory, "asks", topic, `${key}.json`), "utf-8"));
}

describe("Telegram structured asks", () => {
  it("advertises asks and answers an approval through its inline buttons", async () => {
    const telegram = botApiStandIn();
    const { amy } = conversation(telegram);
    expect(amy.asks).toBe(true);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "Decision needed", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });

    telegram.press(callback(telegram, 0), { topic: Number(thread.id) });
    const replies = await amy.replies(thread, since);

    expect(replies).toMatchObject([{ kind: "decision", answer: { ask: "ship", chosen: ["approve"] } }]);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery")).toHaveLength(1);
  });

  it("answers one choice and only answers choices after Send, updating the checked markup", async () => {
    const telegram = botApiStandIn();
    const { amy } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "currency", prompt: "One", form: "choice", answers: ["BRL", "USD"] } });
    telegram.press(callback(telegram, 1), { topic: Number(thread.id) });
    expect((await amy.replies(thread, since))[0]!.answer).toEqual({ ask: "currency", chosen: ["USD"] });

    await amy.post(thread, { text: "", ask: { id: "colours", prompt: "Many", form: "choices", answers: ["red", "blue"] } });
    telegram.press(callback(telegram, 0), { topic: Number(thread.id) });
    expect(await amy.replies(thread, since)).toHaveLength(1);
    const edit = telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!;
    expect(JSON.stringify(edit.args.reply_markup)).toContain("✓ red");
    telegram.press(callback(telegram, 1), { topic: Number(thread.id) });
    telegram.press(callback(telegram, "send"), { topic: Number(thread.id) });

    expect((await amy.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "currency", chosen: ["USD"] }, { ask: "colours", chosen: ["red", "blue"] }]);
  });

  it("sends an ask it cannot put on a keyboard as a plain numbered question: too few, repeated, empty or over-long answers", async () => {
    const telegram = botApiStandIn();
    const { amy } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const malformed = [["BRL"], ["BRL", "BRL"], ["BRL", ""], ["BRL", "x".repeat(65)]];
    for (const [index, answers] of malformed.entries()) {
      await amy.post(thread, { text: "", ask: { id: `bad-${index}`, prompt: "Which currency?", form: "choice", answers } });
    }
    const sent = telegram.calls.filter((call) => call.method === "sendMessage" && String(call.args.text).includes("Which currency?"));
    expect(sent).toHaveLength(malformed.length);
    for (const call of sent) expect(call.args.reply_markup).toBeUndefined();
    expect(String(sent[3]!.args.text)).toContain("1. BRL");
  });

  it("draws a choices keyboard again from what was saved when the first redraw failed", async () => {
    const telegram = botApiStandIn();
    let failNextEdit = true;
    const transport: typeof telegram.transport = async (request) => {
      if (failNextEdit && request.url.endsWith("/editMessageReplyMarkup")) {
        failNextEdit = false;
        return { status: 400, body: new TextEncoder().encode(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: try again" })) };
      }
      return telegram.transport(request);
    };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const amy = new TelegramConversation(new BotApi(TOKEN, { transport, sleep: async () => {} }), { operator: String(OPERATOR), directory });
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "colors", prompt: "Pick", form: "choices", answers: ["red", "blue"] } });
    telegram.press(callback(telegram, 1), { topic: Number(thread.id) });

    await expect(amy.replies(thread, since)).rejects.toThrow(/try again/);
    await expect(amy.replies(thread, since)).resolves.toEqual([]);

    const edits = telegram.calls.filter((call) => call.method === "editMessageReplyMarkup");
    const drawn = edits.at(-1)!.args.reply_markup as { inline_keyboard: { text: string }[][] };
    expect(drawn.inline_keyboard.flat().map((button) => button.text)).toContain("✓ blue");
    // Redelivered, the press was not taken twice: blue is still the one checked.
    expect(drawn.inline_keyboard.flat().map((button) => button.text)).toContain("red");
  });

  it("confirms a redelivered press whose keyboard message is gone, and keeps its answer", async () => {
    const telegram = botApiStandIn();
    let edits = 0;
    const transport: typeof telegram.transport = async (request) => {
      if (request.url.endsWith("/editMessageReplyMarkup")) {
        edits += 1;
        const description = edits === 1 ? "Bad Request: try again" : "Bad Request: message to edit not found";
        return { status: 400, body: new TextEncoder().encode(JSON.stringify({ ok: false, error_code: 400, description })) };
      }
      return telegram.transport(request);
    };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const amy = new TelegramConversation(new BotApi(TOKEN, { transport, sleep: async () => {} }), { operator: String(OPERATOR), directory });
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    telegram.press(callback(telegram, 0), { topic: Number(thread.id) });

    await expect(amy.replies(thread, since)).rejects.toThrow(/try again/);
    await expect(amy.replies(thread, since)).resolves.toMatchObject([{ answer: { ask: "ship", chosen: ["approve"] } }]);
    expect(telegram.pending()).toBe(0);
  });

  it("sends one keyboard when the same ask is posted twice at once, and both posts name it", async () => {
    const telegram = botApiStandIn();
    const { amy } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const ask = { id: "ship", prompt: "Ship it?", form: "approval" as const, answers: ["approve", "reject"] as ["approve", "reject"] };

    const [first, second] = await Promise.all([amy.post(thread, { text: "", ask }), amy.post(thread, { text: "", ask })]);

    expect(first).toBe(second);
    expect(telegram.calls.filter((call) => call.method === "sendMessage" && call.args.reply_markup !== undefined)).toHaveLength(1);
  });

  it("confirms an expired callback after saving its answer", async () => {
    const telegram = botApiStandIn();
    const api = new BotApi(TOKEN, {
      transport: async (request) => request.url.endsWith("/answerCallbackQuery")
        ? { status: 400, body: new TextEncoder().encode(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: query is too old" })) }
        : telegram.transport(request),
      sleep: async () => {},
    });
    const amy = new TelegramConversation(api, { operator: String(OPERATOR), directory: fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-")) });
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship?", form: "approval", answers: ["approve", "reject"] } });
    telegram.press(callback(telegram, 0), { topic: Number(thread.id) });

    await expect(amy.replies(thread, since)).resolves.toMatchObject([{ answer: { ask: "ship", chosen: ["approve"] } }]);
    expect(telegram.pending()).toBe(0);
  });

  it("answers a press Telegram sends without its message, saves the choice once, closes the keyboard, and keeps it after a restart", async () => {
    const telegram = botApiStandIn();
    const { amy, directory } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const approve = callback(telegram, 0);
    const asked = telegram.lastSentIn(Number(thread.id));

    // The captured shape: callback data, no message.
    telegram.press(approve, { bare: true, id: "press-1" });
    expect((await amy.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_id: asked, reply_markup: { inline_keyboard: [] } });
    expect(telegram.pending()).toBe(0);

    // Redelivered until confirmed: read again, the choice is the one already taken.
    telegram.press(approve, { bare: true, id: "press-1" });
    expect(await amy.replies(thread, since)).toHaveLength(1);
    telegram.press(approve, { bare: true, id: "press-2" });
    await amy.replies(thread, since);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");

    expect((await conversation(telegram, directory).amy.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
  });

  it("answers a press without its message that another profile sharing the bot polls for", async () => {
    const telegram = botApiStandIn();
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-bot-"));
    const profile = () => new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory: fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-")), shared });
    const owner = profile();
    const other = profile();
    const thread = await owner.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await owner.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const asked = telegram.lastSentIn(Number(thread.id));
    telegram.press(callback(telegram, 0), { bare: true, id: "press-1" });

    // The profile that is not the question's owner reads the bot's updates and takes the answer for it.
    expect(await other.replies(thread, since)).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_id: asked, reply_markup: { inline_keyboard: [] } });
    expect((await owner.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
  });

  it("refuses a press with no message that names no single live ask of its sender", async () => {
    const telegram = botApiStandIn();
    const { amy } = conversation(telegram);
    const answers = { id: "ship", prompt: "Ship it?", form: "approval" as const, answers: ["approve", "reject"] as ["approve", "reject"] };
    const first = await amy.open("BILL-7", "Total");
    const second = await amy.open("BILL-8", "Other");
    const since = new Date().toISOString();
    await amy.post(first, { text: "", ask: answers });
    const approve = callback(telegram, 0);
    const lastSay = () => telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text as string | undefined;

    // A press from somebody else holding valid button data takes no answer.
    telegram.press(approve, { bare: true, from: SOMEBODY_ELSE });
    expect(await amy.replies(first, since)).toEqual([]);
    expect(lastSay()).toBe("this question is no longer open");

    // Two topics holding the same ask id name no single question.
    await amy.post(second, { text: "", ask: answers });
    telegram.press(approve, { bare: true });
    expect(await amy.replies(first, since)).toEqual([]);
    expect(await amy.replies(second, since)).toEqual([]);
    expect(lastSay()).toBe("this question is no longer open");

    // And neither does a key no live ask holds, even one shaped like a real press.
    telegram.press("amy:000000000000000000000000:0", { bare: true });
    await amy.replies(first, since);
    expect(lastSay()).toBe("this question is no longer open");
    expect(telegram.pending()).toBe(0);
  });

  it("ignores a non-operator press, acknowledges stale asks, and replays an accepted durable answer after restart", async () => {
    const telegram = botApiStandIn();
    const { amy, directory } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship?", form: "approval", answers: ["approve", "reject"] } });
    const approve = callback(telegram, 0);
    telegram.press(approve, { topic: Number(thread.id), from: SOMEBODY_ELSE });
    expect(await amy.replies(thread, since)).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery")).toHaveLength(1);

    telegram.press(approve, { topic: Number(thread.id) });
    expect((await amy.replies(thread, since))[0]!.answer).toEqual({ ask: "ship", chosen: ["approve"] });
    telegram.press(approve, { topic: Number(thread.id) });
    await amy.replies(thread, since);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
    telegram.press("amy:000000000000000000000000:0", { topic: Number(thread.id) });
    await amy.replies(thread, since);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");

    const restarted = conversation(telegram, directory).amy;
    expect((await restarted.replies(thread, since))[0]!.answer).toEqual({ ask: "ship", chosen: ["approve"] });
  });

  it("rejects an explicit callback message without a valid topic instead of recovering by ask key", async () => {
    const telegram = botApiStandIn();
    const { amy, directory } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const data = callback(telegram, 0);
    const before = askState(directory, thread.id, "ship");

    // Telegram's own message shape, carrying no topic amy could place.
    telegram.press(data, { message: { message_id: 4242 } });

    expect(await amy.replies(thread, since)).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup")).toEqual([]);
    expect(askState(directory, thread.id, "ship")).toEqual(before);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
    expect(telegram.pending()).toBe(0);
  });

  it("rejects an explicit callback message without a registered owner instead of recovering by ask key", async () => {
    const telegram = botApiStandIn();
    const { amy, directory } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const data = callback(telegram, 0);
    const before = askState(directory, thread.id, "ship");

    // A topic number no owner file names: the message is placed, its owner is not.
    telegram.press(data, { message: { message_id: 4243, is_topic_message: true, message_thread_id: 999 } });

    expect(await amy.replies(thread, since)).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup")).toEqual([]);
    expect(askState(directory, thread.id, "ship")).toEqual(before);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
    expect(telegram.pending()).toBe(0);
  });

  it("rejects an explicit message that belongs to another ask, whatever its data names", async () => {
    const telegram = botApiStandIn();
    const { amy, directory } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const shipsMessage = telegram.lastSentIn(Number(thread.id))!;
    await amy.post(thread, { text: "", ask: { id: "hold", prompt: "Hold it?", form: "approval", answers: ["approve", "reject"] } });
    const before = askState(directory, thread.id, "hold");

    // The data names the second question; the message is the first question's.
    telegram.press(callback(telegram, 0), { messageId: shipsMessage });

    expect(await amy.replies(thread, since)).toEqual([]);
    expect(askState(directory, thread.id, "hold")).toEqual(before);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup")).toEqual([]);
    expect(telegram.pending()).toBe(0);
  });

  it("persists a message-less callback answer before attempting to close its keyboard", async () => {
    const telegram = botApiStandIn();
    let edits = 0;
    const transport: typeof telegram.transport = async (request) => {
      if (request.url.endsWith("/editMessageReplyMarkup") && ++edits === 1) {
        return { status: 400, body: new TextEncoder().encode(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: try again" })) };
      }
      return telegram.transport(request);
    };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const amy = new TelegramConversation(new BotApi(TOKEN, { transport, sleep: async () => {} }), { operator: String(OPERATOR), directory });
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const asked = telegram.lastSentIn(Number(thread.id));
    telegram.press(callback(telegram, 0), { bare: true, id: "press-1" });

    await expect(amy.replies(thread, since)).rejects.toThrow(/try again/);
    // On disk before the keyboard was touched, and the update is still Telegram's.
    expect(askState(directory, thread.id, "ship").accepted!.chosen).toEqual(["approve"]);
    expect(telegram.pending()).toBe(1);

    const restarted = new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory });
    expect((await restarted.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    expect(telegram.pending()).toBe(0);
    expect(askState(directory, thread.id, "ship").accepted!.chosen).toEqual(["approve"]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_id: asked, reply_markup: { inline_keyboard: [] } });
  });

  it("does not toggle a choice twice when a message-less callback is redelivered", async () => {
    const telegram = botApiStandIn();
    let edits = 0;
    const transport: typeof telegram.transport = async (request) => {
      if (request.url.endsWith("/editMessageReplyMarkup") && ++edits === 1) {
        return { status: 400, body: new TextEncoder().encode(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: try again" })) };
      }
      return telegram.transport(request);
    };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const amy = new TelegramConversation(new BotApi(TOKEN, { transport, sleep: async () => {} }), { operator: String(OPERATOR), directory });
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "colors", prompt: "Pick", form: "choices", answers: ["red", "blue"] } });
    const blue = callback(telegram, 1);
    const send = callback(telegram, "send");

    telegram.press(blue, { bare: true, id: "press-1" });
    await expect(amy.replies(thread, since)).rejects.toThrow(/try again/);
    expect(askState(directory, thread.id, "colors").selected).toEqual([1]);

    // The same callback, sent again: the choice it names is already selected.
    await amy.replies(thread, since);
    expect(askState(directory, thread.id, "colors").selected).toEqual([1]);

    telegram.press(send, { bare: true, id: "press-2" });
    expect((await amy.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "colors", chosen: ["blue"] }]);
    expect(askState(directory, thread.id, "colors").callbacks).toEqual(["press-1", "press-2"]);
  });

  it("rejects a message-less callback belonging to a removed profile", async () => {
    const telegram = botApiStandIn();
    const { amy, directory } = conversation(telegram);
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const before = askState(directory, thread.id, "ship");
    // The profile is gone: its topics own nothing, though their files remain.
    fs.rmSync(path.join(directory, "identity"));
    telegram.press(callback(telegram, 0), { bare: true, id: "press-1" });

    expect(await amy.replies(thread, since)).toEqual([]);
    expect(askState(directory, thread.id, "ship")).toEqual(before);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup")).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
    expect(telegram.pending()).toBe(0);
  });

  it("rejects a message-less callback whose ask key is ambiguous across profiles sharing a bot", async () => {
    const telegram = botApiStandIn();
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-bot-"));
    const profile = () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
      return { amy: new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory, shared }), directory };
    };
    const first = profile();
    const second = profile();
    const one = await first.amy.open("BILL-7", "Total");
    const two = await second.amy.open("BILL-8", "Other");
    const since = new Date().toISOString();
    const ask = { id: "ship", prompt: "Ship it?", form: "approval" as const, answers: ["approve", "reject"] as ["approve", "reject"] };
    await first.amy.post(one, { text: "", ask });
    const data = callback(telegram, 0);
    await second.amy.post(two, { text: "", ask });
    const kept = [askState(first.directory, one.id, "ship"), askState(second.directory, two.id, "ship")];
    telegram.press(data, { bare: true, id: "press-1" });

    // The key names one question in each profile: neither is the press's to answer.
    expect(await first.amy.replies(one, since)).toEqual([]);
    expect(await second.amy.replies(two, since)).toEqual([]);
    expect([askState(first.directory, one.id, "ship"), askState(second.directory, two.id, "ship")]).toEqual(kept);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup")).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
  });

  it("accepts a unique message-less callback polled by a profile belonging to another operator", async () => {
    const telegram = botApiStandIn();
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-bot-"));
    const profile = (operator: number) => new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(operator), directory: fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-")), shared });
    const owner = profile(OPERATOR);
    const reader = profile(SOMEBODY_ELSE);
    const thread = await owner.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await owner.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const asked = telegram.lastSentIn(Number(thread.id));
    telegram.press(callback(telegram, 0), { bare: true, id: "press-1" });

    // The bot's other profile reads the update, and the question's own profile keeps the answer.
    expect(await reader.replies(thread, since)).toEqual([]);
    expect((await owner.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_id: asked, reply_markup: { inline_keyboard: [] } });
  });

  it("resolves a message-less callback when topics are disabled", async () => {
    const telegram = botApiStandIn({ topicsEnabled: false });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const amy = new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory, topics: false });
    const thread = await amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await amy.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const asked = askState(directory, thread.id, "ship").messageId;
    telegram.press(callback(telegram, 0), { bare: true, id: "press-1" });

    expect((await amy.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_id: asked, reply_markup: { inline_keyboard: [] } });
  });

  it("accepts a message-less callback whose key another operator's profile also holds", async () => {
    const telegram = botApiStandIn();
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-bot-"));
    const profile = (operator: number) => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
      return { amy: new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(operator), directory, shared }), directory };
    };
    const ask = { id: "ship", prompt: "Ship it?", form: "approval" as const, answers: ["approve", "reject"] as ["approve", "reject"] };
    const mine = profile(OPERATOR);
    const theirs = profile(SOMEBODY_ELSE);
    const thread = await mine.amy.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await mine.amy.post(thread, { text: "", ask });
    const asked = telegram.lastSentIn(Number(thread.id));
    const data = callback(telegram, 0);
    // Another chat's profile asks the same question: the sender's own is still the one its press names.
    const theirThread = await theirs.amy.open("BILL-8", "Other");
    await theirs.amy.post(theirThread, { text: "", ask });
    const theirsBefore = askState(theirs.directory, theirThread.id, "ship");
    telegram.press(data, { bare: true, id: "press-1" });

    expect((await mine.amy.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    expect(askState(theirs.directory, theirThread.id, "ship")).toEqual(theirsBefore);
    expect(telegram.calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_id: asked, reply_markup: { inline_keyboard: [] } });
  });

  it("acknowledges an accepted message-less ask in the owner's topic when polled by a topicless profile", async () => {
    const telegram = botApiStandIn();
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-bot-"));
    const ownerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const pollerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const bot = (directory: string, topics?: boolean) => new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory, shared, ...(topics === undefined ? {} : { topics }) });
    const owner = bot(ownerDirectory);
    const poller = bot(pollerDirectory, false);
    const thread = await owner.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await owner.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const data = callback(telegram, 0);
    telegram.press(data, { topic: Number(thread.id), id: "press-1" });
    expect((await owner.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    const accepted = askState(ownerDirectory, thread.id, "ship").accepted;

    // The same question pushed again, without its message, by the profile polling the bot without topics.
    const pollerThread = await poller.open("BILL-8", "Other");
    telegram.press(data, { bare: true, id: "press-2" });

    expect(await poller.replies(pollerThread, since)).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "sendMessage").at(-1)!.args).toEqual({ chat_id: OPERATOR, message_thread_id: Number(thread.id), text: "Amy already took ship: approve." });
    expect(askState(ownerDirectory, thread.id, "ship").accepted).toEqual(accepted);
    expect(askState(ownerDirectory, thread.id, "ship").acknowledged).toBe(true);
    expect(telegram.calls.filter((call) => call.method === "sendMessage" && String(call.args.text).startsWith("Amy already took"))).toHaveLength(1);
    expect(telegram.pending()).toBe(0);

    // The loop is not left holding the batch: whatever comes next is read and confirmed too.
    telegram.press("amy:000000000000000000000000:0", { bare: true, id: "press-3" });
    expect(await poller.replies(pollerThread, since)).toEqual([]);
    expect(telegram.pending()).toBe(0);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
  });

  it("acknowledges an accepted message-less topicless ask when polled by a topical profile", async () => {
    const telegram = botApiStandIn();
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-bot-"));
    const ownerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const pollerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "amy-telegram-asks-"));
    const bot = (directory: string, topics?: boolean) => new TelegramConversation(new BotApi(TOKEN, { transport: telegram.transport, sleep: async () => {} }), { operator: String(OPERATOR), directory, shared, ...(topics === undefined ? {} : { topics }) });
    const owner = bot(ownerDirectory, false);
    const poller = bot(pollerDirectory);
    const thread = await owner.open("BILL-7", "Total");
    const since = new Date().toISOString();
    await owner.post(thread, { text: "", ask: { id: "ship", prompt: "Ship it?", form: "approval", answers: ["approve", "reject"] } });
    const data = callback(telegram, 0);
    telegram.press(data, { bare: true, id: "press-1" });
    expect((await owner.replies(thread, since)).map((reply) => reply.answer)).toEqual([{ ask: "ship", chosen: ["approve"] }]);
    const accepted = askState(ownerDirectory, thread.id, "ship").accepted;

    // A profile with topics polls now, and the question it pushes belongs to a chat without them.
    const pollerThread = await poller.open("BILL-8", "Other");
    telegram.press(data, { bare: true, id: "press-2" });

    expect(await poller.replies(pollerThread, since)).toEqual([]);
    expect(telegram.calls.filter((call) => call.method === "sendMessage").at(-1)!.args).toEqual({ chat_id: OPERATOR, text: "Amy already took ship: approve." });
    expect(askState(ownerDirectory, thread.id, "ship").accepted).toEqual(accepted);
    expect(askState(ownerDirectory, thread.id, "ship").acknowledged).toBe(true);
    expect(telegram.calls.filter((call) => call.method === "sendMessage" && String(call.args.text).startsWith("Amy already took"))).toHaveLength(1);
    expect(telegram.pending()).toBe(0);

    // The loop is not left holding the batch: whatever comes next is read and confirmed too.
    telegram.press("amy:000000000000000000000000:0", { bare: true, id: "press-3" });
    expect(await poller.replies(pollerThread, since)).toEqual([]);
    expect(telegram.pending()).toBe(0);
    expect(telegram.calls.filter((call) => call.method === "answerCallbackQuery").at(-1)!.args.text).toBe("this question is no longer open");
  });
});

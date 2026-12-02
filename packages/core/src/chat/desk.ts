import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AgentRun } from "../agent-run.js";
import { Budget } from "../ports/Budget.js";
import { ChatMessage, Conversation } from "../ports/Conversation.js";
import { CommandRunner } from "../ports/CommandRunner.js";
import { EventLog } from "../ports/EventLog.js";
import { Harness, HarnessReply } from "../ports/Harness.js";
import { Asked, ChatCommandSpec, commandsIn, refusedCommands } from "./commands.js";
import { ChatProgress } from "./progress.js";
import { takeLock } from "../process-lock.js";
import { Kept, Transcripts } from "./transcript.js";
import { writeAtomically } from "../atomic-file.js";

/** What `/action` hands the host to run: the commands, the blocks beside them, and where to say how it goes. */
export interface ChatAction {
  readonly asked: Asked;
  readonly place: string;
  readonly progress: ChatProgress;
  /** Which chat the action was asked in, so a promise to answer there later is kept in that chat. */
  readonly source?: string;
  /**
   * Said by the host the moment something with an effect is about to run.
   * A turn that fails before it is asked again; one that fails after is
   * never run twice.
   */
  readonly running: () => void;
}

/** What running them came to: what to say, and what to do once it is said. */
export interface ChatActOutcome {
  readonly text: string;
  /** Runs after the answer is said: a restart exits to its supervisor only then. */
  readonly after?: () => Promise<void>;
}

/** Everything one pass over the chat needs from the host. */
export interface ChatDesk {
  readonly conversation: Conversation;
  /** The harnesses `/harness` chooses among, by name; the first answers by default. */
  readonly harnesses: ReadonlyMap<string, Harness>;
  /** Where a turn's harness reads from. Nothing there is changed. */
  readonly cwd: string;
  /**
   * Where an action turn is recorded: one `chat.action` event each (S10),
   * whatever the run came to.
   */
  readonly log: EventLog;

  /** Asks an action's place what changed there, when it is a repository. */
  readonly runner: CommandRunner;
  /** Where conversations and claims are kept. */
  readonly directory: string;
  /** The fixed list of commands an answer may name (S12, S13). */
  readonly commands: readonly ChatCommandSpec[];
  /** Runs the commands a `/action` turn's answer named, all of them on the list. */
  act(action: ChatAction): Promise<ChatActOutcome>;
  /** What did not mount, when the workflow did not: said with every answer (S29). */
  readonly mountProblem?: string;
  /** What this amy is, for the harness to read before the conversation. */
  readonly about?: string;
  /**
   * The skills a message may start with, by the name it writes after a slash,
   * and the directory each is installed in. A name with no directory is on the
   * ladder but gone: the turn is refused, naming `amy skills`.
   *
   * Which skills these are is the `skills` ladder's `chat` step, and nothing
   * else names them; without it a slash is just a character in a question.
   */
  readonly skills?: ReadonlyMap<string, string | undefined>;
  /**
   * Where the chat's agent runs are counted, when the person asked for them
   * to be. Unset, a conversation is a conversation: it is not held to the
   * ceilings and its runs are not in the ledger the work is admitted against.
   */
  readonly spend?: { readonly budget: Budget; readonly log: EventLog };
  readonly now?: () => Date;
}

/** A claim older than this was left by a process that died mid-turn, and is taken over. */
const ABANDONED_CLAIM_MS = 10 * 60 * 1000;

/**
 * Answers every message the chat holds that reached no work, oldest first,
 * and settles each (S10, S11).
 *
 * A message is an ask: the harness runs read-only, enforced by its own
 * sandbox or refused (S9), and nothing it names runs. A message starting
 * with `/action` is the green flag for that one turn: the amy commands its
 * answer names run, every one of them on the fixed list or none of them.
 * That turn also asks its harness to write, and is recorded as one
 * `chat.action` event naming where it ran and what it changed (S8, S10).
 * `/new` starts another conversation in a chat without threads, and
 * `/harness` switches the one answering mid-conversation (S21).
 *
 * A conversation is held while its turns are answered, in order, and each
 * message is claimed, so two loops reading one chat never answer one place at
 * once nor one message twice; a claim is renewed for as long as its turn runs.
 * Claims and conversations are keyed by the conversation's source, so two
 * bots or channels never share either. What to do after an answer is said — a
 * restart's exit — ends the pass and is handed back, so nothing after it can
 * lose it.
 */
export async function answerTheChat(desk: ChatDesk): Promise<{ answered: number; after: (() => Promise<void>)[] }> {
  const conversation = desk.conversation;
  if (!conversation.chat || !conversation.settle || !conversation.say) return { answered: 0, after: [] };
  const source = conversation.source ?? "";
  const transcripts = new Transcripts(path.join(desk.directory, "sources", createHash("sha256").update(source).digest("hex").slice(0, 16)));
  let answered = 0;
  const blocked = new Set<string>();
  // The inbox's order is the operator's order across conversations. Holding a
  // place for one turn retains its transcript safety without moving a later
  // message ahead of an earlier stop or restart in another place.
  for (const message of await conversation.chat()) {
    if (blocked.has(message.place)) continue;
    const held = hold(desk, `${source}|place:${message.place}`);
    // Another loop is answering here: its turn reads and saves the transcript, so this place waits.
    if (!held) {
      blocked.add(message.place);
      continue;
    }
    try {
      const settled = await answerClaimed(desk, transcripts, message, `${source}|${message.id}`);
      if (!settled) continue;
      answered += 1;
      if (settled.after) return { answered, after: [settled.after] };
    } finally {
      held.release();
    }
  }
  return { answered, after: [] };
}

/**
 * One message, claimed, answered and settled; nothing when another loop has
 * it. A turn that fails lets go of a message nothing ran for, so it is asked
 * again next pass ahead of later ones, and settles one whose commands ran, so
 * a retry never runs them twice.
 */
async function answerClaimed(desk: ChatDesk, transcripts: Transcripts, message: ChatMessage, id: string): Promise<{ after?: () => Promise<void> } | undefined> {
  // Answered before, by this loop or another reading the same source: a copy is settled, never run again.
  if (fs.existsSync(doneFile(desk.directory, id))) {
    await desk.conversation.settle!(message.id);
    return undefined;
  }
  const claimed = hold(desk, id);
  if (!claimed) return undefined;
  // An action this place already ran, or began and never recorded, is answered from disk: it is never asked again.
  const remembered = rememberedAction(desk.directory, id);
  if (remembered) {
    try {
      return await resumeAction(desk, transcripts, message, remembered, id);
    } finally {
      claimed.stop();
    }
  }
  const turn: Turn = { acted: false, persist: () => done(desk.directory, id) };
  let outcome: ChatActOutcome | Stayed | undefined;
  try {
    outcome = await answerOne(desk, transcripts, message, turn, id);
  } catch (error) {
    if (!turn.acted) {
      claimed.release();
      throw error;
    }
    done(desk.directory, id);
    // What ran stays done; a restart or a stop it asked for still happens, though the answer was not said.
    // Settlement is transport bookkeeping: its failure must not erase an
    // accepted lifecycle handoff, which is already durable in the done file.
    if (turn.after) {
      try {
        await desk.conversation.settle!(message.id);
      } catch {
        // The next pass settles the durable done message.
      }
      return { after: turn.after };
    }
    await desk.conversation.settle!(message.id);
    throw error;
  } finally {
    claimed.stop();
  }
  // Nothing ran and nothing is decided: the message keeps its place in the inbox for the next pass.
  if (outcome instanceof Stayed) {
    claimed.release();
    return undefined;
  }
  done(desk.directory, id);
  return await settled(desk, message, outcome);
}

/** The message is settled once its turn is done, and what the turn asked to do after it owns the pass. */
async function settled(desk: ChatDesk, message: ChatMessage, outcome: ChatActOutcome | undefined): Promise<{ after?: () => Promise<void> }> {
  if (outcome !== undefined && outcome.after) {
    try {
      await desk.conversation.settle!(message.id);
    } catch {
      // The after callback still owns the accepted restart or stop.
    }
    return { after: outcome.after };
  }
  await desk.conversation.settle!(message.id);
  return {};
}

/** What one turn did before anything could fail: whether its commands ran, and what they asked to do after. */
interface Turn {
  acted: boolean;
  after?: () => Promise<void>;
  /** Records the message as done, for good: called the moment anything with an effect runs. */
  persist?: () => void;
}

/** Marks a message answered for good: a later copy of it, or a reader whose claim expired, finds it done. */
function done(directory: string, id: string): void {
  const file = doneFile(directory, id);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, "", { mode: 0o600 });
}

function doneFile(directory: string, id: string): string {
  return path.join(directory, "done", createHash("sha256").update(id).digest("hex").slice(0, 32));
}

/** A claim taken and kept fresh until its turn ends, or nothing when another loop holds it. */
function hold(desk: ChatDesk, id: string): { stop(): void; release(): void } | undefined {
  const file = claimFile(desk.directory, id);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // A claim is a lease: a loop that died mid-turn, or stopped renewing, is taken over.
  const claim = takeLock(file, { leaseMs: ABANDONED_CLAIM_MS, now: () => (desk.now?.() ?? new Date()).getTime() });
  if (!claim) return undefined;
  const renew = setInterval(() => {
    try {
      // Only its own: a claim another loop took over is never kept alive from here.
      claim.renew();
    } catch {
      // Released meanwhile: nothing left to renew.
    }
  }, ABANDONED_CLAIM_MS / 4);
  renew.unref?.();
  return {
    stop: () => clearInterval(renew),
    release: () => {
      clearInterval(renew);
      try {
        claim.release();
      } catch {
        // Already gone.
      }
    },
  };
}

async function answerOne(desk: ChatDesk, transcripts: Transcripts, message: ChatMessage, turn: Turn, id: string): Promise<ChatActOutcome | Stayed | undefined> {
  const say = (text: string) => desk.conversation.say!(message.place, text);
  // A quote that reached no work is an ask, whatever it starts with: it starts nothing and switches nothing.
  const command = message.unaddressed ? { rest: message.text } : leadingCommand(message.text);
  if (command.name === "new") return void await startAnother(transcripts, message, say);
  const kept = transcripts.current(message.place);
  if (command.name === "harness") return void await switchHarness(desk, transcripts, kept, command.rest.trim(), say);

  const at = stamp(desk);
  // The skill this turn is answered with, when the message starts with one on
  // the chat's ladder or the thread was started with one (S11, S12).
  const lent = lentTurn(desk, transcripts, message, command, kept);
  const where: Answered = { transcripts, kept, message, at, id, say };
  // Only `/action` lets the harness write (S1, S8): a skill turn acts on amy
  // through the commands its answer names, and still changes no file.
  const writes = command.name === "action";
  // An action the audit already holds is said again, not run again: what decided it is not asked twice (A5).
  if (writes) {
    const audited = loggedAction(desk, where.id);
    if (audited.state === "outcome") return void await recordSaid(desk, where, audited.outcome);
    // An audit nobody can consult decides nothing, so nothing runs: the turn waits rather than act unaudited.
    if (audited.state === "unreadable") return await stayedUnaudited(where, audited.why);
  }
  // A turn refused before its harness is asked is still one action turn, and one line (A5).
  if (lent !== undefined && "refused" in lent) {
    const read = writes ? await snapshotOf(desk.runner, desk.cwd) : undefined;
    const changed = unchanged(read);
    recordAction(desk, where.id, writes, { harness: "none", outcome: "refused" }, changed);
    return await refusedAction(desk, where, { writes, outcome: "refused", refused: lent.refused, changed });
  }
  return await turningPoint(desk, where, command, lent, writes, turn);
}

/** Where a turn is answered: the conversation it belongs to, the message, and how to say what came of it. */
interface Answered {
  transcripts: Transcripts;
  kept: Kept;
  message: ChatMessage;
  at: string;
  id: string;
  say: (text: string) => Promise<string>;
}

/** The turn itself: the harness asked, the one event it owes, and the answer it is given. */
async function turningPoint(
  desk: ChatDesk,
  where: Answered,
  command: { name?: "new" | "harness" | "action"; rest: string },
  lent: { name: string; path: string; text: string } | undefined,
  writes: boolean,
  turn: Turn,
): Promise<ChatActOutcome | undefined> {
  const action = command.name === "action" || lent !== undefined;
  const before = writes ? await snapshotOf(desk.runner, desk.cwd) : undefined;
  const progress = new ChatProgress(desk.conversation, where.message.place);
  const text = askedAbout(command, lent, where.message);
  const got = await answerTurn(desk, where.kept, text, { action, writes }, progress, lent,
    before === undefined ? undefined : (name) => startAction(desk, where.id, name, before));
  // One event whatever became of it, and the place its answer names (S10).
  const changed = writes ? await differences(desk.runner, desk.cwd, before) : undefined;
  recordAction(desk, where.id, writes, got, changed);
  if (got.refused !== undefined) return await refusedAction(desk, where, { writes, outcome: got.outcome, refused: got.refused, changed });

  const reply = writes && changed !== undefined ? `${got.text!.trim()}\n\n${placeSaid(desk.cwd, changed)}` : got.text!;
  const { said, outcome } = await carriedOut(desk, reply, action, where.message.place, progress, turn);
  const answer = quotedAnswer(where.message, said);
  const record = () => {
    where.kept.turns.push({ at: where.at, who: "person", text: where.message.text }, { at: stamp(desk), who: "amy", text: answer });
    where.transcripts.save(where.kept);
    // On disk once it landed: a later pass says this answer rather than adding this action to the thread twice.
    if (writes) endedAction(desk, where.id, answer, got.outcome, true);
  };
  // On disk before it is said: a later pass says this answer rather than asking the harness again.
  if (writes) endedAction(desk, where.id, answer, got.outcome, false);
  // What ran is the conversation's even if saying so fails; a turn nothing ran in is kept only once said, so a retry is not doubled.
  if (turn.acted) record();
  await where.say(`${mountWarning(desk)}${answer}`);
  if (!turn.acted) record();
  return outcome;
}

/** What this turn asks about: the skill's own text, the action's words, or the message itself. */
function askedAbout(
  command: { name?: "new" | "harness" | "action"; rest: string },
  lent: { text: string } | undefined,
  message: ChatMessage,
): string {
  if (lent !== undefined) return lent.text;
  return command.name === "action" ? command.rest.trim() : message.text;
}

/** A turn with no answer: its line on disk, and the refusal said in full with what it left. */
async function refusedAction(
  desk: ChatDesk,
  where: Answered,
  says: { writes: boolean; outcome: TurnAnswer["outcome"]; refused: string; changed?: Changed },
): Promise<undefined> {
  const left = says.writes && says.changed !== undefined ? stoppedSaid(says.changed) : "";
  const said = `${mountWarning(desk)}${says.refused}${left}`;
  if (says.writes) endedAction(desk, where.id, said, says.outcome);
  return await refusalSaid(where.transcripts, where.kept, where.message, where.at, where.say, said);
}

function stamp(desk: ChatDesk): string {
  return (desk.now?.() ?? new Date()).toISOString();
}

/** A mount that did not come up, said with every answer (S29); nothing otherwise. */
function mountWarning(desk: ChatDesk): string {
  return desk.mountProblem ? `⚠️ The workflow did not mount, so only the chat is running: ${desk.mountProblem}\n\n` : "";
}

/** What the person reads: a quote that reached no work was answered as a question, and says so. */
function quotedAnswer(message: ChatMessage, said: string): string {
  return message.unaddressed
    ? `That quoted message is not one I filed under a work, so I do not know which work it is about; answered as a question.\n\n${said}`
    : said;
}

/** A turn the harness would not answer is said, and stays part of the conversation. */
async function refusalSaid(transcripts: Transcripts, kept: Kept, message: ChatMessage, at: string, say: (text: string) => Promise<string>, refused: string): Promise<undefined> {
  await say(refused);
  // Kept too, so a harness switched to after a refusal is given the question it refused.
  kept.turns.push({ at, who: "person", text: message.text }, { at, who: "amy", text: refused });
  transcripts.save(kept);
  return undefined;
}

/**
 * The skill this turn is answered with, kept for the thread, or why it cannot
 * be: the caller says the refusal, so an action it refused is still recorded.
 */
function lentTurn(
  desk: ChatDesk,
  transcripts: Transcripts,
  message: ChatMessage,
  command: { name?: "new" | "harness" | "action"; rest: string },
  kept: Kept,
): { name: string; path: string; text: string } | { refused: string } | undefined {
  const lent = skillFor(desk, message, command, kept);
  if (lent && "refused" in lent) return lent;
  // A thread started with a skill keeps it: the next message is answered with it lent too.
  if (lent && kept.skill !== lent.name) {
    kept.skill = lent.name;
    transcripts.save(kept);
  }
  return lent;
}

/** The skill one turn is answered with, or why it cannot be. */
function skillFor(
  desk: ChatDesk,
  message: ChatMessage,
  command: { name?: "new" | "harness" | "action"; rest: string },
  kept: Kept,
): { name: string; path: string; text: string } | { refused: string } | undefined {
  if (message.unaddressed) return undefined;
  // A skill named on this message wins over the thread's: `/new` and `/harness`
  // were already read, and anything else after a slash is a skill or nothing.
  const started = command.name === undefined ? skillIn(message.text) : undefined;
  if (started) return startedSkill(desk.skills, started, message);
  return keptSkill(desk.skills, kept, command, message);
}

/** A skill the message itself starts with, when the ladder exists and holds it. */
function startedSkill(
  ladder: ReadonlyMap<string, string | undefined> | undefined,
  started: { skill: string; rest: string },
  message: ChatMessage,
): { name: string; path: string; text: string } | { refused: string } | undefined {
  if (!ladder || ladder.size === 0) return undefined;
  if (!ladder.has(started.skill)) {
    return { refused: `No skill named \`/${started.skill}\` is on this chat's ladder. The skills it names: ${ladderNames(ladder)}.` };
  }
  const path = ladder.get(started.skill);
  if (!held(path)) return { refused: gone(started.skill) };
  return { name: started.skill, path, text: started.rest.trim() || message.text };
}

/** The skill the thread was started with, when this message says nothing else. */
function keptSkill(
  ladder: ReadonlyMap<string, string | undefined> | undefined,
  kept: Kept,
  command: { name?: "new" | "harness" | "action"; rest: string },
  message: ChatMessage,
): { name: string; path: string; text: string } | { refused: string } | undefined {
  if (kept.skill === undefined) return undefined;
  if (!ladder?.has(kept.skill)) {
    return { refused: `This conversation started with \`/${kept.skill}\`, which this chat's ladder no longer names, so nothing ran. \`/new\` starts another.` };
  }
  const path = ladder.get(kept.skill);
  if (!held(path)) return { refused: gone(kept.skill) };
  return { name: kept.skill, path, text: command.name === "action" ? command.rest.trim() : message.text };
}

/**
 * Whether a skill's directory still holds its SKILL.md, read at the turn.
 *
 * The table is read once a pass, so a turn queued behind one whose commands
 * removed the skill would otherwise be lent a directory that is gone, and a
 * harness that cannot lend it would act without the method.
 */
function held(directory: string | undefined): directory is string {
  return directory !== undefined && fs.existsSync(path.join(directory, "SKILL.md"));
}

/** A skill the ladder names but this machine does not hold. */
function gone(skill: string): string {
  return `\`/${skill}\` is on this chat's ladder, but it is not installed here: nothing ran. Run \`amy skills\`, and it answers next time.`;
}

function ladderNames(ladder: ReadonlyMap<string, string | undefined>): string {
  return [...ladder.keys()].map((name) => `/${name}`).join(", ");
}

/** What one turn's harness made of it: who was asked, how it went, and its answer or why there is none. */
interface TurnAnswer {
  /** The harness that was asked, when one was. */
  readonly harness?: string;
  /** `completed` for an answer, `failed` for a run that did not finish one, `refused` for none made. */
  readonly outcome: "completed" | "failed" | "refused";
  readonly text?: string;
  readonly refused?: string;
}

/**
 * The harness's answer to one turn, asked to write only when the message said
 * `/action` (S1, S8), or why there is none.
 */
async function answerTurn(
  desk: ChatDesk,
  kept: Kept,
  text: string,
  turn: { action: boolean; writes: boolean },
  progress: ChatProgress,
  skill?: { name: string; path: string },
  beforeAsk?: (harness: string) => void,
): Promise<TurnAnswer> {
  const chosen = harnessFor(desk, kept);
  if ("refused" in chosen) return { outcome: "refused", refused: chosen.refused };
  const { name, harness } = chosen;
  const refused = skillRefusal(desk, name, harness, skill);
  if (refused !== undefined) return { harness: name, outcome: "refused", refused };
  await progress.line(`${turn.writes ? "Acting" : "Thinking"} with ${name}…`);
  try {
    // What the place held, and that this turn began, are on disk before the harness can touch either.
    beforeAsk?.(name);
    const reply = await harness.ask(promptFor(desk, kept, text, turn, skill), desk.cwd, {
      readOnly: !turn.writes,
      step: "chat",
      ...(skill ? { skill: { name: skill.name, path: skill.path } } : {}),
    });
    if (desk.spend && reply.run) charge(desk.spend.log, reply.run, desk.now?.() ?? new Date());
    return answerIn(reply, name, [...desk.harnesses.keys()], turn.writes);
  } catch (error) {
    return unanswered(desk, name, turn, error);
  }
}

/**
 * Why a harness cannot be handed the skill this turn is addressed to, when it
 * cannot: a skill turn run bare would act without the method it was addressed to.
 */
function skillRefusal(desk: ChatDesk, name: string, harness: Harness, skill: { name: string } | undefined): string | undefined {
  if (!skill || harness.lendsSkill === true) return undefined;
  const other = [...desk.harnesses].find(([other, one]) => other !== name && one.lendsSkill === true)?.[0];
  return `${name} cannot be handed a skill, so nothing ran: a skill turn on it would act without the method.${other ? `\nAnother can: /harness ${other}` : ""}`;
}

/** A harness that could not answer at all: a failed turn, saying what it said and who else could. */
function unanswered(desk: ChatDesk, name: string, turn: { writes: boolean }, error: unknown): TurnAnswer {
  const another = [...desk.harnesses.keys()].find((one) => one !== name);
  // A turn that was meant to write may have written before it stopped: only a read-only one ran nothing.
  const how = turn.writes ? "finish this turn" : "answer read-only, so nothing ran";
  return { harness: name, outcome: "failed", refused: `${name} could not ${how}: ${messageOf(error)}${another ? `\nAnother can: /harness ${another}` : ""}` };
}

/** The one `chat.action` event an action turn writes, whatever became of it (S10). */
function recordAction(desk: ChatDesk, id: string, writes: boolean, answer: TurnAnswer, changed: Changed | undefined): void {
  if (!writes) return;
  logAction(desk, id, answer.harness ?? "none", answer.outcome, changed);
}

/**
 * One line per action, however many passes read the journal: the action's own
 * name is what the log is asked for before it is written again, so a pass that
 * died after writing it leaves one line and not two.
 */
function logAction(desk: ChatDesk, id: string, harness: string, outcome: string, changed: Changed | undefined): void {
  const action = actionKey(id);
  let logged: boolean;
  try {
    logged = desk.log.read().some((event) => event.kind === "chat.action" && event.detail?.action === action);
  } catch {
    // A log that cannot be asked whether the line is already there gets no second one: an audit may fall short, never double.
    return;
  }
  if (logged) return;
  desk.log.append({ at: stamp(desk), kind: "chat.action", workId: "chat", detail: { action, ...detailOf(harness, desk.cwd, outcome, changed) } });
}

/**
 * What the audit says about one action: the outcome it already holds, that it
 * holds none, or that nobody can say. An audit nobody can read is not an audit
 * with no line — the difference is whether the action may run at all.
 */
type Audited = { state: "outcome"; outcome: string } | { state: "none" } | { state: "unreadable"; why: string };

function loggedAction(desk: ChatDesk, id: string): Audited {
  const action = actionKey(id);
  try {
    const line = desk.log.read().find((event) => event.kind === "chat.action" && event.detail?.action === action);
    if (line === undefined) return { state: "none" };
    return { state: "outcome", outcome: String(line.detail?.outcome) };
  } catch (error) {
    return { state: "unreadable", why: messageOf(error) };
  }
}

/** A turn that neither ran nor was settled: what could not be decided this pass, and stays for the next one. */
class Stayed {
  readonly stayed = true;
}

const STAYED = new Stayed();

/** An action the audit cannot be asked about is said, not run: its message stays queued for a pass that can read the log. */
async function stayedUnaudited(where: Answered, why: string): Promise<Stayed> {
  await where.say(`The audit cannot be read (${why}), so this action was not run. It stays queued for another pass.`);
  return STAYED;
}

/** An action decided before this pass: said as what the log holds, kept in the thread once, and never run. */
async function recordSaid(desk: ChatDesk, where: Answered, outcome: string): Promise<void> {
  const answer = outcome === "refused"
    ? "This action was refused when it was first asked, so nothing ran for it."
    : `This action was already recorded as ${outcome}, and it is not run again.`;
  // The journal it was kept in is gone or unreadable, so the answer's own words are all this pass can match on.
  if (!where.kept.turns.some((one) => one.who === "amy" && one.text === answer)) {
    where.kept.turns.push({ at: where.at, who: "person", text: where.message.text }, { at: stamp(desk), who: "amy", text: answer });
    where.transcripts.save(where.kept);
  }
  await where.say(answer);
  done(desk.directory, where.id);
  await desk.conversation.settle!(where.message.id);
}

/** What the log says about one action: the audit a reader has once the answer is gone. */
function detailOf(harness: string, place: string, outcome: string, changed: Changed | undefined): Record<string, unknown> {
  const known = changed ?? { repository: "unknown" as const, unread: "the place was not read" };
  return {
    harness, place, outcome,
    repository: known.repository,
    ...(known.files === undefined ? {} : { files: [...known.files] }),
    ...(known.unread === undefined ? {} : { unread: known.unread }),
  };
}

/** What a place held when it was read: whether git answers there, at what commit, and what its tree shows. */
interface Place {
  readonly repository: "yes" | "no" | "unknown";
  readonly unread?: string;
  readonly head?: string;
  readonly shown: readonly (readonly [string, string])[];
}

/** What one action left in its place: the files it changed, and the ones its own commits touched. */
interface Changed {
  readonly repository: "yes" | "no" | "unknown";
  readonly files?: readonly string[];
  readonly committed?: readonly string[];
  readonly unread?: string;
}

/** What git said, or why it could not be asked: a place that is no repository is not a failed reading. */
async function askGit(runner: CommandRunner, place: string, args: readonly string[]): Promise<{ ok: boolean; stdout: string; unread?: string }> {
  try {
    const result = await runner.run("git", [...args], { cwd: place });
    if (result.ok) return { ok: true, stdout: result.stdout };
    // The place answered, and what it answered is that it holds no repository.
    if (/not a git repository/i.test(result.stderr)) return { ok: false, stdout: "" };
    const said = result.stderr.trim().split("\n").at(-1) ?? `git answered ${result.exitCode}`;
    return { ok: false, stdout: "", unread: said };
  } catch (error) {
    return { ok: false, stdout: "", unread: messageOf(error) };
  }
}

/** What a place holds now, read before a turn so the turn is credited with its own changes only. */
async function snapshotOf(runner: CommandRunner, place: string): Promise<Place> {
  // Every untracked file by name, not the directory holding it: the audit names files.
  const status = await askGit(runner, place, ["status", "--porcelain", "-uall"]);
  if (!status.ok) return status.unread === undefined ? { repository: "no", shown: [] } : { repository: "unknown", unread: status.unread, shown: [] };
  const head = await askGit(runner, place, ["rev-parse", "HEAD"]);
  // Read by what the files hold, not by how git labels them: a line that does not change can hide one that did.
  const shown = status.stdout.split("\n").flatMap(shownPath).map((one) => [one, fingerprintOf(place, one)] as const);
  return { repository: "yes", ...(head.ok ? { head: head.stdout.trim() } : {}), shown };
}

/** What an action left in its place, read against what the place held when the turn started. */
async function differences(runner: CommandRunner, place: string, before: Place | undefined): Promise<Changed> {
  if (before === undefined) return { repository: "unknown", unread: "the place was not read before the turn" };
  if (before.repository !== "yes") return { repository: before.repository, ...(before.unread === undefined ? {} : { unread: before.unread }) };
  const after = await snapshotOf(runner, place);
  if (after.repository !== "yes") return { repository: "unknown", ...(after.unread === undefined ? {} : { unread: after.unread }) };
  const working = touched(after.shown, before.shown);
  const committed = await committedBetween(runner, place, before.head, after.head);
  const files = [...new Set([...working, ...(committed.paths ?? [])])];
  return { repository: "yes", files, committed: committed.paths ?? [], ...(committed.unread === undefined ? {} : { unread: committed.unread }) };
}

/** A turn nothing was attempted in: what its place held is the whole of what changed, and none of it is the turn's. */
function unchanged(before: Place | undefined): Changed {
  const place: Place = before ?? { repository: "unknown", unread: "the place was not read", shown: [] };
  return { repository: place.repository, files: [], ...(place.unread === undefined ? {} : { unread: place.unread }) };
}

/**
 * The paths whose file is not what it was before, and none of those that are.
 *
 * What a file holds is compared, not what git calls it: a file that was already
 * dirty keeps the same status line when it changes again, and a file put back
 * the way the commit holds it loses its line though the turn changed it.
 */
function touched(after: readonly (readonly [string, string])[], before: readonly (readonly [string, string])[]): string[] {
  const held = new Map(before);
  const now = new Map(after);
  return [...new Set([...held.keys(), ...now.keys()])].filter((one) => held.get(one) !== now.get(one));
}

/** What one file holds, as one line: a directory by its entries, a file by its bytes, and nothing at all by `absent`. */
function fingerprintOf(place: string, name: string): string {
  try {
    const full = path.join(place, name);
    if (fs.statSync(full).isDirectory()) return `directory:${fs.readdirSync(full).sort().join(",")}`;
    return createHash("sha256").update(fs.readFileSync(full)).digest("hex");
  } catch {
    return "absent";
  }
}

/** The files an action's own commits touched, when the head moved under the turn. */
async function committedBetween(runner: CommandRunner, place: string, before: string | undefined, after: string | undefined): Promise<{ paths?: string[]; unread?: string }> {
  if (before === undefined || after === undefined || before === after) return { paths: [] };
  const diff = await askGit(runner, place, ["diff", "--name-only", `${before}..${after}`]);
  if (!diff.ok) return { paths: [], ...(diff.unread === undefined ? {} : { unread: diff.unread }) };
  return { paths: diff.stdout.split("\n").map((one) => one.trim()).filter(Boolean) };
}

/** One `git status --porcelain` line as the path it names, and nothing for a blank one. */
function shownPath(line: string): string[] {
  if (line.trim() === "") return [];
  const rest = line.slice(3);
  const moved = rest.includes(" -> ") ? rest.slice(rest.indexOf(" -> ") + 4) : rest;
  const trimmed = moved.trim();
  return [trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed];
}

/** Where an action ran, and what it left changed there: what its answer says (S9). */
function placeSaid(place: string, changed: Changed): string {
  if (changed.repository === "no") return `Ran in \`${place}\`, which is no repository, so nothing there is tracked.`;
  if (changed.repository === "unknown") return `Ran in \`${place}\`, and git could not be read there, so what it changed could not be read either: ${changed.unread ?? "git did not say why"}.`;
  const files = changed.files ?? [];
  if (files.length === 0) return `Ran in \`${place}\`, changing no file.`;
  const committed = changed.committed ?? [];
  const written = files.filter((one) => !committed.includes(one));
  if (written.length === 0) return `Ran in \`${place}\`, committing ${committed.join(", ")}.`;
  return committed.length === 0
    ? `Ran in \`${place}\`, changing ${written.join(", ")}.`
    : `Ran in \`${place}\`, changing ${written.join(", ")}, and committing ${committed.join(", ")}.`;
}

/** What a turn that stopped said about what it left: the audit it can still keep. */
function stoppedSaid(changed: Changed): string {
  if (changed.repository === "unknown") return "\n\nWhether it changed anything there could not be read.";
  const files = changed.files ?? [];
  if (changed.repository === "no" || files.length === 0) return "";
  return `\n\nBefore it stopped, it changed ${files.join(", ")}.`;
}

/** The harness this conversation runs on, if one is mounted and the budget, when counted, lets it start. */
function harnessFor(desk: ChatDesk, kept: Kept): { name: string; harness: Harness } | { refused: string } {
  const name = kept.harness && desk.harnesses.has(kept.harness) ? kept.harness : [...desk.harnesses.keys()][0];
  const harness = name === undefined ? undefined : desk.harnesses.get(name);
  if (!harness || name === undefined) return { refused: "No harness is mounted, so nothing can answer here." };
  const allowed = desk.spend?.budget.mayStart(desk.now?.() ?? new Date());
  if (allowed && !allowed.ok) return { refused: `Not answered: ${allowed.reason}.` };
  return { name, harness };
}

/** A run that did not complete, or said nothing, is no answer: its text is not acted on. */
function answerIn(reply: HarnessReply, name: string, names: readonly string[], writes: boolean): TurnAnswer {
  if (reply.run && reply.run.outcome !== "completed") {
    const detail = (typeof reply.run.output === "string" ? reply.run.output.trim() : "") || reply.text.trim();
    const other = names.find((one) => one !== name);
    const ran = writes ? "" : " so nothing ran.";
    return { harness: name, outcome: "failed", refused: `${name} did not finish this turn (${reply.run.outcome})${ran}${detail ? ` ${detail}${writes ? "" : "."}` : ""}${other ? `\nAnother can: /harness ${other}` : ""}` };
  }
  // A turn that was meant to write may have written before it said nothing: only a read-only one ran nothing.
  if (!reply.text.trim()) return { harness: name, outcome: "failed", refused: writes ? `${name} answered nothing, and it may have changed this place before it stopped.` : `${name} answered nothing, so nothing ran.` };
  return { harness: name, outcome: "completed", text: reply.text };
}

/** One chat run in the ledger, as any agent run is written, against the chat rather than a work. */
function charge(log: EventLog, run: AgentRun, now: Date): void {
  log.append({
    at: now.toISOString(),
    kind: "agent.run",
    workId: "chat",
    detail: {
      harness: run.harness, model: run.model, outcome: run.outcome, durationMs: run.durationMs, costSource: run.costSource,
      ...(run.costUsd === undefined ? {} : { costUsd: run.costUsd }),
      ...(run.tokens === undefined ? {} : { tokens: { ...run.tokens } }),
    },
  });
}

/** `/new`: another conversation in a chat without threads; a thread stays one, and loses its skill. */
async function startAnother(transcripts: Transcripts, message: ChatMessage, say: (text: string) => Promise<string>): Promise<void> {
  if (message.threaded) {
    // A thread is one conversation, so `/new` cannot start another; it still
    // ends the skill this thread was started with (S12, A5).
    const kept = transcripts.current(message.place);
    if (kept.skill === undefined) {
      await say("A thread is one conversation. Write in the chat, outside this thread, to start another.");
      return;
    }
    delete kept.skill;
    transcripts.save(kept);
    await say("A thread is one conversation, so this one goes on; the skill it was started with is no longer lent.");
    return;
  }
  transcripts.startAnother(message.place);
  await say("A new conversation: nothing said before this is carried.");
}

/** `/harness <name>`: the conversation is answered by another harness, given every turn before. */
async function switchHarness(desk: ChatDesk, transcripts: Transcripts, kept: Kept, chosen: string, say: (text: string) => Promise<string>): Promise<void> {
  if (!desk.harnesses.has(chosen)) {
    await say(`No harness is named \`${chosen || "(nothing)"}\`. Mounted: ${namesOf(desk.harnesses)}.`);
    return;
  }
  kept.harness = chosen;
  transcripts.save(kept);
  await say(`This conversation is answered by ${chosen} from now on, and it is given the ${kept.turns.length} turns before.`);
}

/** What an answer's commands came to: run under /action when every one is on the list, and never otherwise. */
async function carriedOut(desk: ChatDesk, reply: string, action: boolean, place: string, progress: ChatProgress, turn: Turn): Promise<{ said: string; outcome?: ChatActOutcome }> {
  const asked = commandsIn(reply);
  const said = reply.trim();
  if (asked.commands.length === 0 && asked.unreadable.length === 0) return { said };
  if (!action) return { said: `${said}\n\nNothing ran: a command runs only when the message starts with /action.` };
  const refused = refusedCommands(asked, desk.commands);
  if (refused.length > 0) return { said: `${said}\n\nRefused, and nothing ran:\n${refused.map((one) => `- \`${one.line}\`: ${one.why}`).join("\n")}` };
  const outcome = await desk.act({
    asked, place, progress,
    ...(desk.conversation.source === undefined ? {} : { source: desk.conversation.source }),
    running: () => {
      turn.acted = true;
      // On disk before it runs: a loop killed mid-command never runs it again on restart.
      turn.persist?.();
    },
  });
  if (outcome.after) turn.after = outcome.after;
  return { said: `${said}\n\n${outcome.text}`, outcome };
}

/** `/new`, `/harness <name>` or `/action <text>` at the start of a message, a bot's name after it allowed. */
function leadingCommand(text: string): { name?: "new" | "harness" | "action"; rest: string } {
  const trimmed = text.trimStart();
  const name = (["new", "harness", "action"] as const).find((one) => trimmed.startsWith(`/${one}`));
  if (!name) return { rest: text };
  let rest = trimmed.slice(name.length + 1);
  // Addressed to the bot by name: /action@amy_work_bot.
  if (rest.startsWith("@")) rest = rest.slice(rest.search(/\s|$/));
  if (rest !== "" && !/^\s/.test(rest)) return { rest: text };
  return { name, rest };
}

/** `/<name>` at the start of a message, when it is not one of the chat's own commands, and what follows it. */
function skillIn(text: string): { skill: string; rest: string } | undefined {
  const trimmed = text.trimStart();
  const found = /^\/([\w-]+)/.exec(trimmed);
  if (!found) return undefined;
  const skill = found[1]!;
  // The chat's own commands are read before any skill: `/new` starts a conversation, never a skill.
  if (skill === "new" || skill === "harness" || skill === "action") return undefined;
  const after = trimmed.slice(found[0].length);
  // Addressed to the bot by name: /amy-groom@amy_work_bot.
  if (after.startsWith("@")) return { skill, rest: after.slice(after.search(/\s|$/)) };
  // A word that only starts with a slash, such as a path, is not a skill.
  if (after !== "" && !/^\s/.test(after)) return undefined;
  return { skill, rest: after };
}

/**
 * The whole conversation, each time (S21): what amy is, what this turn may
 * do, the list it may name, and every turn so far, then the new message.
 *
 * A skill turn is addressed to the skill the way a relay addresses one, so
 * the harness it was lent to reads it as the method rather than as context.
 */
function promptFor(desk: ChatDesk, kept: Kept, text: string, turn: { action: boolean; writes: boolean }, skill?: { name: string }): string {
  const list = desk.commands.map((spec) => `  amy ${[...spec.words, spec.args].filter(Boolean).join(" ")} — ${spec.summary}`).join("\n");
  const history = kept.turns.map((keptTurn) => `${keptTurn.who === "person" ? "Person" : "amy"}: ${keptTurn.text}`).join("\n\n");
  const body = [
    "You are amy, answering the person who runs it, in their chat. Be brief: this is read on a phone.",
    desk.about ?? "",
    skill ? `This turn is answered by the skill \`/${skill.name}\`, which is lent to you for this run: follow it${turn.writes ? "" : ", one question at a time, and ask before writing anything"}.` : "",
    turn.writes
      ? "This turn may change things: edit files, run commands, use your tools, as your own settings allow. Say in your answer what you changed, and where."
      : "This turn is read-only: read anything you need and change nothing — no file, no commit, no tracker or code host.",
    turn.action
      ? "The person started this message with /action: to act on amy, end your answer with a fenced block tagged `amy`, one command per line, from the list below. amy runs them, not a shell; a line off the list refuses the whole block."
      : "To act on amy, the person starts a message with /action. If acting would help, say which command, in a fenced block tagged `amy`: it will not run this turn.",
    `The commands:\n${list}`,
    "To change amy's configuration, put the whole new config.yaml in a fenced block tagged `config.yaml` and name `config apply`: it is shown as a diff and written only if it mounts.",
    "A command that takes a value from a block names it: put the body in a fenced block tagged with a file name, such as `answer.md`, and write `--from answer.md`. A heredoc is a shell line and is refused.",
    desk.mountProblem ? `The workflow did not mount: ${desk.mountProblem}` : "",
    history ? `The conversation so far:\n\n${history}` : "",
    `Person: ${text}`,
  ].filter(Boolean).join("\n\n");
  return skill ? `/${skill.name}\n\n${body}` : body;
}

function claimFile(directory: string, id: string): string {
  return path.join(directory, "claims", createHash("sha256").update(id).digest("hex").slice(0, 32));
}

/**
 * What became of one message's action, written before it could be lost: that a
 * harness was asked to write, or the answer that came of it.
 *
 * A turn that only reads is asked again after a failure, because nothing it did
 * survives the turn. A turn that writes leaves something behind, so it is never
 * asked twice: a start with no end is an uncertain effect, said as one.
 */
type ActionState =
  | { state: "started"; harness: string; place: string; at: string; before: Place }
  | { state: "recorded"; answer: string; outcome: string; place: string; at: string; inThread?: boolean };

/** One action's own name: the journal it is kept in and the line the log keeps for it are the same identity. */
function actionKey(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 32);
}

function actionFile(directory: string, id: string): string {
  return path.join(directory, "actions", `${actionKey(id)}.json`);
}

function writeAction(desk: ChatDesk, id: string, state: ActionState): void {
  const file = actionFile(desk.directory, id);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // One whole write: a process that dies mid-write leaves the journal it had, never half of one.
  writeAtomically(file, JSON.stringify(state));
}

/** On disk before the harness is asked: a loop killed mid-run finds its own start, never a clean slate. */
function startAction(desk: ChatDesk, id: string, harness: string, before: Place): void {
  writeAction(desk, id, { state: "started", harness, place: desk.cwd, at: stamp(desk), before });
}

/** On disk before the answer is said: a pass that cannot say it says this instead of asking again. */
function endedAction(desk: ChatDesk, id: string, answer: string, outcome: string, inThread = false): void {
  writeAction(desk, id, { state: "recorded", answer, outcome, place: desk.cwd, at: stamp(desk), ...(inThread ? { inThread } : {}) });
}

/** On disk once the thread holds it: the next pass says this answer rather than adding this action to the thread twice. */
function markedInThread(desk: ChatDesk, id: string): void {
  const state = rememberedAction(desk.directory, id);
  if (state?.state === "recorded") writeAction(desk, id, { ...state, inThread: true });
}

/** Whether this action's answer is already in its thread: an action is kept by its own name, never by its words. */
function inThread(state: Journal): boolean {
  return state.state === "recorded" && state.inThread === true;
}

/** What became of one action, or that what was kept of it cannot be read: never a clean slate that was not one. */
type Journal = ActionState | { state: "unreadable"; why: string };

function rememberedAction(directory: string, id: string): Journal | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(actionFile(directory, id), "utf8");
  } catch (error) {
    // No journal is no action; one that cannot be opened may be an action nobody can rule out.
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : { state: "unreadable", why: messageOf(error) };
  }
  try {
    const state = JSON.parse(raw) as ActionState;
    return state.state === "started" || state.state === "recorded" ? state : { state: "unreadable", why: "it holds no state this amy writes" };
  } catch {
    return { state: "unreadable", why: "it is not the journal this amy writes" };
  }
}

/**
 * An action this place already ran, or began and never recorded: answered from disk, never asked again.
 *
 * The answer goes on disk and into the thread before it is said, so a pass that
 * cannot send it is said by the next one rather than run again.
 */
async function resumeAction(desk: ChatDesk, transcripts: Transcripts, message: ChatMessage, state: Journal, id: string): Promise<object> {
  const answer = state.state === "unreadable" ? unreadSaid(desk, id, state.why)
    : state.state === "recorded" ? { answer: state.answer, at: state.at }
    : await startedAnswered(desk, id, state);
  const kept = transcripts.current(message.place);
  // Kept once, whatever a failed send did: the journal says whether this action's answer is already in the thread.
  if (!inThread(state) && !kept.turns.some((one) => one.who === "amy" && one.text === answer.answer && state.state === "unreadable")) {
    kept.turns.push({ at: answer.at, who: "person", text: message.text }, { at: answer.at, who: "amy", text: answer.answer });
    transcripts.save(kept);
    if (state.state !== "unreadable") markedInThread(desk, id);
  }
  await desk.conversation.say!(message.place, answer.answer);
  done(desk.directory, id);
  await desk.conversation.settle!(message.id);
  return {};
}

/** An action that started and was never recorded: what it left is read, and both the log and the journal say it is unknown. */
async function startedAnswered(desk: ChatDesk, id: string, state: { harness: string; place: string; before: Place }): Promise<{ answer: string; at: string }> {
  const changed = await differences(desk.runner, state.place, state.before);
  logAction(desk, id, state.harness, "uncertain", changed);
  const answer = `The action ${state.harness} started and its effect is unknown, so it was not run again.${stoppedSaid(changed)}`;
  const at = stamp(desk);
  // The answer is on disk before it is said: the next pass says this, rather than reading the place again.
  writeAction(desk, id, { state: "recorded", answer, outcome: "uncertain", place: state.place, at });
  return { answer, at };
}

/**
 * A journal nobody can read is an effect nobody can rule out: it is never run
 * again, and what could not be read is kept rather than overwritten with a guess.
 */
function unreadSaid(desk: ChatDesk, id: string, why: string): { answer: string; at: string } {
  logAction(desk, id, "unknown", "uncertain", { repository: "unknown", unread: `its journal cannot be read: ${why}` });
  return { answer: `The action's journal cannot be read (${why}), so its effect is unknown and it was not run again.`, at: stamp(desk) };
}

function namesOf(harnesses: ReadonlyMap<string, Harness>): string {
  return harnesses.size > 0 ? [...harnesses.keys()].join(", ") : "none";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

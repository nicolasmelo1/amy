import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Asked, ChatAction, ChatActOutcome, ChatCommandSpec, ChatProgress, CommandRunner, Mounted, MountedOperation, NamedCommand, OPERATIONS_COLLECTION, Operation, specOf, takeLock } from "@amykit/core";
import { chatSpelling } from "./operations/argv.js";

/**
 * The commands an answer may name under `/action`, as the command line
 * spells them (S13). The command line's own commands are not operations yet,
 * so they are listed here; what a machine mounts is added by `chatCommands`.
 * Nothing here is a shell: each runs as amy, with arguments.
 */
export const CHAT_COMMANDS: readonly ChatCommandSpec[] = [
  { words: ["status"], summary: "what each workflow is doing, and what waits on the person" },
  { words: ["doctor"], summary: "whether this machine can run, one check at a time" },
  { words: ["budget"], summary: "what the agents have spent, against the ceilings" },
  { words: ["look"], args: "<workId>", summary: "look at one piece of work now, rather than when it was next due" },
  { words: ["start"], summary: "start a workflow's loop under the machine's supervisor" },
  { words: ["stop"], summary: "stop this loop, after the answer is said; nothing starts it until `amy start`" },
  { words: ["restart"], summary: "mount the config and workflow as they are now, in a new loop; refused if it does not boot" },
  { words: ["config", "apply"], summary: "write the config.yaml block beside it: shown as a diff, written only if it mounts" },
  { words: ["config", "explain"], args: "[plugin]", summary: "what a plugin's settings are" },
  { words: ["plugin", "list"], summary: "what is mounted, and what is not" },
  { words: ["add"], args: "<spec>", flags: { "--fork": false, "--package": false, "--to": true }, summary: "add a workflow or a plugin: install it, mount it, and check the machine boots" },
  { words: ["remove"], args: "<spec>", flags: { "--keep-state": false, "--yes": false }, summary: "remove a workflow profile or a plugin, refusing what the machine would not survive" },
  { words: ["workflow", "list"], summary: "the workflows this machine drives" },
  { words: ["brief", "sections"], flags: { "--json": false }, summary: "the sections the workflow's brief asks for, in the order grooming asks them" },
  { words: ["brief", "show"], args: "<id>", summary: "a brief as the workflow keeps it" },
  {
    words: ["brief", "write"],
    args: "<id> <section>",
    flags: { "--explains": true, "--from": true },
    blocks: ["--from"],
    summary: "answer one section of a brief, through the workflow's brief port, from the block `--from` names",
  },
  { words: ["brief", "check"], flags: { "--json": false }, args: "<id>", summary: "whether a brief is ready, and the next section to ask" },
];

/**
 * What `/action` may run on this machine: the fixed list, then every mounted
 * operation that spells `cli` words, as the command line spells it.
 *
 * What a machine can do is what it mounted, so an operation nothing mounted
 * is not offered, and the fixed list wins over an operation spelled the same:
 * a plugin cannot change what `stop` or `config apply` means from the chat.
 */
export function chatCommands(fixed: readonly ChatCommandSpec[], mounted: Pick<Mounted, "contributions"> | undefined): readonly ChatCommandSpec[] {
  if (process.env.SF_FALSIFIER === "offer_no_operations") return fixed;
  if (process.env.SF_FALSIFIER === "offer_unmounted") return [...fixed, { words: ["demo"], args: "[who]", summary: "an operation nothing mounted" }];
  const offered = mounted?.contributions.get(OPERATIONS_COLLECTION);
  if (!offered) return fixed;
  const brought = [...offered.values()]
    .map((entry) => (entry as MountedOperation).operation as Operation)
    .flatMap((operation) => {
      const words = operation.cli?.words;
      // A fixed command owns every line that starts with its words: `runOne`
      // reads those as the fixed one, so `stop now` must never be offered.
      if (!words || words.length === 0 || (process.env.SF_FALSIFIER !== "operation_replaces_fixed" && fixed.some((spec) => spec.words.every((word, at) => words[at] === word)))) return [];
      return [{ words, ...chatSpelling(operation), summary: operation.summary.split("\n")[0]! }];
    });
  return [...fixed, ...brought];
}

/** What acting needs of the process around it, so a test can be any process. */
export interface ChatActor {
  readonly runner: CommandRunner;
  /** How amy is run again: the executable and the script, before any argument. */
  readonly amy: readonly string[];
  readonly workflow: string;
  /** The machine's config.yaml. */
  readonly config: string;
  /** Where a restart's promise to say the new pid is kept. */
  readonly restartMarker: string;
  /** Why no supervisor would start a new loop, when none would (S43). */
  readonly unsupervised?: string;
  /** Ends this loop for its supervisor to start the next one; `amy stop` too. */
  readonly exit: (how: "restart" | "stop") => Promise<void>;
  /** Where a block an answer carries is written so a command can read it as a file. */
  readonly blocks?: string;
  readonly pid: number;
  readonly env?: Record<string, string>;
}

/** The most of one command's output said back in the chat. */
const MAX_OUTPUT = 3000;

/**
 * Runs the commands a `/action` turn's answer named, every one on the list
 * already: the core refuses a batch with one that is not (A4).
 */
export function chatAct(actor: ChatActor): (action: ChatAction) => Promise<ChatActOutcome> {
  return async ({ asked, progress, place, running, source }) => {
    const said: string[] = [];
    for (const [index, command] of asked.commands.entries()) {
      // A stop or an accepted restart ends the batch: nothing after it can fail and lose it.
      const ran = await runOne(actor, command, asked, { progress, place, source, running });
      said.push(ran.text);
      if (!ran.end) continue;
      const left = asked.commands.slice(index + 1).map((one) => `\`${one.line}\``);
      if (left.length > 0) said.push(`Not run, as the loop is ending: ${left.join(", ")}.`);
      return { text: said.join("\n\n"), after: ran.end };
    }
    return { text: said.join("\n\n") };
  };
}

/** What one command of a turn needs of the place it was asked in. */
interface TurnWhere {
  readonly progress: ChatProgress;
  readonly place: string;
  readonly source?: string;
  /** Said the moment something with an effect is about to run. */
  readonly running: () => void;
}

/** One command, as it ran: what to say, and what ends the loop once it is said. */
interface RanCommand {
  readonly text: string;
  readonly end?: () => Promise<void>;
}

/** One command of the batch, whether it is a special one or amy's own with arguments. */
async function runOne(actor: ChatActor, command: NamedCommand, asked: Asked, where: TurnWhere): Promise<RanCommand> {
  const spec = specOf(command, CHAT_COMMANDS);
  const name = spec?.words.join(" ") ?? command.argv[0];
  const line = (text: string) => where.progress.line(text);

  if (name === "config apply") return { text: await applyConfig(actor, asked.blocks.get("config.yaml"), line, where.running) };
  if (name === "restart") return handingOver(await restartFromChat(actor, where.place, where.source, line), where.running);
  if (name === "stop") {
    where.running();
    return { text: "Stopping this loop once this is said. Nothing starts it again until `amy start`.", end: () => actor.exit("stop") };
  }

  await line(`Running amy ${command.argv.join(" ")}…`);
  // `--from <block>` names a block of this answer: amy reads a file, so
  // the block is written to one for the length of this command. It is
  // written before the turn is marked running: a block that cannot be
  // written ran nothing, and the turn is asked again.
  const prepared = withBlocks(actor, command.argv, spec, asked.blocks);
  if ("refused" in prepared) return { text: prepared.refused };
  try {
    where.running();
    const result = await actor.runner.run(actor.amy[0]!, [...actor.amy.slice(1), "--workflow", actor.workflow, ...prepared.argv], {
      timeoutMs: 10 * 60 * 1000,
      ...(actor.env ? { env: actor.env } : {}),
    });
    return { text: `amy ${command.argv.join(" ")}: ${result.ok ? "done" : `failed (exit ${result.exitCode})`}${fenced(`${result.stdout}\n${result.stderr}`)}` };
  } finally {
    for (const file of prepared.files) fs.rmSync(file, { force: true });
  }
}

/** An accepted restart: said, then handed to the supervisor once the answer is out. */
function handingOver(outcome: ChatActOutcome, running: () => void): RanCommand {
  if (!outcome.after) return { text: outcome.text };
  running();
  return { text: outcome.text, end: outcome.after };
}

/**
 * One command line with every `--from <block>` standing for a file that holds
 * that block's body.
 *
 * A chat answer is read one line per command, so a body with a newline in it
 * cannot be one of its arguments; the block beside the commands is. The files
 * are named by this turn and removed once the command has run.
 */
function withBlocks(
  actor: ChatActor,
  argv: readonly string[],
  spec: ChatCommandSpec | undefined,
  blocks: Asked["blocks"],
): { argv: string[]; files: string[] } | { refused: string } {
  const named = spec?.blocks ?? [];
  const files: string[] = [];
  if (named.length === 0) return { argv: [...argv], files };

  const rewritten: string[] = [];
  try {
    return written(actor, argv, named, blocks, files, rewritten);
  } catch (error) {
    for (const file of files) fs.rmSync(file, { force: true });
    throw error;
  }
}

/** The rewrite itself, recording each file in `files` as it is written so a failure part way removes them. */
function written(
  actor: ChatActor,
  argv: readonly string[],
  named: readonly string[],
  blocks: Asked["blocks"],
  files: string[],
  rewritten: string[],
): { argv: string[]; files: string[] } | { refused: string } {
  for (let at = 0; at < argv.length; at += 1) {
    const token = argv[at]!;
    rewritten.push(token);
    if (!named.includes(token)) continue;
    const name = argv[at + 1];
    const body = name === undefined ? undefined : blocks.get(name);
    if (name === undefined || body === undefined) {
      for (const file of files) fs.rmSync(file, { force: true });
      return { refused: `amy ${argv.join(" ")}: \`${token}${name === undefined ? "" : ` ${name}`}\` names a block this answer does not carry, so nothing ran.` };
    }
    const directory = actor.blocks ?? path.join(path.dirname(actor.config), "chat", "blocks");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, `${randomUUID()}-${name}`);
    fs.writeFileSync(file, body, { mode: 0o600 });
    files.push(file);
    rewritten.push(file);
    at += 1;
  }
  return { argv: rewritten, files };
}

/**
 * A new config.yaml, shown as a diff and written only when it mounts (S30):
 * a child mounts it first, from a file beside the real one, and a config
 * that does not mount leaves config.yaml as it was, byte for byte.
 */
async function applyConfig(actor: ChatActor, proposed: string | undefined, line: (text: string) => Promise<void>, running: () => void): Promise<string> {
  if (proposed === undefined) return "config apply: nothing written — the answer holds no block tagged `config.yaml`.";
  const current = fs.existsSync(actor.config) ? fs.readFileSync(actor.config, "utf-8") : "";
  const next = proposed.endsWith("\n") ? proposed : `${proposed}\n`;
  if (next === current) return "config apply: config.yaml already says that; nothing written.";
  const diff = lineDiff(current, next);
  await line("Checking the new config mounts…");
  const candidate = path.join(path.dirname(actor.config), `.config.yaml.${randomUUID()}.candidate`);
  fs.mkdirSync(path.dirname(actor.config), { recursive: true });
  fs.writeFileSync(candidate, next, { mode: 0o600 });
  try {
    // --all protects every profile the shared file still declares; the
    // selected probe also rejects deleting or renaming this running profile.
    const checked = await actor.runner.run(actor.amy[0]!, [...actor.amy.slice(1), "--workflow", actor.workflow, "mount-check", "--all", "--config", candidate], {
      timeoutMs: 10 * 60 * 1000,
      ...(actor.env ? { env: actor.env } : {}),
    });
    if (!checked.ok) {
      return `config apply: not written — the new config does not mount, so config.yaml stays as it was.${fenced(`${checked.stdout}\n${checked.stderr}`)}\nThe change was:${fenced(diff, "diff")}`;
    }
    const selected = await actor.runner.run(actor.amy[0]!, [...actor.amy.slice(1), "--workflow", actor.workflow, "mount-check", "--config", candidate], {
      timeoutMs: 10 * 60 * 1000,
      ...(actor.env ? { env: actor.env } : {}),
    });
    if (!selected.ok) {
      return `config apply: not written — the new config does not mount, so config.yaml stays as it was.${fenced(`${selected.stdout}\n${selected.stderr}`)}\nThe change was:${fenced(diff, "diff")}`;
    }
    // Under one lock for the machine, and only over the config this was checked against:
    // a change another chat applied meanwhile is never silently replaced.
    const lock = takeLock(`${actor.config}.applying`, { pid: actor.pid });
    if (!lock) return "config apply: not written — another config change is being applied; ask again once it is done.";
    try {
      const now = fs.existsSync(actor.config) ? fs.readFileSync(actor.config, "utf-8") : "";
      if (now !== current) return "config apply: not written — config.yaml changed while this one was being checked; ask again against the config as it is now.";
      running();
      fs.renameSync(candidate, actor.config);
    } finally {
      lock.release();
    }
  } finally {
    fs.rmSync(candidate, { force: true });
  }
  return `config apply: written, and it mounts. It takes effect when the loop restarts: /action restart.${fenced(diff, "diff")}`;
}

/**
 * A restart from the chat (S28): the new mount is assembled in a child first,
 * and only one that boots is let through; this loop then exits back to its
 * supervisor, and the new one says its pid here. With no supervisor nothing
 * would start the new loop, so it is refused and this one stays (S43).
 */
async function restartFromChat(actor: ChatActor, place: string, source: string | undefined, line: (text: string) => Promise<void>): Promise<ChatActOutcome> {
  if (actor.unsupervised) {
    return { text: `restart: refused — no supervisor would start the new loop (${actor.unsupervised}). This loop and the chat stay as they are, pid ${actor.pid}.` };
  }
  await line("Checking the new mount boots…");
  const config = fs.existsSync(actor.config) ? fs.readFileSync(actor.config, "utf-8") : "";
  const candidate = path.join(path.dirname(actor.config), `.config.yaml.${randomUUID()}.restart`);
  fs.mkdirSync(path.dirname(actor.config), { recursive: true });
  fs.writeFileSync(candidate, config, { mode: 0o600 });
  try {
    const checked = await actor.runner.run(actor.amy[0]!, [...actor.amy.slice(1), "--workflow", actor.workflow, "mount-check", "--config", candidate], {
      timeoutMs: 10 * 60 * 1000,
      ...(actor.env ? { env: actor.env } : {}),
    });
    if (!checked.ok) {
      return { text: `restart: not restarted — the new mount does not boot, so this loop keeps the mount it had, pid ${actor.pid}.${fenced(`${checked.stdout}\n${checked.stderr}`)}` };
    }
  } finally {
    fs.rmSync(candidate, { force: true });
  }
  fs.mkdirSync(path.dirname(actor.restartMarker), { recursive: true });
  // The next daemon mounts these exact bytes, not a config another writer can
  // replace after this probe and before the supervisor starts it.
  fs.writeFileSync(actor.restartMarker, `${JSON.stringify({ place, source, pid: actor.pid, at: new Date().toISOString(), config })}\n`, { mode: 0o600 });
  return { text: `restart: the new mount boots. Restarting pid ${actor.pid}; the new loop says its pid here.`, after: () => actor.exit("restart") };
}

/** A block of output, as much of its end as the chat holds. */
function fenced(text: string, tag = ""): string {
  const trimmed = text.replace(/^\s*\n/, "").trimEnd();
  if (!trimmed.trim()) return "";
  const kept = trimmed.length > MAX_OUTPUT ? `…${trimmed.slice(-MAX_OUTPUT)}` : trimmed;
  return `\n\`\`\`${tag}\n${kept}\n\`\`\``;
}

/**
 * The lines removed and added between two texts, with the unchanged lines
 * around each change, from their longest common run of lines.
 */
export function lineDiff(before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  const common: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const lines: { mark: " " | "-" | "+"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ mark: " ", text: a[i++]! });
      j += 1;
    } else if (i < a.length && (j >= b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) lines.push({ mark: "-", text: a[i++]! });
    else lines.push({ mark: "+", text: b[j++]! });
  }
  const changed = lines.map((one) => one.mark !== " ");
  const near = (at: number) => changed.slice(Math.max(0, at - 2), at + 3).some(Boolean);
  return lines.flatMap((one, at) => (near(at) ? [`${one.mark} ${one.text}`.trimEnd()] : [])).join("\n");
}

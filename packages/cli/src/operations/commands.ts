import { Command, CommanderError } from "commander";
import { operationContext, type Operation, type OperationContext, type PortKind } from "@amykit/core";
import { CommandEnvironment, Contribution, forProfile, namedProfile, settingsFor, stateDirectory } from "../plugin-commands.js";
import type { Profile } from "../profiles.js";
import { EXIT, answer, refuse } from "./answer.js";
import { assembleInput, declareInput, recordFields, spelledAs } from "./argv.js";
import { mayColor } from "./draw.js";

/**
 * The command line a machine's plugins bring, drawn from their operations:
 * each operation with `cli` words a command, marked with its package, its
 * summary the help.
 *
 * A command the machine never mounted does not exist, and it is nobody's
 * before that: what a machine can do is what it mounted, which is the
 * difference between a framework and a program with plugins attached.
 */
export function register(program: Command, contributions: readonly Contribution[], env: CommandEnvironment): void {
  const names = namesOf(contributions);
  for (const contribution of contributions) {
    const groups = new Map<string, Command>();
    for (const operation of contribution.operations) {
      if (!operation.cli || operation.cli.words.length === 0) continue;
      const words = operation.cli.words;
      let parent = program;
      for (let depth = 1; depth < words.length; depth += 1) parent = groupAt(parent, groups, words.slice(0, depth));
      declare(parent, operation, contribution, env, names);
    }
    for (const [path, group] of groups) group.description(`${groupSummary(contribution, path)} (from ${contribution.owner})`);
  }
}

/** The command a group of words is, made the first time an operation is spelled under it, or a group the host already made. */
function groupAt(parent: Command, groups: Map<string, Command>, words: readonly string[]): Command {
  const path = words.join(" ");
  const held = groups.get(path);
  if (held) return held;
  const name = words[words.length - 1]!;
  const spoken = process.env.SF_FALSIFIER === "misspell_a_generated_word"
    ? name.replace(/[aeiou]/, (vowel) => (vowel === "a" ? "e" : "a"))
    : name;
  const existing = parent.commands.find((command) => command.name() === spoken);
  if (existing) {
    groups.set(path, existing);
    return existing;
  }
  const group = parent.command(spoken);
  groups.set(path, group);
  return group;
}

/** What a group says in the help: its default operation's summary, or the operations under it. */
function groupSummary(contribution: Contribution, path: string): string {
  const under = contribution.operations.filter((operation) => operation.cli && operation.cli.words.slice(0, -1).join(" ") === path);
  const chosen = under.find((operation) => operation.cli?.default);
  if (chosen) return chosen.summary;
  return `${under.map((operation) => operation.cli!.words[operation.cli!.words.length - 1]).join(", ")}`;
}

/**
 * What the config named each package by, and what its module answered: the
 * settings a profile carries land on the name the mount reads the plugin by.
 */
function namesOf(contributions: readonly Contribution[]): ReadonlyMap<string, string> {
  return new Map(contributions.map((one) => [one.spec, one.owner]));
}

function declare(parent: Command, operation: Operation, contribution: Contribution, env: CommandEnvironment, names: ReadonlyMap<string, string>): void {
  const words = operation.cli!.words;
  const flags = {
    ...(operation.cli!.default ? { isDefault: true } : {}),
    ...(operation.cli!.hidden ? { hidden: true } : {}),
  };
  const named = words[words.length - 1]!;
  // SF_FALSIFIER=misspell_a_generated_word: a generated word is misspelled,
  // so the proof that a command keeps its name fails.
  const spoken = process.env.SF_FALSIFIER === "misspell_a_generated_word"
    ? named.replace(/[aeiou]/, (vowel) => (vowel === "a" ? "e" : "a"))
    : named;
  const command = parent
    .command(spoken, Object.keys(flags).length > 0 ? flags : undefined)
    .description(`${operation.summary} (from ${contribution.owner})`);
  declareInput(command, operation);
  command.option("--json", "print the output as JSON, a stream as JSON Lines, and an error as the envelope on stderr");
  // A contribution with no profile is the host's own: its command keeps the
  // exit code a person has always seen for an input commander refused (1),
  // while a plugin's operation refuses as amy.input (2).
  const hostless = contribution.profiles.length === 0;
  command.configureOutput({ outputError: () => {} });
  command.exitOverride((error) => {
    if (error.code === "commander.helpDisplayed" || error.code === "commander.help" || error.code === "commander.version") throw error;
    const message = error.message.replace(/^error: /, "");
    refuse({ code: "amy.input", message }, hostless ? 1 : EXIT.refused, { json: askedForJson(command) }, env.out);
    throw new CommanderError(hostless ? 1 : EXIT.refused, ANSWERED, message);
  });
  command.action(async (...passed: unknown[]) => {
    const invoked = passed[passed.length - 1] as Command;
    const { json, ...options } = invoked.opts<Record<string, unknown>>();
    const root = (invoked.parent ?? invoked) as unknown as { rawArgs?: readonly string[] };
    const rawArgs = (invoked as unknown as { parent?: { rawArgs?: readonly string[] }; rawArgs?: readonly string[] }).parent?.rawArgs ?? root.rawArgs ?? [];
    const code = await run(contribution, operation.id, { args: invoked.processedArgs, options, rawArgs }, json === true, env, names);
    // A command that speaks for itself may have set the exit code already;
    // an answer of 0 does not erase a refusal it reported.
    if (code !== 0 || process.exitCode === undefined || process.exitCode === 0) process.exitCode = code;
  });
}

/**
 * Rewrites the dotted flags of record fields into one JSON flag before
 * commander parses argv: `--settings.slack.token x --settings.slack.team y`
 * becomes `--settings {"slack":{"token":"x","team":"y"}}`, which is the flag
 * the operation's command declares. Only the command named by the leading
 * words is rewritten, so a stray dotted word elsewhere is still an error.
 */
export function normalizeRecordArgv(contributions: readonly Contribution[], argv: readonly string[]): string[] {
  const chosen = longestOperation(contributions, leadingWords(argv));
  if (!chosen) return [...argv];
  const records = recordFields(chosen);
  let rewritten = [...argv];
  for (const field of chosen.cli?.bareRecords ?? []) {
    if (records.includes(field)) rewritten = rewriteBareDottedField(rewritten, field, records);
  }
  return records.reduce((acc, field) => rewriteDottedField(acc, field), rewritten);
}

/**
 * The record's older spelling: a dotted flag with no field name in front,
 * `--<key> <value>`, read as `--<field>.<key>` before the record is one JSON
 * flag. Only a field the binding names in `bareRecords` takes it.
 */
function rewriteBareDottedField(argv: readonly string[], field: string, records: readonly string[]): string[] {
  // SF_FALSIFIER=drop_bare_record_spelling: the old `--<plugin>.<field>` spelling is no longer read.
  if (process.env.SF_FALSIFIER === "drop_bare_record_spelling") return [...argv];
  return argv.map((token) => {
    if (!token.startsWith("--")) return token;
    const equals = token.indexOf("=");
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
    const dot = name.indexOf(".");
    if (dot <= 0 || dot === name.length - 1) return token;
    if (records.some((one) => name.startsWith(`${one}.`))) return token;
    return `--${field}.${name}${equals === -1 ? "" : token.slice(equals)}`;
  });
}

/** The command words before the first flag, skipping the value of `--workflow`. */
function leadingWords(argv: readonly string[]): string[] {
  const words: string[] = [];
  for (let at = 2; at < argv.length; at += 1) {
    const flag = argv[at]!;
    if (flag === "--workflow") {
      at += 1;
      continue;
    }
    if (flag.startsWith("-")) break;
    words.push(flag);
  }
  return words;
}

/** The operation whose declared words match the most of what was typed. */
function longestOperation(
  contributions: readonly Contribution[],
  words: readonly string[],
): (typeof contributions)[number]["operations"][number] | undefined {
  let chosen: (typeof contributions)[number]["operations"][number] | undefined;
  let span = 0;
  for (const contribution of contributions) {
    for (const operation of contribution.operations) {
      const spelled = operation.cli?.words;
      if (!spelled || spelled.length === 0 || spelled.length > words.length || spelled.length <= span) continue;
      if (spelled.every((word, index) => words[index] === word)) {
        chosen = operation;
        span = spelled.length;
      }
    }
  }
  return chosen;
}

/** One record field's dotted flags as the single JSON flag its command declares. */
function rewriteDottedField(argv: readonly string[], field: string): string[] {
  const prefix = `--${field}.`;
  const collected: Record<string, unknown> = {};
  const kept: string[] = [];
  let insertAt: number | undefined;
  for (let at = 0; at < argv.length; at += 1) {
    const token = argv[at]!;
    if (!token.startsWith(prefix)) {
      kept.push(token);
      continue;
    }
    const equals = token.indexOf("=");
    let key: string;
    let value: unknown;
    if (equals > prefix.length - 1) {
      key = token.slice(prefix.length, equals);
      value = token.slice(equals + 1);
    } else {
      key = token.slice(prefix.length);
      const next = argv[at + 1];
      if (next === undefined || next.startsWith("-")) {
        kept.push(token);
        continue;
      }
      value = next;
      at += 1;
    }
    if (key === "") {
      kept.push(token);
      continue;
    }
    insertAt ??= kept.length;
    // Kept flat, as the record field declares: `plugin.field` is the key,
    // and the workflow's own reading normalizes it to plugin -> field.
    collected[key] = value;
  }
  if (insertAt === undefined) return [...argv];
  kept.splice(insertAt, 0, `--${field}`, JSON.stringify(collected));
  return kept;
}

/** The code of an error already said to the person: the entry point exits with it and says nothing more. */
export const ANSWERED = "amy.answered";

/** Whether the command line that reached this command asked for --json, read before commander could parse it. */
function askedForJson(command: Command): boolean {
  let root = command;
  while (root.parent) root = root.parent;
  return ((root as unknown as { rawArgs?: readonly string[] }).rawArgs ?? []).includes("--json");
}

/** What was typed at one operation's command. */
interface Typed {
  readonly args: readonly unknown[];
  readonly options: Readonly<Record<string, unknown>>;
  readonly rawArgs?: readonly string[];
}

/**
 * Runs one operation from argv under the profile it belongs to, writing its
 * answer, and returns the exit code.
 */
async function run(contribution: Contribution, id: string, typed: Typed, json: boolean, env: CommandEnvironment, names: ReadonlyMap<string, string>): Promise<number> {
  const manner = { json, color: !json && mayColor(process.stdout) };
  const hostless = contribution.profiles.length === 0;
  let operation: Operation | undefined;
  if (hostless) {
    operation = contribution.operations.find((one) => one.id === id);
  } else {
    const chosen = env.profileFor(contribution);
    if (!chosen.ok) return refuse({ code: "amy.input", message: chosen.problem }, EXIT.refused, manner, env.out);
    operation = ownOperation(contribution, chosen.profile, id);
    if (!operation) {
      return refuse({ code: "amy.unknown_operation", message: `\`${id}\` is not declared by the ${contribution.owner} that ${chosen.profile.name} mounts` }, EXIT.refused, manner, env.out);
    }
  }
  if (!operation) return refuse({ code: "amy.unknown_operation", message: `\`${id}\` is not declared by ${contribution.owner}` }, EXIT.refused, manner, env.out);
  const chosenProfile = hostless ? undefined : (env.profileFor(contribution) as { ok: true; profile: Profile }).profile;

  const input = assembleInput(operation, typed.args, typed.options, typed.rawArgs ?? []);
  if (!input.ok) {
    return refuse({ code: "amy.input", message: `${spelledAs(operation, input.field)} ${input.why}`, details: [{ path: [input.field], message: input.why }] }, EXIT.refused, manner, env.out);
  }

  // amy's own operations (its services and bundled workflows) receive their
  // context through core's `operationContext`, carrying the injected
  // StopSwitch and typed runtime capabilities.
  if (hostless) {
    const context = operationContext(operation, {}, env.stopSwitch, {
      plugin: { state: env.home, home: env.home, settings: {} },
      ...(typeof contribution.host === "function" ? { host: contribution.host(json) } : {}),
    });
    return answer(operation, input.input, context, manner, env.out);
  }

  const context = await contextFor(contribution, operation, chosenProfile!, env, names);
  if (!context.ok) return refuse(context.error, EXIT.internal, manner, env.out);
  return answer(operation, input.input, context.context, manner, env.out);
}

/** The operation the chosen profile's own implementation declares under this id. */
function ownOperation(contribution: Contribution, profile: Profile, id: string): Operation | undefined {
  return forProfile(contribution, profile).operations.find((operation) => operation.id === id);
}

type Prepared =
  | { ok: true; context: OperationContext }
  | { ok: false; error: { code: string; message: string } };

/**
 * What the operation is handed: the profile's directory, the machine root and
 * its plugin's settings, and the mounted ports for one declaring `mount: true`
 * — or the reason the machine did not come up. Never half a machine: an
 * operation that needs the ports and has half of them would report something
 * other than why it is broken.
 */
async function contextFor(
  contribution: Contribution,
  operation: Operation,
  profile: Profile,
  env: CommandEnvironment,
  names: ReadonlyMap<string, string>,
): Promise<Prepared> {
  const own = forProfile(contribution, profile);
  let settings: Record<string, unknown>;
  try {
    settings = settingsFor(own, profile, env.home, env.config, names);
  } catch (error) {
    return { ok: false, error: { code: "amy.internal", message: error instanceof Error ? error.message : String(error) } };
  }

  let ports: ReadonlyMap<PortKind, object> | undefined;
  if (operation.mount) {
    const outcome = await env.mount(profile);
    if (!outcome.ok) {
      return {
        ok: false,
        error: {
          code: "amy.unmounted",
          message: `\`amy ${operation.cli?.words.join(" ") ?? operation.id}\` needs the machine ${profile.name} drives, which did not come up: ${outcome.problems.join("; ")}`,
        },
      };
    }
    ports = outcome.ports;
  }

  return {
    ok: true,
    context: operationContext(operation, ports ?? {}, env.stopSwitch, {
      plugin: { state: stateDirectory(env.home, profile), home: env.home, settings },
    }),
  };
}

/**
 * Runs one operation by id for a caller that is not a person — the host
 * keeping the price table current — answering its exit code. Whatever it
 * says is drawn the way a command's would be.
 */
export async function runById(
  contributions: readonly Contribution[],
  id: string,
  input: Record<string, unknown>,
  env: CommandEnvironment,
  /** Named by a caller that is not a person, so nothing can be ambiguous. */
  profileName?: string,
): Promise<number | undefined> {
  const contribution = contributions.find((one) => one.operations.some((operation) => operation.id === id));
  if (!contribution) return undefined;
  const chosen = profileName ? namedProfile(contribution, profileName) : env.profileFor(contribution);
  const manner = { json: false, color: false };
  if (!chosen.ok) return refuse({ code: "amy.input", message: chosen.problem }, EXIT.refused, manner, env.out);
  const operation = ownOperation(contribution, chosen.profile, id);
  if (!operation) return undefined;
  const context = await contextFor(contribution, operation, chosen.profile, env, namesOf(contributions));
  if (!context.ok) return refuse(context.error, EXIT.internal, manner, env.out);
  return answer(operation, input, context.context, manner, env.out);
}

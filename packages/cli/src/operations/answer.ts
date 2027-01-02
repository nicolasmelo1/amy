import fs from "node:fs";
import { defineContract, invoke, isStream } from "@amykit/core";
import type { ErrorEnvelope, Invocation, Operation, OperationContext, StreamItem } from "@amykit/core";
import { spelledAs } from "./argv.js";
import { draw, drawEvent } from "./draw.js";
import { PRESENTATIONS } from "./present.js";
import { Json, jsonSchemaOf } from "./schema.js";

/**
 * The exit code is the outcome: an output, a declared error, an input the
 * schema refused, or something the operation never declared.
 */
export const EXIT = { output: 0, error: 1, refused: 2, internal: 70 } as const;

/** Where an answer is written: the output to one stream, an error to the other. */
export interface Speaker {
  line(text?: string): void;
  error(text: string): void;
}

/** How the answer is written: as JSON for whatever reads it, or drawn for a person. */
export interface Manner {
  readonly json: boolean;
  readonly color: boolean;
}

/** What a door with a terminal reads when an operation answers a question instead of a result. */
export interface QuestionTerminal {
  readonly interactive: boolean;
  choose(spec: { readonly question: string; readonly choices: readonly string[]; readonly every?: string }): string[];
  say(text: string): void;
}

/** One line from the terminal, synchronously, because this is a prompt. */
export function readAnswer(prompt: string): string {
  process.stdout.write(prompt);
  const buffer = Buffer.alloc(1024);
  try {
    const read = fs.readSync(0, buffer, 0, buffer.length, null);
    return buffer.toString("utf-8", 0, read).trim();
  } catch {
    return "";
  }
}

/** The door's own terminal: the numbered menu the old skills command printed, `a` for all. */
function defaultTerminal(): QuestionTerminal {
  return {
    interactive: Boolean(process.stdin.isTTY),
    choose({ question, choices, every }) {
      const numbered = choices.filter((one) => one !== every);
      const lines = [question, ""];
      numbered.forEach((name, index) => lines.push(`  ${index + 1}  ${name}`));
      if (every !== undefined) lines.push("  a  all of them");
      lines.push("");
      process.stdout.write(`${lines.join("\n")}\n`);
      const answer = (readAnswer("[a] ") || (every !== undefined ? "a" : "")).toLowerCase();
      if (every !== undefined && (answer === "a" || answer === every.toLowerCase())) return [every];
      return answer
        .split(/[\s,]+/)
        .map((token) => numbered[Number(token) - 1] ?? choices.find((one) => one.toLowerCase() === token))
        .filter((one): one is string => one !== undefined);
    },
    say(text) {
      process.stdout.write(`${text}\n`);
    },
  };
}

/** The input with one field answered; the rest of what was typed is kept as it was. */
function withField(input: unknown, field: string, value: unknown): unknown {
  const base = typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  return { ...base, [field]: value };
}

/** What an operation's declared error says a terminal may ask, and the choices it carries. */
function questionOf(operation: Operation, error: ErrorEnvelope): { asked: NonNullable<NonNullable<Operation["errors"]>[string]["asks"]>; question: string; choices: readonly string[] } | undefined {
  const asked = operation.errors?.[error.code]?.asks;
  if (asked === undefined || typeof error.details !== "object" || error.details === null) return undefined;
  const details = error.details as { question?: unknown; choices?: unknown };
  if (typeof details.question !== "string" || !Array.isArray(details.choices)) return undefined;
  if (!details.choices.every((one): one is string => typeof one === "string")) return undefined;
  return { asked, question: details.question, choices: details.choices };
}

/** One declared question as the operation's error carried it. */
interface QuestionSpec {
  readonly asked: NonNullable<NonNullable<Operation["errors"]>[string]["asks"]>;
  readonly question: string;
  readonly choices: readonly string[];
}

/** The input with one choice answered: the every choice sets its own field, any other the named field. */
function withChoice(input: unknown, question: QuestionSpec, choice: string): unknown {
  const every = question.asked.every;
  return every !== undefined && choice === every.choice
    ? withField(input, every.field, every.value)
    : withField(input, question.asked.field, choice);
}

/** A terminal answers a declared question, and the operation is re-invoked for each chosen answer. */
async function answeredByTerminal(
  operation: Operation,
  contract: ReturnType<typeof defineContract>,
  input: unknown,
  context: OperationContext,
  terminal: QuestionTerminal,
  question: QuestionSpec,
  original: Invocation,
): Promise<Invocation[]> {
  const picked = terminal.choose({
    question: question.question,
    choices: question.choices,
    ...(question.asked.every !== undefined ? { every: question.asked.every.choice } : {}),
  });
  if (picked.length === 0) return [original];
  const answered: Invocation[] = [];
  for (const choice of picked) {
    answered.push(await invoke(contract, operation.id, withChoice(input, question, choice), context));
  }
  return answered;
}

/** A door without a terminal says what it says and takes every choice, when the contract names one. */
async function answeredWithoutTerminal(
  operation: Operation,
  contract: ReturnType<typeof defineContract>,
  input: unknown,
  context: OperationContext,
  terminal: QuestionTerminal,
  question: QuestionSpec,
  original: Invocation,
): Promise<Invocation[]> {
  const every = question.asked.every;
  // SF_FALSIFIER=keep_question_without_terminal: a door without a terminal leaves the question unanswered.
  if (every === undefined || process.env.SF_FALSIFIER === "keep_question_without_terminal") return [original];
  if (question.asked.withoutTerminal !== undefined) terminal.say(question.asked.withoutTerminal);
  return [await invoke(contract, operation.id, withField(input, every.field, every.value), context)];
}

/** The invocations a declared question causes: asked of a terminal, taken whole without one, or the error itself. */
async function throughQuestion(
  operation: Operation,
  contract: ReturnType<typeof defineContract>,
  input: unknown,
  context: OperationContext,
  manner: Manner,
  terminal: QuestionTerminal,
  original: Invocation,
): Promise<Invocation[]> {
  const question = original.kind === "error" && !manner.json ? questionOf(operation, original.error) : undefined;
  if (question === undefined) return [original];
  // SF_FALSIFIER=never_ask_in_terminal: a terminal door never asks, so the question is never answered.
  const asks = terminal.interactive === true && process.env.SF_FALSIFIER !== "never_ask_in_terminal";
  if (asks) return await answeredByTerminal(operation, contract, input, context, terminal, question, original);
  if (terminal.interactive !== true) {
    return await answeredWithoutTerminal(operation, contract, input, context, terminal, question, original);
  }
  return [original];
}

/**
 * Runs one operation through `invoke` and writes what it answered, returning
 * the exit code.
 *
 * With `json`, an output is JSON on stdout, a stream one JSON line per event,
 * and an error the envelope on stderr. Without it, the output is drawn from
 * itself and its schema, and an error is its message.
 *
 * When an operation answers a declared question (S26, S36): a terminal asks
 * and the operation is re-invoked with the answer in the field the contract
 * names; a door without a terminal says what it says and takes every choice as
 * the old command did; `--json` never asks and answers the error itself.
 */
export async function answer(
  operation: Operation,
  input: unknown,
  context: OperationContext,
  manner: Manner,
  out: Speaker,
  terminal: QuestionTerminal = defaultTerminal(),
): Promise<number> {
  const contract = defineContract([operation]);
  const ran = await invoke(contract, operation.id, input, context);
  const spoken = await throughQuestion(operation, contract, input, context, manner, terminal, ran);
  let code: number = EXIT.output;
  for (const one of spoken) code = await speakSafely(operation, one, manner, out);
  return code;
}

async function speakSafely(operation: Operation, ran: Invocation, manner: Manner, out: Speaker): Promise<number> {
  try {
    return await speak(operation, ran, manner, out);
  } catch (error) {
    // An output its schema accepts can still be one nothing can print — a
    // BigInt under `unknown` has no JSON — and that is the operation's
    // internal error, said the way it was asked for, not a crash of the door.
    const message = `\`${operation.id}\` answered something that cannot be printed: ${error instanceof Error ? error.message : String(error)}`;
    return refuse({ code: "amy.internal", message }, EXIT.internal, manner, out);
  }
}

async function speak(operation: Operation, ran: Invocation, manner: Manner, out: Speaker): Promise<number> {
  switch (ran.kind) {
    case "output":
      return printed(operation, ran.output, manner, out);
    case "stream":
      return streamed(operation, ran.events, manner, out);
    case "error":
      return refuse(ran.error, exitFor(operation, ran.error.code), manner, out);
    case "refused":
      return refuse(namingFlags(operation, ran.error), EXIT.refused, manner, out);
    case "internal":
      return refuse(ran.error, EXIT.internal, manner, out);
  }
}

function printed(operation: Operation, output: unknown, manner: Manner, out: Speaker): number {
  if (manner.json) {
    out.line(asJson(output));
    // SF_FALSIFIER=duplicate_json_output: a second document on the same stream.
    if (process.env.SF_FALSIFIER === "duplicate_json_output") out.line(asJson(output));
    return declaredExit(operation, output);
  }
  const named = operation.cli?.presentation;
  const presentation = named === undefined ? undefined : PRESENTATIONS[named];
  if (presentation) {
    for (const line of presentation(output, manner.color)) {
      if (line.stream === "stderr") out.error(line.text);
      else out.line(line.text);
    }
    return declaredExit(operation, output);
  }
  for (const line of draw(output, outputSchemaOf(operation), manner.color)) out.line(line);
  return declaredExit(operation, output);
}

/** The exit an output declares for one of its fields, or zero when no rule matches. */
function declaredExit(operation: Operation, output: unknown): number {
  if (typeof output !== "object" || output === null) return EXIT.output;
  for (const rule of operation.cli?.exits ?? []) {
    const value = (output as Record<string, unknown>)[rule.field];
    if (rule.values.some((one) => one === value)) return rule.exit;
  }
  return EXIT.output;
}

/**
 * The exit code a declared error carries: the number declared beside it in
 * the contract, or 1 when the operation declared none. No door maps an error
 * code by name.
 */
function exitFor(operation: Operation, code: string): number {
  const declared = operation.errors && Object.hasOwn(operation.errors, code) ? operation.errors[code] : undefined;
  return declared?.exit ?? EXIT.error;
}

/** Each event as it arrives; an error that ends the stream is written after the events before it. */
async function streamed(operation: Operation, events: AsyncIterable<StreamItem>, manner: Manner, out: Speaker): Promise<number> {
  for await (const item of events) {
    if (item.kind !== "event") return refuse(item.error, item.kind === "error" ? EXIT.error : EXIT.internal, manner, out);
    if (manner.json) out.line(asJson({ event: item.event, data: item.data }, 0));
    else for (const line of drawEvent(item.event, item.data, eventSchemaOf(operation, item.event), manner.color)) out.line(line);
  }
  return EXIT.output;
}

/**
 * A value as JSON, or a throw when it has none: `JSON.stringify` answers
 * `undefined` for an `undefined`, which would print an empty line a reader
 * of --json cannot parse, under exit 0.
 */
function asJson(value: unknown, indent = 2): string {
  const text = JSON.stringify(value, null, indent);
  if (typeof text !== "string") throw new Error("it has no JSON representation");
  return text;
}

/** Writes an error, as the envelope or as its message, and answers its exit code. */
export function refuse(error: ErrorEnvelope, code: number, manner: Pick<Manner, "json">, out: Speaker): number {
  out.error(manner.json ? JSON.stringify(error) : error.message);
  return code;
}

/**
 * An input the schema refused, said in the words it was typed in: each issue
 * names the flag or the argument, never the field behind it.
 */
function namingFlags(operation: Operation, error: ErrorEnvelope): ErrorEnvelope {
  if (error.code !== "amy.input" || !Array.isArray(error.details)) return error;
  const issues = error.details as { message: string; path: string[] }[];
  const said = issues.map((issue) => {
    const [field, ...rest] = issue.path;
    if (field === undefined) return issue.message;
    return `${spelledAs(operation, field)}${rest.length > 0 ? `.${rest.join(".")}` : ""}: ${issue.message}`;
  });
  return { ...error, message: `\`amy ${(operation.cli?.words ?? [operation.id]).join(" ")}\` refused its input: ${said.join("; ")}` };
}

function outputSchemaOf(operation: Operation): Json | undefined {
  if (isStream(operation)) return undefined;
  return jsonSchemaOf(operation.output, "output");
}

function eventSchemaOf(operation: Operation, event: string): Json | undefined {
  if (!isStream(operation) || !Object.hasOwn(operation.events, event)) return undefined;
  return jsonSchemaOf(operation.events[event]!, "output");
}

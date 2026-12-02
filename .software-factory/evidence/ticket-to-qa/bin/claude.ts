// The stand-in agent: the `claude` CLI, doing what a coding agent does to a
// checkout, and printing the envelope amy reads its account out of.
//
// It is scripted rather than clever, and the script is the point: an agent
// that answers the same way every time is what makes the rest of the run
// deterministic. What it does not fake is the effect — it edits real files in
// the real checkout it was handed, so the commit, the push and the gate that
// follow are all doing their actual work.
//
// The one thing it reads out of the prompt is which step it is on, and
// whether the previous attempt was handed back to it, because that handover
// is a promise amy makes and a fake that ignored it would prove nothing.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** What the agent is scripted to do, as the world writes it in `agent.json`. */
interface Script {
  file: string;
  currency: string;
  triage: { clear: boolean; questions: string[] };
  verdicts?: Record<string, string[]>;
  answeredRead?: boolean;
}

/**
 * A usage probe is not a turn: Claude Code answers `get_usage` over the same
 * print-mode stream with no model call and nothing written, and the reader
 * ends this child once it has the answer. Synchronous on purpose: the copied
 * stand-in runs as CJS, where a top-level await does not transform.
 */
if (process.argv.includes("--input-format")) answerUsageProbe();

/** Answers `get_usage` itself, blocking until the reader ends the child. */
function answerUsageProbe(): never {
  const answer = {
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 42, resets_at: new Date(Date.now() + 5 * 3_600_000).toISOString() },
      seven_day: { utilization: 18, resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
    },
  };
  const buffer = Buffer.alloc(64 * 1024);
  let pending = "";
  for (;;) {
    const read = fs.readSync(0, buffer, 0, buffer.length, null);
    if (read === 0) process.exit(0);
    pending += buffer.toString("utf8", 0, read);
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const request = JSON.parse(line) as { request_id?: string; request?: { subtype?: string } };
      const response = request.request?.subtype === "get_usage" ? answer : {};
      process.stdout.write(
        `${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: request.request_id, response } })}\n`,
      );
    }
  }
}

const world = process.env.AMY_E2E_WORLD;
if (!world) {
  process.stderr.write("AMY_E2E_WORLD names no world for this stand-in\n");
  process.exit(1);
}
// One script per repository: the work the ticket names decides the file the
// agent edits, so the stand-in reads the script whose name is the checkout it
// was handed, and falls back to the shared one.
const repoFile = path.basename(process.cwd()) === "acme-gadgets" ? "agent-gadgets.json" : "agent.json";
const scriptFile = path.join(world, repoFile);

if (process.argv.includes("--version")) {
  process.stdout.write("2.0.0 (stand-in)\n");
  process.exit(0);
}

const model = process.argv[process.argv.indexOf("--model") + 1] ?? "";
const prompt = fs.readFileSync(0, "utf-8");
const script = JSON.parse(fs.readFileSync(scriptFile, "utf-8")) as Script;
const file = path.join(process.cwd(), script.file);

const STEPS = [
  { step: "chat", says: "answering the person who runs it, in their chat" },
  { step: "discuss", says: "the work resumes only when they decide" },
  { step: "triage", says: "deciding whether a ticket can be implemented as written" },
  { step: "implement", says: "Implement this ticket in the current repository." },
  { step: "address-threads", says: "left comments on the pull request" },
  { step: "self-review", says: "was implemented in this repository." },
];

const step = STEPS.find((candidate) => prompt.includes(candidate.says))?.step ?? "unknown";
const retry = prompt.includes("A previous attempt did not hold");

/** The commit the tree the agent was handed is at: what a check is about. */
function headHere(): string | undefined {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: process.cwd(), encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

fs.appendFileSync(
  path.join(world, "claude.log"),
  `${JSON.stringify({
    at: new Date().toISOString(),
    step,
    model,
    retry,
    // What the harness asked of the CLI: plan mode is claude's own read-only sandbox.
    readOnly: process.argv.includes("plan"),
    cwd: process.cwd(),
    head: headHere(),
    prompt,
  })}\n`,
);

const append = (line: string): void => fs.appendFileSync(file, `${line}\n`, "utf-8");

/** The thread ids the prompt listed, in the order it listed them. */
function threadsAsked(): string[] {
  return prompt
    .split("\n")
    .map((line) => /^\[([^\]]+)\]/.exec(line)?.[1])
    .filter((threadId): threadId is string => Boolean(threadId));
}

/**
 * The next verdict for a thread, consuming the script.
 *
 * A list rather than a value, because the owner settling a disagreement means
 * the same comment is asked about twice and has to be answered differently
 * the second time. The last entry stays in force after that.
 */
function verdictFor(threadId: string): string | undefined {
  const queued = script.verdicts?.[threadId] ?? ["fixed"];
  const verdict = queued.length > 1 ? queued.shift() : queued[0];
  fs.writeFileSync(scriptFile, `${JSON.stringify(script, null, 2)}\n`, "utf-8");
  return verdict;
}

/** One verdict per thread asked about, consuming the script; `fixed` changes the file. */
function verdictsFor(threadIds: readonly string[]): string {
  const verdicts = threadIds.map((threadId) => {
    const verdict = verdictFor(threadId);
    if (verdict === "fixed") append(`# answered ${threadId}`);
    return {
      threadId,
      verdict,
      note:
        verdict === "fixed"
          ? `changed the code for ${threadId}`
          : `${threadId} asks for something the ticket rules out, this needs the owner`,
    };
  });

  return JSON.stringify({ verdicts });
}

function addressThreads(): string {
  return verdictsFor(threadsAsked());
}

function implement(): string {
  // A round that was handed review comments answers them, in the one place
  // code changes: a fix appends what it answered, and a comment it will not
  // change is a verdict the machine carries to the owner.
  const asked = threadsAsked();
  if (asked.length > 0) return verdictsFor(asked);

  // The first attempt leaves out what the gate insists on. That is not
  // decoration: a red gate is the one path that has to work before any of
  // this is trustworthy, and it has to come from the code being wrong.
  if (retry) {
    append(`currency: ${script.currency}`);
    return "added the currency the total is shown in";
  }

  fs.writeFileSync(file, ["# invoice total", "", "total: sum(line items)"].join("\n") + "\n", "utf-8");
  return "worked out the total from the line items";
}

/**
 * A turn in the chat, answered from the world's `chat.json`: the first rule
 * whose words are in the person's newest message. A rule may hand back the
 * config with a line added, as a block `config apply` reads.
 */
function chat(): string {
  const newest = prompt.slice(prompt.lastIndexOf("Person: ") + "Person: ".length);
  const rules = JSON.parse(fs.readFileSync(path.join(world!, "chat.json"), "utf-8")) as { when: string; answer: string; configLine?: string; configReplace?: [string, string]; commands?: string[]; file?: { name: string; text: string } }[];
  const rule = rules.find((one) => newest.includes(one.when));
  if (!rule) return `I have no scripted answer for: ${newest}`;
  if (rule.file) return writtenIn({ answer: rule.answer, file: rule.file });
  if (rule.configLine === undefined && rule.configReplace === undefined) return rule.answer;
  let config = fs.readFileSync(path.join(process.env.HOME ?? "", ".amy", "config.yaml"), "utf-8").trimEnd();
  if (rule.configReplace) config = config.split(rule.configReplace[0]).join(rule.configReplace[1]);
  if (rule.configLine !== undefined) config = `${config}\n${rule.configLine}`;
  const commands = (rule.commands ?? ["config apply"]).join("\n");
  return `${rule.answer}\n\n\`\`\`config.yaml\n${config}\n\`\`\`\n\n\`\`\`amy\n${commands}\n\`\`\`\n`;
}

/**
 * A chat rule that touches a file: written when the run may write, and read
 * back either way, so a read-only turn answers what it left there.
 */
function writtenIn(rule: { answer: string; file: { name: string; text: string } }): string {
  const file = path.join(process.cwd(), rule.file.name);
  if (!process.argv.includes("plan")) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rule.file.text, "utf-8");
  }
  const held = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : "";
  return `${rule.answer}\n\n${rule.file.name} holds: ${JSON.stringify(held)}`;
}

const ANSWERS: Record<string, () => string> = {
  chat,
  // A discussion turn about work that waits on its owner: answered, and nothing decided.
  discuss: () => "It asks so the rounding is the owner's call. Say /decide when it is settled.",
  triage: () => {
    // The re-read, after somebody answered the question on the ticket: clear.
    // The machine must not re-ask, and the answer it was given is what makes
    // this attempt honest — an answer that never reached the prompt is one
    // the agent would have to guess at.
    if (prompt.includes("answered:")) {
      script.answeredRead = true;
      fs.writeFileSync(scriptFile, `${JSON.stringify(script, null, 2)}\n`, "utf-8");
      return JSON.stringify({ clear: true, questions: [] });
    }

    return JSON.stringify(script.triage);
  },
  implement,
  "address-threads": addressThreads,
  // The review reads the change at the commit it was lent and finds nothing
  // to stop it: what it says still goes back with a red gate, in one round.
  "self-review": () => "The total is worked out from the line items; check the rounding first.\nAPPROVED",
  unknown: () => {
    process.stderr.write(`the stand-in agent does not know this prompt:\n${prompt}\n`);
    process.exit(1);
  },
};

// No answer is scripted for some steps, and a step without one fails the way
// calling a missing answer always has: with exit code 1.
const answer = ANSWERS[step];
if (!answer) {
  process.stderr.write(`the stand-in agent has no answer for the ${step} step\n`);
  process.exit(1);
}
const result = answer();

// The shape `claude -p --output-format json` prints, including the model it
// actually used, which is the full id rather than the alias it was asked for.
process.stdout.write(
  `${JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    api_error_status: null,
    result,
    duration_ms: 1200,
    total_cost_usd: 0.0231,
    usage: {
      input_tokens: 1873,
      output_tokens: 412,
      cache_read_input_tokens: 10240,
      cache_creation_input_tokens: 512,
      cache_creation: { ephemeral_5m_input_tokens: 512, ephemeral_1h_input_tokens: 0 },
    },
    modelUsage: { [`claude-${model || "sonnet"}-4-5[1m]`]: { costUSD: 0.0231 } },
  })}\n`,
);

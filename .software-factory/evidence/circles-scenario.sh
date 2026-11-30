#!/bin/sh
# The `circles` gate's scenario, as a repeatable run.
#
# Drives the built plugin from another process, over a `claude` on the PATH
# that replays a recording one line at a time. What is proven is behaviour: a
# run repeating a failing call is ended at the step that shows it with the rest
# unprinted, a poll whose number moves is read to its result, a message printed
# as two events is one step, the setting off is read to the end, and a child
# that ignores SIGTERM is forced.
#
# Usage: circles-scenario.sh [report-path]
#
# Nothing here needs a credential: the recordings are fixtures.
set -eu

report=${1:-.software-factory/evidence/circles-run.json}
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"

npm run build >/dev/null
npx vitest run \
  plugins/claude/tests/ClaudeHarness.test.ts \
  plugins/claude/tests/lifecycle.test.ts \
  packages/agent-kit/tests/circles.test.ts \
  packages/agent-kit/tests/circles.property.test.ts >/dev/null

node --input-type=module - "$repo" "$report" <<'NODE'
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [repo, report] = process.argv.slice(2);
const core = await import(pathToFileURL(`${repo}/packages/core/dist/index.js`).href);
const claude = await import(pathToFileURL(`${repo}/plugins/claude/dist/index.js`).href);
// The recordings the plugin's own tests read, and the two this gate records
// for itself: a poll that moves and a message printed as two events.
const RECORDINGS = {
  "in-circles": `${repo}/plugins/claude/tests/fixtures/stream-in-circles.jsonl`,
  completed: `${repo}/plugins/claude/tests/fixtures/stream-completed.jsonl`,
  polling: `${repo}/.software-factory/evidence/circles/stream-polling.jsonl`,
  fragmented: `${repo}/.software-factory/evidence/circles/stream-fragmented.jsonl`,
  list: `${repo}/.software-factory/evidence/circles/stream-list.jsonl`,
  "same-error": `${repo}/.software-factory/evidence/circles/stream-same-error.jsonl`,
};

/**
 * A `claude` on the PATH that prints its recording one line at a time,
 * remembering each line it printed and whether it was asked to stop. With
 * `stubborn` it ignores SIGTERM, which is what a wedged CLI does: only the
 * forced kill ends it.
 */
function standIn(root, lines, log, stubborn, delay) {
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "claude");
  const onTerm = stubborn
    ? "process.on('SIGTERM', () => { say('ignored SIGTERM'); });"
    : "process.on('SIGTERM', () => { say('killed'); process.exit(143); });";
  writeFileSync(
    file,
    [
      "#!/usr/bin/env node",
      "const fs = require('node:fs');",
      `const lines = JSON.parse(fs.readFileSync(${JSON.stringify(lines)}, 'utf8'));`,
      `const log = ${JSON.stringify(log)};`,
      "const say = (line) => { fs.appendFileSync(log, `${line}\\n`); if (line.startsWith('{')) process.stdout.write(`${line}\\n`); };",
      onTerm,
      "fs.readFileSync(0, 'utf8');",
      "let index = 0;",
      "const tick = () => {",
      "  if (index >= lines.length) { say('done'); process.exit(0); }",
      "  say(lines[index++]);",
      "  setTimeout(tick, " + delay + ");",
      "};",
      "tick();",
    ].join("\n"),
  );
  chmodSync(file, 0o755);
  return bin;
}

/** One run of the built harness over a recording, and what the stand-in printed. */
async function run(name, options = {}) {
  const { stopInCircles = true, stubborn = false } = options;
  const root = mkdtempSync(path.join(tmpdir(), `amy-circles-${name}-`));
  const recording = RECORDINGS[name];
  const lines = path.join(root, "recording.json");
  writeFileSync(lines, JSON.stringify(readFileSync(recording, "utf8").trim().split("\n")));
  const log = path.join(root, "played.log");
  writeFileSync(log, "");
  const bin = standIn(root, lines, log, stubborn, stubborn ? 400 : 5);
  const path_ = process.env.PATH ?? "";
  process.env.PATH = `${bin}:${path_}`;

  const harness = new claude.ClaudeHarness(new core.NodeCommandRunner(), {
    model: "sonnet",
    timeoutMs: 20_000,
    stopInCircles,
  });
  const watched = await harness.ask("Ticket PROJ-1239: total is wrong", repo);
  process.env.PATH = path_;

  const played = readFileSync(log, "utf8").trim().split("\n");
  return { ...watched, played, printed: played.filter((line) => line.startsWith("{")).length };
}

const assertions = [];
const check = (name, problem, detail) => {
  assertions.push({ type: name, status: problem ? "failed" : "passed" });
  if (problem) throw new Error(`${name}: ${problem}${detail === undefined ? "" : ` (${detail})`}`);
};

// 1. A run that goes in circles is ended at the third step, naming the sign
// and the call, with the rest of the recording never printed.
const circled = await run("in-circles");
check(
  "claude.a_run_in_circles_is_ended",
  circled.run.outcome !== "failed"
    ? `the run read as ${circled.run.outcome}`
    : !circled.text.includes("same_call")
      ? "the failure does not name the sign"
      : !circled.text.includes("npm test")
        ? "the failure does not name the call"
        : !circled.played.includes("killed")
          ? "the run ended itself instead of being ended"
          : circled.printed !== 8
            ? `the stand-in printed ${circled.printed} lines, past the step that showed the loop`
            : undefined,
);
deepStrictEqual(circled.run.tokens, { input: 36, output: 163, cacheRead: 24540, cacheWrite: 0 });
strictEqual(circled.run.costUsd, undefined);

// 2. A poll whose answer moves is progress: the same call, four different
// numbers, read to its result with nothing killed.
const polling = await run("polling");
check(
  "claude.a_poll_that_moves_is_read_to_its_result",
  polling.run.outcome !== "completed"
    ? `the run read as ${polling.run.outcome}`
    : polling.played.includes("killed")
      ? "a run that was making progress was killed"
      : polling.text !== "the build finished"
        ? `the run answered ${JSON.stringify(polling.text)}`
        : undefined,
);
strictEqual(polling.printed, 11);

// 3. A message printed as two events under one id is one step: the run that
// repeated it is ended at the third message, having taken three steps of two
// calls each rather than six of one.
const fragmented = await run("fragmented");
check(
  "claude.a_message_printed_twice_is_one_step",
  fragmented.run.outcome !== "failed"
    ? `the run read as ${fragmented.run.outcome}`
    : !fragmented.text.includes("same_call")
      ? "the failure does not name the sign"
      : !fragmented.text.includes("Read(") || !fragmented.text.includes("Bash(")
        ? "a call of the message was dropped from the step"
        : undefined,
);
// Three messages, each printed twice, each charged once.
deepStrictEqual(fragmented.run.tokens, { input: 30, output: 15, cacheRead: 0, cacheWrite: 0 });

// 4. With the setting off, the same recording is read to its own end and
// nothing is asked of the child.
const unwatched = await run("in-circles", { stopInCircles: false });
check(
  "claude.an_unwatched_run_is_read_to_its_end",
  unwatched.run.outcome !== "completed"
    ? `the run read as ${unwatched.run.outcome}`
    : unwatched.played.includes("killed")
      ? "a run with the setting off was asked to stop"
      : unwatched.printed !== 11
        ? `the stand-in printed ${unwatched.printed} of its 11 lines`
        : undefined,
);

// 5. Six files edited in turn, every one of them answering the same thing:
// new calls with a repeated answer are progress, and the run is read to its
// own result.
const listing = await run("list");
check(
  "claude.new_calls_with_repeated_answers_are_progress",
  listing.run.outcome !== "completed"
    ? `the run read as ${listing.run.outcome}`
    : listing.played.includes("killed")
      ? "a run working through a list was killed"
      : listing.printed !== 15
        ? `the stand-in printed ${listing.printed} of its 15 lines`
        : undefined,
);

// 6. The same error met three times with a success in between: the run is
// failing the same way, which is `same_error`, and it is ended there.
const repeated = await run("same-error");
check(
  "claude.the_same_error_between_successes_is_a_loop",
  repeated.run.outcome !== "failed"
    ? `the run read as ${repeated.run.outcome}`
    : !repeated.text.includes("same_error")
      ? `the failure does not name same_error: ${repeated.text.slice(0, 80)}`
      : !repeated.played.includes("killed")
        ? "the run ended itself instead of being ended"
        : repeated.printed !== 12
          ? `the stand-in printed ${repeated.printed} lines, past the third error`
          : undefined,
);

// 5. A child that ignores SIGTERM is forced, and the run still ends: the
// grace period, not the twenty-second timeout, is what ends it.
const stubborn = await run("in-circles", { stubborn: true });
check(
  "claude.a_child_that_ignores_sigterm_is_forced",
  stubborn.run.outcome !== "failed"
    ? `the run read as ${stubborn.run.outcome}`
    : !stubborn.played.includes("ignored SIGTERM")
      ? "the child was never asked to stop"
      : stubborn.played.includes("done")
        ? "the child finished on its own, so nothing proves the forced kill"
        : undefined,
);

const failed = assertions.filter((one) => one.status === "failed").length;
writeFileSync(
  report,
  `${JSON.stringify(
    {
      scenario: "circles",
      status: failed === 0 ? "passed" : "failed",
      goal: "A Claude run that repeats the same failing call is ended at the step that shows it, through the built plugin, while a run that gives no sign — or whose answers move — is read to its result.",
      artifact: {
        entry: `the built @amykit/plugin-claude from its dist/index.js, over a stand-in claude replaying ${path.relative(repo, path.dirname(RECORDINGS["in-circles"]))}`,
      },
      observed: {
        assertions_run: assertions.length,
        assertions_failed: failed,
        circled: { outcome: circled.run.outcome, lines_printed: circled.printed, tokens: circled.run.tokens },
        polling: { outcome: polling.run.outcome, lines_printed: polling.printed },
        fragmented: { outcome: fragmented.run.outcome, tokens: fragmented.run.tokens },
        unwatched: { outcome: unwatched.run.outcome, lines_printed: unwatched.printed },
        stubborn: { outcome: stubborn.run.outcome, signals: stubborn.played.filter((line) => !line.startsWith("{")) },
        list: { outcome: listing.run.outcome, lines_printed: listing.printed },
        "same-error": { outcome: repeated.run.outcome, lines_printed: repeated.printed },
      },
      assertions,
    },
    null,
    2,
  )}\n`,
);
NODE

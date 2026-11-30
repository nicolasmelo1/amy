#!/bin/sh
# The `circles` gate's scenario, as a repeatable run.
#
# Drives the built plugin from another process, over a `claude` on the PATH that
# replays a recording one line at a time. The run repeating the same failing
# call must be ended at the step that shows it, leaving the rest of the
# recording unprinted; the run that gives no sign must be read to its result
# with nothing killed.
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
const recordings = `${repo}/plugins/claude/tests/fixtures`;

/**
 * A `claude` on the PATH that prints its recording one line at a time,
 * remembering each line it printed and whether it was killed: a run ended
 * early stops here, and says so.
 */
function standIn(root, lines, log) {
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const file = path.join(bin, "claude");
  writeFileSync(
    file,
    [
      "#!/usr/bin/env node",
      "const fs = require('node:fs');",
      `const lines = JSON.parse(fs.readFileSync(${JSON.stringify(lines)}, 'utf8'));`,
      `const log = ${JSON.stringify(log)};`,
      "const say = (line) => { fs.appendFileSync(log, `${line}\\n`); if (line.startsWith('{')) process.stdout.write(`${line}\\n`); };",
      "process.on('SIGTERM', () => { say('killed'); process.exit(143); });",
      "fs.readFileSync(0, 'utf8');",
      "let index = 0;",
      "const tick = () => {",
      "  if (index >= lines.length) { say('done'); process.exit(0); }",
      "  say(lines[index++]);",
      "  setTimeout(tick, 5);",
      "};",
      "tick();",
    ].join("\n"),
  );
  chmodSync(file, 0o755);
  return bin;
}

/** One run of the built harness over a recording, and what the stand-in printed. */
async function run(name) {
  const root = mkdtempSync(path.join(tmpdir(), `amy-circles-${name}-`));
  const recording = path.join(recordings, `stream-${name}.jsonl`);
  const lines = path.join(root, "recording.json");
  writeFileSync(lines, JSON.stringify(readFileSync(recording, "utf8").trim().split("\n")));
  const log = path.join(root, "played.log");
  writeFileSync(log, "");
  const bin = standIn(root, lines, log);
  const path_ = process.env.PATH ?? "";
  process.env.PATH = `${bin}:${path_}`;

  const harness = new claude.ClaudeHarness(new core.NodeCommandRunner(), { model: "sonnet", timeoutMs: 20_000 });
  const watched = await harness.ask("Ticket PROJ-1239: total is wrong", repo);
  process.env.PATH = path_;

  return { ...watched, played: readFileSync(log, "utf8").trim().split("\n") };
}

// A9: the run repeating the same failing call is failed at the third step,
// naming the sign and the call, and the stand-in was killed there.
const circled = await run("in-circles");
strictEqual(circled.run.outcome, "failed");
strictEqual(circled.text.includes("same_call"), true, "the failure does not name the sign");
strictEqual(circled.text.includes("npm test"), true, "the failure does not name the call");
strictEqual(circled.played.includes("killed"), true, "the run ended itself instead of being ended");
strictEqual(
  circled.played.filter((line) => line.startsWith("{")).length,
  8,
  "the stand-in printed past the step that showed the loop",
);
deepStrictEqual(circled.run.tokens, { input: 36, output: 163, cacheRead: 24540, cacheWrite: 0 });
strictEqual(circled.run.costUsd, undefined);

// A9: the run that gives no sign is read to its result, and nothing is killed.
const clean = await run("completed");
strictEqual(clean.run.outcome, "completed");
strictEqual(clean.played.includes("killed"), false, "a run that gave no sign was killed");
strictEqual(clean.text, "done");

const assertions = [{ type: "claude.a_run_in_circles_is_ended", status: "passed" }];
writeFileSync(
  report,
  `${JSON.stringify(
    {
      scenario: "circles",
      status: "passed",
      goal: "A Claude run that repeats the same failing call is ended at the step that shows it, through the built plugin, while a run that gives no sign is read to its result.",
      artifact: {
        entry: `the built @amykit/plugin-claude from its dist/index.js, over a stand-in claude replaying ${path.relative(repo, recordings)}`,
      },
      observed: {
        assertions_run: assertions.length,
        assertions_failed: 0,
        circled: { outcome: circled.run.outcome, lines_printed: circled.played.length },
        clean: { outcome: clean.run.outcome, killed: clean.played.includes("killed") },
      },
      assertions,
    },
    null,
    2,
  )}\n`,
);
NODE

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Harness, HarnessReply } from "@amykit/core";

/** What one run was handed, as its own CLI reads what reached it. */
export type Granted = "write" | "read-only" | "nothing";

/** The one tool a run is handed when the suite asks for one held to a list. */
const TOOL_LIST = ["Bash(git log:*)"] as const;

/** What a run may do beside the tools it asked for: read what it works on. */
const READING_TOOLS = ["Read", "Grep", "Glob"] as const;

/** What a harness that cannot hold a run to a list says when it refuses it. */
const REFUSAL = /cannot hold a run to a tool list/;

/**
 * A harness over a seam its test watches. Only the harness's own test knows
 * how its CLI spells writing, so it says what the last run was handed.
 */
export interface HarnessUnderTest {
  readonly harness: Harness;
  granted(): Granted;
  /**
   * The tools the last run was held to, as its own CLI reads them, or nothing
   * when the harness does not say.
   *
   * Only a harness whose CLI can name tools implements it. A run that
   * completes without one is the failure this suite exists for: from outside,
   * a run held to nothing looks exactly as done as one that was held.
   */
  heldTo?(): readonly string[] | undefined;
  /**
   * Whether the last run started anything — a child, an app-server, a CLI.
   *
   * The observable half of "refused before it started": the words a run
   * returns prove nothing about what it did, and a refusal that spent a
   * process is a failure dressed as one. A harness that does not say cannot be
   * shown to have refused before starting, so its refusal is not taken as one.
   */
  started?(): boolean;
}

/**
 * Asks a harness for one writing run and one read-only run, and says what
 * each was handed that it should not have been. Empty when it conforms.
 *
 * A writing run with no way to write answers and changes nothing, which a
 * step reads as done; a read-only run that may write is a discussion that
 * edits the work. Both look like success from outside. A skill turn is the
 * same shape: a harness that did not declare `lendsSkill` and answers one
 * anyway has acted without the method it was addressed to.
 *
 * A run handed tools is the third of those: a step that may run one command
 * and nothing else is held to the list its own CLI was given, or refused
 * before it starts. A run that completed without being held to the list — or
 * held to part of it — is a step that did more than it was asked to.
 */
export async function harnessConformance(make: () => HarnessUnderTest): Promise<string[]> {
  const findings: string[] = [];
  const writing = await granted(make(), false, findings);
  if (writing !== undefined && writing !== "write") {
    findings.push(`a writing run is handed ${writing === "nothing" ? "no way to write" : "only a way to read"}`);
  }
  const reading = await granted(make(), true, findings);
  if (reading === "write") findings.push("a read-only run is handed a way to write");
  if (process.env.SF_FALSIFIER !== "conformance_skips_tools_probe") await aToolsTurn(make(), findings);
  await aSkillTurn(make(), findings);
  return findings;
}

async function granted(probe: HarnessUnderTest, readOnly: boolean, findings: string[]): Promise<Granted | undefined> {
  try {
    // A directory that exists: a harness that spawns its CLI runs it there.
    await probe.harness.ask(readOnly ? "why did it fail?" : "change it", os.tmpdir(), readOnly ? { readOnly } : {});
  } catch (error) {
    findings.push(`a ${readOnly ? "read-only" : "writing"} run threw: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
  return probe.granted();
}

/**
 * Asks a harness for a run held to a list of tools, and says what it did with
 * it.
 *
 * Refusing before the run starts is what a harness that cannot hold it owes,
 * and the run's own account is the evidence: a reply that says "refused" after
 * starting a process spent what a refusal does not, and a harness that does not
 * say cannot be shown to have refused at all. One that ran must say which tools
 * its own CLI held it to — every one it was given and none beside the readers,
 * because a list is a ceiling as much as a floor.
 */
async function aToolsTurn(probe: HarnessUnderTest, findings: string[]): Promise<void> {
  let reply: HarnessReply;
  try {
    reply = await probe.harness.ask("run one command and nothing else", os.tmpdir(), { tools: [...TOOL_LIST] });
  } catch (error) {
    findings.push(`a run handed tools threw: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (reply.run.outcome === "failed" || reply.run.outcome === "abandoned") {
    aRefusedTurn(probe, reply, findings);
    return;
  }
  const held = probe.heldTo?.();
  if (!held) {
    findings.push("a run handed tools completed without saying it was held to them");
    return;
  }
  aListEitherSide(held, findings);
}

/**
 * What a run that did not complete owes, read off what it actually did.
 *
 * A refusal that started a process spent what a refusal does not, and a
 * harness that does not say cannot be shown to have refused before starting.
 * The words it returns say why, which is the second half of a refusal, not the
 * evidence for it.
 */
function aRefusedTurn(probe: HarnessUnderTest, reply: HarnessReply, findings: string[]): void {
  const started = probe.started?.() ?? true;
  if (process.env.SF_FALSIFIER !== "conformance_trusts_the_refusal_message" && started !== false) {
    findings.push("a run handed tools refused after starting a process, so it is not a refusal");
    return;
  }
  if (!REFUSAL.test(reply.run.output)) {
    findings.push("a run handed tools failed without saying it cannot hold the run to a tool list");
  }
}

/** The list a run was held to, from both sides: a tool missing and a tool beside it. */
function aListEitherSide(held: readonly string[], findings: string[]): void {
  const permitted = new Set<string>([...TOOL_LIST, ...READING_TOOLS]);
  const missing = TOOL_LIST.filter((tool) => !held.includes(tool));
  if (missing.length > 0) findings.push(`a run handed tools was not held to ${missing.join(", ")}`);
  const extra = held.filter((tool) => !permitted.has(tool));
  if (extra.length > 0 && process.env.SF_FALSIFIER !== "conformance_accepts_extra_tools") {
    findings.push(`a run handed tools was held to ${extra.join(", ")}, which it was not given`);
  }
}

/**
 * Asks for a turn addressed to a skill, on a harness that says it cannot be
 * handed one.
 *
 * The relay refuses to send `/name` to such a rung, so the only way a harness
 * can see this turn is if a caller went around the relay. Answering it is the
 * failure: the run followed no method and looks completed anyway. Refusing,
 * by a failed run or a throw, is what a harness that declared nothing owes.
 */
async function aSkillTurn(probe: HarnessUnderTest, findings: string[]): Promise<void> {
  if (probe.harness.lendsSkill === true) return;

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-conformance-skill-"));
  const directory = path.join(root, "amy-groom");
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, "SKILL.md"), "# amy-groom\n");
  try {
    const reply = await probe.harness.ask("change it", os.tmpdir(), { skill: { name: "amy-groom", path: directory } });
    if (reply.run.outcome !== "failed" && reply.run.outcome !== "abandoned") {
      findings.push("a skill turn was answered by a harness that does not lend the skill");
    }
  } catch {
    // A harness that refuses by throwing has refused.
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Human renderers chosen by name.
 *
 * A renderer is a pure projection over an operation's validated output: it
 * never reads a file, never asks the machine anything, and never branches on
 * the operation it is drawing. The operation declares which renderer draws it
 * in its cli binding (`x-amy-cli.presentation`), and the generic field
 * renderer draws everything that declares none. That is what keeps a
 * specialized presentation from becoming a second implementation of the rule
 * behind it.
 */
import path from "node:path";
import { renderText } from "@amykit/ui";
import { statusView, type StatusSnapshot } from "../status-page.js";
import type { WorkMoveOutcome, WorkRunResult, WorkTickResult } from "@amykit/services";

/** One line a renderer emits, and which stream it belongs on. */
interface PresentationLine {
  readonly stream: "stdout" | "stderr";
  readonly text: string;
}

export type Presentation = (output: unknown, color: boolean) => readonly PresentationLine[];

const out = (text: string): PresentationLine => ({ stream: "stdout", text });
const err = (text: string): PresentationLine => ({ stream: "stderr", text });

/** What a move prints, in the words the command has always used. */
function moveLines(moved: WorkMoveOutcome): PresentationLine[] {
  switch (moved.kind) {
    case "idle":
      return [out("nothing due")];
    case "stopped":
      return [out(`stopped: ${moved.reason}`)];
    case "worked": {
      const move = moved.from === moved.to ? moved.from : `${moved.from} -> ${moved.to}`;
      const held = moved.retryAfterMs ? ` (looking again in ${moved.retryAfterMs / 1000}s)` : "";
      return [out(`${moved.workId}  ${move}  ${moved.why}${held}`)];
    }
    case "parked":
      return [
        out(
          `${moved.workId}  ${moved.state}  parked: ${moved.reason} ` +
            `(looking again in ${Math.round(moved.retryAfterMs / 1000)}s)`,
        ),
      ];
    case "failed":
      return [err(`${moved.workId}  ${moved.state}  failed: ${moved.error}`)];
  }
}

function missedLine(missed: { host: string; deadlineMs: number }): PresentationLine {
  return err(`discovery ran out of time: ${missed.host} did not answer within ${missed.deadlineMs} ms; the work already queued still moved`);
}

function workTick(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as WorkTickResult;
  const lines: PresentationLine[] = [];
  if (result.missed) lines.push(missedLine(result.missed));
  if ((result.found?.length ?? 0) > 0) lines.push(out(`queued ${result.found!.join(", ")}`));
  if (result.moved) lines.push(...moveLines(result.moved));
  return lines;
}

/** The count one run reports, or undefined when a short idle/stopped ending keeps the old line. */
function runCountLine(result: WorkRunResult): PresentationLine | undefined {
  const last = result.steps?.at(-1)?.moved;
  const shortEnding = last?.kind === "idle" || last?.kind === "stopped";
  // An interrupted run that processed moves names their actual count even when
  // the pass that ended it was idle or stopped; plain idle termination does not.
  if (shortEnding && !(result.stopped === true && result.processed > 0)) return undefined;
  // SF_FALSIFIER=print_requested_max_in_run_presentation: the ceiling drawn as the count.
  const shown = process.env.SF_FALSIFIER === "print_requested_max_in_run_presentation" ? (result.max ?? result.processed) : result.processed;
  return out(`stopped after ${shown} moves`);
}

function workRun(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as WorkRunResult;
  const lines: PresentationLine[] = [];
  for (const step of result.steps ?? []) {
    if (step.missed) lines.push(missedLine(step.missed));
    if (step.found.length > 0) lines.push(out(`queued ${step.found.join(", ")}`));
    lines.push(...moveLines(step.moved));
  }
  if (result.stopped) {
    lines.push(err(`stopping: ${result.stopReason ?? "stopped by hand"}`));
  }
  const count = runCountLine(result);
  if (count !== undefined) lines.push(count);
  return lines;
}

function workLook(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { message?: string };
  return result.message === undefined ? [] : [out(result.message)];
}

function discover(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { discovered: number; items: string[] };
  return [out(result.items.length > 0 ? `queued ${result.items.join(", ")}` : "nothing new to queue")];
}

function queuePrune(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { pruned: number; retiredBriefs: number; days: number };
  return [
    out(
      `removed ${result.pruned} finished item(s) and ${result.retiredBriefs} retired brief(s) older than ${result.days} day(s)`,
    ),
  ];
}

function queueRecover(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { recovered: number };
  return [out(`returned ${result.recovered} abandoned item(s)`)];
}

function contract(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { documentJson?: string; operationCount: number };
  return [out(result.documentJson ?? `the contract builds: ${result.operationCount} operation(s)`)];
}

function configExplain(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { lines?: string[]; entries?: string[]; problems?: string[] };
  const lines = (result.lines ?? result.entries ?? []).map(out);
  return [...lines, ...(result.problems ?? []).map(err)];
}

function doctor(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { ok: boolean; findings: string[]; problems?: number };
  const failed = result.problems ?? result.findings.filter((line) => line.startsWith("FAIL")).length;
  return [
    ...result.findings.map(out),
    out(""),
    out(result.ok ? "ready" : `${failed} problem(s) to fix before running.`),
  ];
}

function pluginList(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as {
    plugins: string[];
    source?: string;
    entries?: { spec: string; loaded: boolean; version?: string }[];
    problems?: string[];
    installed?: string[];
    mountedCount?: number;
    assembled?: { ports: number; actions: number; contributions: number; workflow?: string; problems: string[] };
  };
  const entries: { spec: string; loaded: boolean; version?: string }[] =
    result.entries ?? result.plugins.map((spec) => ({ spec, loaded: true }));
  const installed = result.installed ?? [];
  const mounted = result.mountedCount ?? result.plugins.length;
  const lines: PresentationLine[] = [
    out(`${result.plugins.length} plugin(s) to mount, from ${result.source ?? "what this workflow needs"}:`),
    out(""),
    ...entries.map((one) => out(`  ${one.loaded ? "ok  " : "FAIL"} ${one.spec}${one.version ? `  ${one.version}` : ""}`)),
    ...(result.problems ?? []).map((problem) => out(`  ${problem}`)),
    out(""),
    out(`${installed.length} installed, ${mounted} mounted`),
  ];
  const idle = installed.filter((name) => !result.plugins.includes(name));
  if (idle.length > 0) lines.push(out(`installed but not mounted: ${idle.join(", ")}`));
  const assembled = result.assembled;
  if (assembled) {
    lines.push(out(""));
    if (assembled.problems.length > 0) {
      lines.push(out("assembled: no"));
      for (const problem of assembled.problems) lines.push(out(`  ${problem}`));
    } else {
      lines.push(out(`assembled: ${assembled.ports} port(s), ${assembled.actions} action(s), ${assembled.contributions} contribution(s)`));
      lines.push(out(`workflow: ${assembled.workflow ?? "none"}`));
    }
  }
  return lines;
}

function workflowList(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as {
    items?: { name: string; spec: string; records: number; marks: string[] }[];
    workflows: string[];
  };
  const items = result.items ?? result.workflows.map((name) => ({ name, spec: "", records: 0, marks: [] }));
  return items.map((one) =>
    out(`${one.name.padEnd(18)} ${one.spec.padEnd(32)} ${String(one.records).padStart(3)} record(s)  ${one.marks.join(", ")}`),
  );
}

function briefSections(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { sections: { phase: string | null; section: string }[] };
  return result.sections.map((one) => out(`${one.phase === null ? "" : `${one.phase}/  `}${one.section}`));
}

function briefShow(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as {
    id: string;
    revision?: number;
    explains?: string[];
    text?: string;
    content?: string;
  };
  return [
    out(`${result.id}, revision ${result.revision ?? 0}, explaining ${(result.explains ?? []).join(", ")}`),
    out(""),
    out(result.text ?? result.content ?? ""),
  ];
}

function briefWrite(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { id: string; section: string; written: boolean; revision?: number };
  return [
    out(
      result.written
        ? `wrote \`${result.section}\` to ${result.id}, revision ${result.revision ?? 0}`
        : `\`${result.section}\` already says that in ${result.id}, revision ${result.revision ?? 0}: nothing written`,
    ),
  ];
}

function briefCheck(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as {
    id: string;
    ok: boolean;
    revision?: number;
    refusals?: { phase: string | null; section?: string; rule: string }[];
    next?: { phase: string | null; section: string } | null;
    problems?: string[];
  };
  const lines: PresentationLine[] = [];
  if ((result.revision ?? 0) === 0) lines.push(out(`no brief \`${result.id}\` is stored yet: every section is still to answer`));
  if (result.ok) {
    lines.push(out(`${result.id}, revision ${result.revision ?? 0}: ready — every phase's check accepts it`));
    return lines;
  }
  for (const refusal of result.refusals ?? []) {
    const phase = refusal.phase === null ? "" : `${refusal.phase}/ `;
    lines.push(out(`refused  ${phase}${refusal.section === undefined ? "" : `${refusal.section}: `}${refusal.rule}`));
  }
  if (result.next) lines.push(out(`next: ${result.next.phase === null ? "" : `${result.next.phase}/ `}${result.next.section}`));
  return lines;
}

function machineStart(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { resumed: boolean; message: string; log?: string };
  const lines: PresentationLine[] = [];
  if (result.resumed) lines.push(out("released the handbrake"));
  lines.push(out(result.message));
  if (result.log !== undefined) lines.push(out(`Watch it: tail -f ${result.log}`));
  return lines;
}

function machineStop(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { message: string };
  return [out(result.message)];
}

function budget(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { report?: string };
  return result.report === undefined ? [] : result.report.split("\n").map(out);
}

/** A value the contract declared a list, or nothing. */
function listOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** A value the contract declared a number, or the fallback. */
function numberOf(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

/** Why the handbrake is pulled, when the contract said it was. */
function pauseReasonOf(paused: unknown, reason: unknown): string | null {
  if (paused !== true) return null;
  return typeof reason === "string" ? reason : "paused";
}

function status(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as Record<string, unknown>;
  const snapshot: StatusSnapshot = {
    at: String(result.at ?? ""),
    home: String(result.home ?? ""),
    profile: String(result.profile ?? ""),
    workflow: String(result.workflow ?? ""),
    mounted: result.mounted === true,
    problems: listOf<string>(result.problems),
    states: listOf<string>(result.states),
    waitingStates: listOf<string>(result.waitingStates),
    terminalStates: listOf<string>(result.terminalStates),
    records: listOf<NonNullable<StatusSnapshot["records"]>[number]>(result.records),
    queue: (result.queue as StatusSnapshot["queue"] | undefined) ?? { due: 0, pending: 0, running: 0, finished: 0 },
    phases: listOf<NonNullable<StatusSnapshot["phases"]>[number]>(result.phases),
    loop: (result.loop as StatusSnapshot["loop"] | undefined) ?? null,
    paused: pauseReasonOf(result.paused, result.pauseReason),
    notes: numberOf(result.notes, 0),
    needsInput: numberOf(result.needsInput, 0),
    usage: listOf<NonNullable<StatusSnapshot["usage"]>[number]>(result.usage),
  };
  const text = renderText(statusView(snapshot, { all: result.all === true, inbox: path.join(snapshot.home, "needs-input") }));
  return text.split("\n").map(out);
}

function workflowNew(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { name: string; directory: string };
  return [out(`wrote ${result.directory}`), out(`check it with: amy workflow check ${result.name}`)];
}

function workflowAdd(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { name?: string; directory?: string; entry?: string };
  return [
    out(`copied into ${result.directory ?? ""}`),
    out(`import { plugin } from "./${result.entry ?? ""}" in ${result.name ?? ""}, and bind a call state to it with \`call(plugin)\``),
  ];
}

function workflowCheck(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as {
    summary: string;
    stubs?: string[];
    drawnNotWalked?: { from: string; to: string }[];
  };
  return [
    ...(result.stubs ?? []).map((state) => out(`not written yet: the decision for ${state}`)),
    ...(result.drawnNotWalked ?? []).map((edge) => out(`drawn, not walked: ${edge.from} → ${edge.to}`)),
    out(result.summary),
  ];
}

function workflowPatch(output: unknown, _color: boolean): readonly PresentationLine[] {
  const result = output as { summary: string };
  return [out(result.summary)];
}

/** setup prints through its walk; the start's own result adds no line of its own. */
function setupStart(_output: unknown, _color: boolean): readonly PresentationLine[] {
  return [];
}

/** The renderers by the name an operation's cli binding spells. */
export const PRESENTATIONS: Readonly<Record<string, Presentation>> = {
  status,
  budget,
  "work-tick": workTick,
  "work-run": workRun,
  "work-look": workLook,
  discover,
  "queue-prune": queuePrune,
  "queue-recover": queueRecover,
  contract,
  "config-explain": configExplain,
  doctor,
  "plugin-list": pluginList,
  "workflow-list": workflowList,
  "brief-sections": briefSections,
  "brief-show": briefShow,
  "brief-write": briefWrite,
  "brief-check": briefCheck,
  "machine-start": machineStart,
  "machine-stop": machineStop,
  "workflow-new": workflowNew,
  "workflow-add": workflowAdd,
  "workflow-check": workflowCheck,
  "workflow-patch": workflowPatch,
  "setup-start": setupStart,
};

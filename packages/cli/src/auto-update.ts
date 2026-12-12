import fs from "node:fs";
import path from "node:path";
import { createExclusively, processAlive, takeLock, writeAtomically } from "@amykit/core";
import type { HeldLock } from "@amykit/core";
import { AmyConfig } from "./config.js";

/** The per-profile count belongs beside the profile's other durable state. */
export function autoUpdatePath(home: string, profile: string): string {
  return path.join(home, "workflows", profile, "auto-update.json");
}

/** A due daemon update is held until the child has fully exited. */
function daemonUpdatePath(home: string, profile: string): string {
  return path.join(home, "workflows", profile, "auto-update-daemon");
}

/** The claims this process is holding, by the file each one published. */
const claims = new Map<string, HeldLock>();

function readRuns(home: string, profile: string): number {
  try {
    const parsed = JSON.parse(fs.readFileSync(autoUpdatePath(home, profile), "utf8")) as { runs?: unknown };
    return typeof parsed.runs === "number" && Number.isSafeInteger(parsed.runs) && parsed.runs >= 0
      ? parsed.runs
      : 0;
  } catch {
    return 0;
  }
}

function writeRuns(home: string, profile: string, runs: number): void {
  const file = autoUpdatePath(home, profile);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ runs }, null, 2)}\n`, "utf8");
}

export interface AutoUpdateInvocation {
  home: string;
  profile: string;
  config: AmyConfig;
  update: () => Promise<number>;
  work: () => Promise<void>;
}

export interface ScheduledAutoUpdate {
  due: boolean;
  timing: "before" | "after";
}

/** Records one invocation and tells its caller whether an update is due. */
export function beginAutoUpdateInvocation(home: string, profile: string, config: AmyConfig): ScheduledAutoUpdate {
  const runs = readRuns(home, profile) + 1;
  writeRuns(home, profile, runs);
  return {
    due: config.autoUpdate.enabled && runs % config.autoUpdate.everyRuns === 0,
    timing: config.autoUpdate.timing,
  };
}

/** Remembers an after-timed daemon update until the parent stops its child. */
export function markDaemonUpdate(home: string, profile: string): void {
  const file = daemonUpdatePath(home, profile);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeDue(file);
}

/** Whether an exited daemon still has a reaper-owned update to run. */
export function hasDaemonUpdate(home: string, profile: string): boolean {
  const file = daemonUpdatePath(home, profile);
  return fs.existsSync(file) || fs.existsSync(`${file}.claiming`) || fs.existsSync(`${file}.claimed`);
}

/**
 * Takes a due after-timed daemon update exactly once, retaining its claim
 * while it runs.
 *
 * The claim is core's lock, so a starter that read a stale owner cannot act
 * on it: the tombstone decides one recoverer, and what an owner left behind
 * is read from the take itself. A take that buried an abandoned claim
 * recovered a due its owner consumed and never ran; a take that found the
 * claim free has nothing to recover, whatever the claim said a moment
 * earlier, because that owner finished, released and left no due behind.
 */
export function takeDaemonUpdate(home: string, profile: string): boolean {
  const file = daemonUpdatePath(home, profile);
  if (stagingBlocks(file)) return false;
  const claim = `${file}.claimed`;
  const lock = takeLock(claim);
  if (!lock) return false;
  if (!fs.existsSync(file)) {
    // Nothing is due. Only a claim taken over from a gone owner consumed one
    // nobody ran; a claim found free was released by an owner that finished.
    if (!lock.takeover) {
      lock.release();
      return false;
    }
    writeDue(file);
  }
  fs.rmSync(file, { force: true });
  claims.set(claim, lock);
  return true;
}

/** Returns an abandoned claim to due state without stealing a live updater. */
function stagingBlocks(file: string): boolean {
  const staging = `${file}.claiming`;
  if (!fs.existsSync(staging)) return false;
  if (processAlive(legacyOwner(staging))) return true;
  try {
    fs.rmSync(staging, { force: true });
  } catch {
    // Another recovery settled the stale marker first.
  }
  return false;
}

/** A marker an older amy wrote names its pid on the first line; a lock names it in JSON. */
function legacyOwner(marker: string): number {
  try {
    const text = fs.readFileSync(marker, "utf8").trim();
    if (text.startsWith("{")) return Number((JSON.parse(text) as { pid?: unknown }).pid);
    return Number.parseInt(text, 10);
  } catch {
    return Number.NaN;
  }
}

/** Releases the durable reaper claim only after the scheduled update settled. */
function finishDaemonUpdate(home: string, profile: string): void {
  releaseClaim(`${daemonUpdatePath(home, profile)}.claimed`);
}

/** Makes a claimed update due again when a shared daemon boundary blocked it. */
function retryDaemonUpdate(home: string, profile: string): void {
  const file = daemonUpdatePath(home, profile);
  // Written while the claim is still held: no other starter can take the same
  // due between this marker and the release.
  writeDue(file);
  releaseClaim(`${file}.claimed`);
}

/** Lets go of a claim this process holds, and only that one. */
function releaseClaim(claim: string): void {
  const lock = claims.get(claim);
  claims.delete(claim);
  lock?.release();
}

/** The update's own status when it rolled packages back and a restore failed. */
export const ROLLBACK_FAILED = 3;

/** An update that threw before it could say what it left: state unknown. */
export const UPDATE_UNFINISHED = 2;

/**
 * One claimed update's outcome.
 *
 * `code` is the update's exit status: 0 settled, `ROLLBACK_FAILED` left the
 * machine half-moved, anything else failed after a clean rollback. The due
 * survives only a half-move, so the next start is refused for the same reason.
 */
export interface Settlement {
  readonly ran: boolean;
  readonly code: number;
}

/** The one sequence a claimed update runs: update, then finish or retry. */
export async function settleClaimedDaemonUpdate(
  home: string,
  profile: string,
  update: () => Promise<number>,
): Promise<Settlement> {
  let code: number;
  try {
    code = await update();
  } catch (error) {
    // An update that threw did not finish either: the claim must not stay
    // held by a process whose child is gone, and the due must not be lost.
    code = UPDATE_UNFINISHED;
    recordUnsafeInstallation(home, `the update did not finish: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (code === 0) {
    const result = updateResult(home);
    if (result?.outcome === "unsafe") {
      recordUnsafeInstallation(home, result.reason ?? "the update left the installation unsafe");
      retryDaemonUpdate(home, profile);
      return { ran: true, code: UPDATE_UNFINISHED };
    }
    finishDaemonUpdate(home, profile);
    finishInstallationUpdate(home);
    return { ran: true, code };
  }
  const result = updateResult(home);
  if (code === 1 && result?.outcome === "clean") {
    // The update itself said it put every move back; only that is a clean
    // rollback. A bare nonzero is not evidence of one.
    finishDaemonUpdate(home, profile);
    finishInstallationUpdate(home);
    return { ran: true, code };
  }
  // Half-moved, unknown, or an exit that did not say: none is a version that
  // booted. Keep the due so the next start refuses for the same reason.
  recordUnsafeInstallation(home, result?.reason ?? (code === ROLLBACK_FAILED ? "a rollback failed" : "the update did not finish"));
  retryDaemonUpdate(home, profile);
  return { ran: true, code: code === ROLLBACK_FAILED ? ROLLBACK_FAILED : UPDATE_UNFINISHED };
}

/** Settles an interrupted after-daemon update before a new daemon starts. */
export async function settleDaemonUpdate(home: string, profile: string, update: () => Promise<number>): Promise<boolean> {
  if (!hasDaemonUpdate(home, profile)) return true;
  // A stale staging claim can be the last marker. Recovery removes it, so a
  // failed take is settled when no due or claim marker remains to be claimed.
  if (!takeDaemonUpdate(home, profile)) return !hasDaemonUpdate(home, profile);
  const settled = await settleClaimedDaemonUpdate(home, profile, update);
  if (settled.code === ROLLBACK_FAILED || settled.code === UPDATE_UNFINISHED) {
    throw new Error(unsafeInstallationMessage(unsafeInstallation(home) ?? recordUnsafeInstallation(home, "the update did not finish")));
  }
  if (settled.code !== 0) {
    console.error(`the scheduled update for ${profile} failed (exit ${settled.code}); the marker is dropped, and the daemon starts on the version that booted`);
  }
  return true;
}

/** One package an update was about to move, and the version it can go back to. */
export interface InstallationMove {
  readonly name: string;
  readonly have: string;
  readonly root: "plugins" | "install";
  readonly spec?: string;
}

/** What an update wrote before it began moving packages, so a kill leaves a trace. */
export interface InstallationJournal {
  readonly at: string;
  readonly moving: readonly InstallationMove[];
}

/** Why the installation cannot be trusted, and the commands that put it back. */
export interface UnsafeInstallation {
  readonly at: string;
  readonly reason: string;
  readonly restore: readonly string[];
}

/** What an unsafe installation refuses with, restore commands included. */
export function unsafeInstallationMessage(unsafe: UnsafeInstallation): string {
  return `the installation is unsafe: ${unsafe.reason}. Restore with: ${unsafe.restore.join("; ")}, then run \`amy update\` to verify`;
}

function journalPath(home: string): string {
  return path.join(home, "installation-update.json");
}

function unsafePath(home: string): string {
  return path.join(home, "installation-unsafe.json");
}

function readState<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return undefined;
  }
}

function writeState(file: string, value: unknown): void {
  writeAtomically(file, `${JSON.stringify(value, null, 2)}\n`);
}

function restoreOf(moving: readonly InstallationMove[]): string[] {
  return moving.map((one) => `npm install ${one.name}@${one.have}`);
}

/** Writes the journal before the first package moves, so a signal leaves a trace. */
export function beginInstallationUpdate(home: string, moving: readonly InstallationMove[]): void {
  writeState(journalPath(home), { at: new Date().toISOString(), moving });
}

/** Removes the journal once the update has settled safely, either way. */
export function finishInstallationUpdate(home: string): void {
  fs.rmSync(journalPath(home), { force: true });
}

/** The journal an interrupted update left, if any. */
export function installationJournal(home: string): InstallationJournal | undefined {
  return readState<InstallationJournal>(journalPath(home));
}

/** Records an installation that cannot be trusted, once; its first reason wins. */
export function recordUnsafeInstallation(home: string, reason: string): UnsafeInstallation {
  const recorded = readState<UnsafeInstallation>(unsafePath(home));
  if (recorded) return recorded;
  const journal = installationJournal(home);
  const unsafe: UnsafeInstallation = {
    at: new Date().toISOString(),
    reason,
    restore: restoreOf(journal?.moving ?? []),
  };
  writeState(unsafePath(home), unsafe);
  return unsafe;
}

/** The unsafe installation this machine holds, including a journal a kill left. */
export function unsafeInstallation(home: string): UnsafeInstallation | undefined {
  const recorded = readState<UnsafeInstallation>(unsafePath(home));
  if (recorded) return recorded;
  const journal = installationJournal(home);
  if (!journal) return undefined;
  return { at: journal.at, reason: "an update started and did not finish", restore: restoreOf(journal.moving) };
}

/** Clears both the unsafe record and its journal, after a verified recovery. */
export function clearUnsafeInstallation(home: string): void {
  fs.rmSync(unsafePath(home), { force: true });
  finishInstallationUpdate(home);
}

/** What an update process itself recorded before it exited. */
interface UpdateResult {
  readonly at: string;
  readonly outcome: "clean" | "unsafe";
  readonly reason?: string;
}

function resultPath(home: string): string {
  return path.join(home, "installation-result.json");
}

/** Records the update's own outcome; a signal kill leaves no result at all. */
export function recordUpdateResult(home: string, outcome: "clean" | "unsafe", reason?: string): void {
  writeState(resultPath(home), { at: new Date().toISOString(), outcome, ...(reason === undefined ? {} : { reason }) });
}

/** The last update's own outcome, if it got far enough to write one. */
function updateResult(home: string): UpdateResult | undefined {
  return readState<UpdateResult>(resultPath(home));
}

/** Forgets a previous run's outcome before a new update writes its own. */
export function clearUpdateResult(home: string): void {
  fs.rmSync(resultPath(home), { force: true });
}

/** The status an update's exit means: a signal is never a clean rollback. */
export function updateExitStatus(code: number | null, signal: NodeJS.Signals | null): number {
  if (signal !== null) return UPDATE_UNFINISHED;
  return code ?? UPDATE_UNFINISHED;
}

/** A due marker is created, never overwritten, so a second writer adds nothing. */
function writeDue(file: string): void {
  createExclusively(file, "due\n");
}

/**
 * Counts one lifecycle invocation, then places a due update at its requested
 * boundary. The count is written before the update so a failed attempt remains
 * an invocation after a restart rather than becoming due forever.
 */
export async function runWithAutoUpdate({ home, profile, config, update, work }: AutoUpdateInvocation): Promise<void> {
  const schedule = beginAutoUpdateInvocation(home, profile, config);

  if (schedule.due && schedule.timing === "before") await updateOrThrow(update);
  await work();
  if (schedule.due && schedule.timing === "after") await updateOrThrow(update);
}

async function updateOrThrow(update: () => Promise<number>): Promise<void> {
  if (await update() !== 0) throw new Error("amy update failed");
}

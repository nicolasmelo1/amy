import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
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
  update: UpdateRunner;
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

/**
 * One update attempt: the caller names the transaction, and the updater it runs
 * publishes its outcome under that same name.
 */
export type UpdateRunner = (transaction: string) => Promise<number>;

/** The name a caller hands the updater the transaction it named it by. */
export const UPDATE_TRANSACTION = "AMY_UPDATE_TRANSACTION";

/** A transaction id for a caller that is about to run an updater. */
function newUpdateTransaction(): string {
  return randomUUID();
}

/** The transaction an updater was started for, when a caller named one. */
export function carriedUpdateTransaction(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env[UPDATE_TRANSACTION]?.trim();
  return named === undefined || named === "" ? undefined : named;
}

/**
 * The verdict a claimed update's durable evidence supports.
 *
 * `superseded` is a transaction that settled and then found the installation in
 * somebody else's hands: its own outcome stands, and the other transaction's
 * journal, restore list and unsafe record are theirs to settle.
 */
type Verdict = "settled" | "refused" | "unsafe" | "stale" | "unknown" | "superseded";

/** The verdict a recorded outcome alone decides. */
function verdictOf(outcome: UpdateOutcome): Verdict {
  if (outcome === "unsafe") return "unsafe";
  if (outcome === "refused") return "refused";
  return "settled";
}

/**
 * What a child's exit and the installation it left say, for one transaction.
 *
 * Only the outcome published under the id the caller named is this update's
 * account of itself: a result carrying another id, an older amy's result with
 * no id at all, or no result, is not evidence that this update rolled back.
 * A journal naming another transaction is a move in flight, so it is read as
 * one and never as this transaction's to remove.
 */
function classifyOutcome(home: string, transaction: string): { verdict: Verdict; result?: UpdateResult; journal?: InstallationJournal } {
  const journal = installationJournal(home);
  const result = readState<UpdateResult>(resultPath(home));
  const ours = result !== undefined && result.id === transaction;
  const foreignJournal = journal !== undefined && journal.id !== transaction;
  if (!ours) {
    if (foreignJournal) return { verdict: "unsafe", journal };
    if (result === undefined) return { verdict: "unknown", journal };
    return { verdict: "stale", result, journal };
  }
  const verdict = verdictOf(result.outcome);
  if (verdict !== "settled") return { verdict, result, journal };
  if (foreignJournal) return { verdict: "superseded", result, journal };
  return { verdict, result, journal };
}

/** The one sequence a claimed update runs: name it, run it, settle it. */
export async function settleClaimedDaemonUpdate(
  home: string,
  profile: string,
  update: UpdateRunner,
): Promise<Settlement> {
  // Named before the updater runs, so the outcome read afterwards can only be
  // the one this update published.
  const transaction = newUpdateTransaction();
  let code: number;
  try {
    code = await update(transaction);
  } catch (error) {
    // An update that threw did not finish either: the claim must not stay
    // held by a process whose child is gone, and the due must not be lost.
    code = UPDATE_UNFINISHED;
    recordUnsafeInstallation(home, `the update did not finish: ${error instanceof Error ? error.message : String(error)}`, transaction);
  }
  const { verdict, result } = classifyOutcome(home, transaction);
  if (verdict === "settled") {
    finishDaemonUpdate(home, profile);
    if (result?.outcome === "updated") clearUnsafeInstallation(home, transaction);
    else finishInstallationUpdate(home, transaction);
    return { ran: true, code };
  }
  if (verdict === "refused") {
    // Refused before it moved anything: the due is still owed.
    retryDaemonUpdate(home, profile);
    return { ran: true, code: 1 };
  }
  if (verdict === "superseded") {
    // Another transaction owns the installation now, and its evidence is not
    // this settlement's to remove. The due this one held was the update that
    // transaction is running, so it is dropped rather than made due again.
    finishDaemonUpdate(home, profile);
    return { ran: true, code: code === 0 ? 0 : 1 };
  }
  const why = verdict === "stale"
    ? "the update's outcome does not belong to the installation it left"
    : result?.reason ?? (code === ROLLBACK_FAILED ? "a rollback failed" : "the update did not say what it left");
  recordUnsafeInstallation(home, why, transaction);
  retryDaemonUpdate(home, profile);
  return { ran: true, code: code === ROLLBACK_FAILED ? ROLLBACK_FAILED : UPDATE_UNFINISHED };
}

/** Settles an interrupted after-daemon update before a new daemon starts. */
export async function settleDaemonUpdate(home: string, profile: string, update: UpdateRunner): Promise<boolean> {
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
  readonly id: string;
  readonly at: string;
  readonly moving: readonly InstallationMove[];
}

/** Why the installation cannot be trusted, and the commands that put it back. */
export interface UnsafeInstallation {
  /** The transaction that left it unsafe, when the record names one. */
  readonly id?: string;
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

/**
 * Writes the journal before the first package moves, so a signal leaves a trace.
 *
 * It refuses while an unsafe installation or an unfinished journal is there:
 * a later, unrelated update must not replace the evidence of what is still
 * broken, nor the package list a recovery has to check.
 */
export function beginInstallationUpdate(home: string, moving: readonly InstallationMove[], id: string = randomUUID()): string {
  const unsafe = unsafeInstallation(home);
  if (unsafe !== undefined) throw new Error(unsafeInstallationMessage(unsafe));
  if (installationJournal(home) !== undefined) {
    throw new Error("an update is already in progress; settle it before starting another");
  }
  writeState(journalPath(home), { id, at: new Date().toISOString(), moving });
  return id;
}

/**
 * Removes the journal one transaction wrote, and never another's.
 *
 * `id` is the transaction whose journal this is; only a verified recovery —
 * which reads the journal it just checked and never acts for a transaction —
 * passes nothing, because the evidence there is the versions on disk.
 */
export function finishInstallationUpdate(home: string, id?: string): void {
  const journal = installationJournal(home);
  if (journal === undefined) return;
  if (id !== undefined && journal.id !== id) return;
  fs.rmSync(journalPath(home), { force: true });
}

/** The journal an interrupted update left, if any. */
export function installationJournal(home: string): InstallationJournal | undefined {
  return readState<InstallationJournal>(journalPath(home));
}

/** Records an installation that cannot be trusted, once; its first reason wins. */
export function recordUnsafeInstallation(home: string, reason: string, id?: string): UnsafeInstallation {
  const recorded = readState<UnsafeInstallation>(unsafePath(home));
  if (recorded) return recorded;
  const journal = installationJournal(home);
  const bound = id ?? journal?.id;
  const unsafe: UnsafeInstallation = {
    ...(bound === undefined ? {} : { id: bound }),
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
  return { id: journal.id, at: journal.at, reason: "an update started and did not finish", restore: restoreOf(journal.moving) };
}

/** Clears this transaction's unsafe record and journal, and only its own. */
function clearUnsafeInstallation(home: string, id: string): void {
  const recorded = readState<UnsafeInstallation>(unsafePath(home));
  if (recorded !== undefined && recorded.id !== id) return;
  fs.rmSync(unsafePath(home), { force: true });
  finishInstallationUpdate(home, id);
}

/**
 * Clears the unsafe record and the journal a recovery just verified.
 *
 * The evidence here is the versions on disk and a mount, not the transaction
 * that wrote them, so this is the one caller that removes the journal in hand
 * whatever id it carries — an amy older than ids left one with none.
 */
export function clearVerifiedInstallation(home: string): void {
  fs.rmSync(unsafePath(home), { force: true });
  finishInstallationUpdate(home);
}

/** What an update process itself recorded before it exited. */
export type UpdateOutcome = "refused" | "updated" | "rolled-back" | "clean" | "unsafe";

interface UpdateResult {
  readonly id?: string;
  readonly at: string;
  readonly outcome: UpdateOutcome;
  readonly reason?: string;
}

function resultPath(home: string): string {
  return path.join(home, "installation-result.json");
}

/** Records the update's own outcome, bound to the journal it belongs to. */
export function recordUpdateResult(home: string, outcome: UpdateOutcome, reason?: string, id?: string): void {
  const journal = installationJournal(home);
  // A recovery attempt writes under its own id; the reader refuses a result
  // whose id does not name the journal it is settling.
  const bound = id ?? journal?.id;
  writeState(resultPath(home), { ...(bound === undefined ? {} : { id: bound }), at: new Date().toISOString(), outcome, ...(reason === undefined ? {} : { reason }) });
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

async function updateOrThrow(update: UpdateRunner): Promise<void> {
  if (await update(newUpdateTransaction()) !== 0) throw new Error("amy update failed");
}

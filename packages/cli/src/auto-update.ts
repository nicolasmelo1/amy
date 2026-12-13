import fs from "node:fs";
import path from "node:path";
import { createExclusively, processAlive, takeLock } from "@amykit/core";
import type { HeldLock } from "@amykit/core";
import { AmyConfig } from "./config.js";
import { claimDaemonBoundary } from "./daemon.js";
import { paths } from "./paths.js";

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

/** The one sequence a claimed update runs: update, then finish or retry. */
export async function settleClaimedDaemonUpdate(
  home: string,
  profile: string,
  update: () => Promise<number>,
): Promise<boolean> {
  let code: number;
  try {
    code = await update();
  } catch {
    // An update that threw did not finish either: the claim must not stay
    // held by a process whose child is gone, and the due must not be lost.
    code = 1;
  }
  if (code === 0) {
    finishDaemonUpdate(home, profile);
    return true;
  }
  retryDaemonUpdate(home, profile);
  return false;
}

/** Settles an interrupted after-daemon update before a new daemon starts. */
export async function settleDaemonUpdate(home: string, profile: string, update: () => Promise<number>): Promise<boolean> {
  if (!hasDaemonUpdate(home, profile)) return true;
  // A stale staging claim can be the last marker. Recovery removes it, so a
  // failed take is settled when no due or claim marker remains to be claimed.
  if (!takeDaemonUpdate(home, profile)) return !hasDaemonUpdate(home, profile);
  return settleClaimedDaemonUpdate(home, profile, update);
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

/** What an update attempt ended as: nothing left, nothing moved, or something unknown. */
export const UPDATE_OK = 0;
/** The update failed and left nothing behind: the next attempt may start over. */
export const UPDATE_RECOVERABLE = 1;
/** Somebody else holds the installation; this attempt moved nothing. */
export const UPDATE_BUSY = 2;
/** The installation may have moved and no verified state replaced the files. */
export const UPDATE_INCOMPLETE = 3;

/** The one request every scheduler defers to, machine-wide. */
export function pendingUpdatePath(home: string): string {
  return path.join(home, "update-pending");
}

/** What a machine that may have moved something records, until it is verified. */
export function incompletePath(home: string): string {
  return path.join(home, "installation-incomplete");
}

export interface IncompleteInstallation {
  /** When the mutation began, so an operator can tell how old the unknown is. */
  readonly at: string;
  /** What was about to move; empty when the record is unreadable but present. */
  readonly moved: readonly { readonly name: string; readonly have: string; readonly root: "plugins" | "install" }[];
}

/**
 * Asks for one update, whoever asks and whatever they were told.
 *
 * A request is a file, not a count: many schedulers may arrive here in the
 * same tick, and one attempt serves all of them. Writing it twice is writing
 * it once, which is the whole reason the request is shared.
 */
export function markPendingUpdate(home: string): void {
  fs.mkdirSync(home, { recursive: true });
  createExclusively(pendingUpdatePath(home), "due\n");
}

export function hasPendingUpdate(home: string): boolean {
  return fs.existsSync(pendingUpdatePath(home));
}

/** Only the installation owner consumes a request, before attempting the update. */
export function takePendingUpdate(home: string): boolean {
  coalescePendingUpdate(home);
  try {
    fs.unlinkSync(pendingUpdatePath(home));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Folds what an older amy left behind into the one request.
 *
 * Older versions marked a due per profile, and a claim of their own beside it.
 * Both are the same intent as the shared request, so they become it — except a
 * claim a live process still holds, which is that process's attempt to finish.
 */
export function coalescePendingUpdate(home: string): void {
  const root = path.join(home, "workflows");
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return;
  }
  for (const profile of entries) {
    const marker = daemonUpdatePath(home, profile);
    const claimed = `${marker}.claimed`;
    const taking = `${marker}.claiming`;
    if (fs.existsSync(taking) && processAlive(legacyOwner(taking))) continue;
    if (!fs.existsSync(marker) && !fs.existsSync(claimed) && !fs.existsSync(taking)) continue;
    // Use the old claim boundary only while migrating old state. A live old
    // owner must be left alone even if it acquired its claim since our read.
    const lock = takeLock(claimed);
    if (!lock) continue;
    try {
      if (!lock.takeover && !fs.existsSync(marker) && !fs.existsSync(taking)) continue;
      // Publish before deleting the old request: an interruption cannot lose it.
      markPendingUpdate(home);
      fs.rmSync(marker, { force: true });
      fs.rmSync(taking, { force: true });
    } finally {
      lock.release();
    }
  }
}

/** Records that the installation is about to move, before it does. */
export function markIncompleteMutation(
  home: string,
  moved: readonly { readonly name: string; readonly have: string; readonly root: "plugins" | "install" }[],
): void {
  fs.mkdirSync(home, { recursive: true });
  const state: IncompleteInstallation = {
    at: new Date().toISOString(),
    moved: moved.map(({ name, have, root }) => ({ name, have, root })),
  };
  if (!createExclusively(incompletePath(home), JSON.stringify(state) + "\n")) {
    throw new Error("installation already has an incomplete mutation");
  }
}

/** Reads the unknown, or nothing when the last attempt ended in a known state. */
export function incompleteInstallation(home: string): IncompleteInstallation | undefined {
  let body: string;
  try {
    body = fs.readFileSync(incompletePath(home), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return { at: "unknown", moved: [] };
  }
  try {
    const parsed = JSON.parse(body) as { at?: unknown; moved?: unknown };
    if (typeof parsed.at !== "string" || !Array.isArray(parsed.moved)) return { at: "unknown", moved: [] };
    if (!parsed.moved.every(validIncompletePackage)) return { at: "unknown", moved: [] };
    return { at: parsed.at, moved: parsed.moved };
  } catch {
    // Present but unreadable is still present: it says a mutation began.
    return { at: "unknown", moved: [] };
  }
}

function validIncompletePackage(value: unknown): value is IncompleteInstallation["moved"][number] {
  if (value === null || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  return typeof one.name === "string" && typeof one.have === "string" && (one.root === "plugins" || one.root === "install");
}

/** Called only when the files are known good again, never to quiet a warning. */
export function clearIncompleteMutation(home: string): void {
  fs.rmSync(incompletePath(home), { force: true });
}

/**
 * Releases a machine that may have moved, by testing it rather than believing it.
 *
 * The repair is the same check an update is held to: every configured profile
 * mounts, or the unknown stays recorded. Nothing else clears it — not a no-op
 * update, not a restart, not a new release.
 */
export async function repairIncompleteInstallation(
  home: string,
  deps: {
    mountProfiles: () => Promise<{ ok: true } | { ok: false; problems: string[] }>;
    verifyInstallation: (state: IncompleteInstallation) => Promise<boolean>;
  },
): Promise<number> {
  const release = claimDaemonBoundary(paths(home).pid);
  if (!release) return UPDATE_BUSY;
  try {
    return await repairWhileHeld(home, deps);
  } finally {
    release();
  }
}

async function repairWhileHeld(
  home: string,
  deps: {
    mountProfiles: () => Promise<{ ok: true } | { ok: false; problems: string[] }>;
    verifyInstallation: (state: IncompleteInstallation) => Promise<boolean>;
  },
): Promise<number> {
  const state = incompleteInstallation(home);
  if (state === undefined) {
    console.log("nothing to repair: the last update ended in a verified state");
    return 0;
  }
  if (state.at === "unknown" || !await deps.verifyInstallation(state)) {
    console.error("restore the named packages to their recorded versions before attempting repair.");
    return UPDATE_INCOMPLETE;
  }
  const booted = await deps.mountProfiles();
  if (!booted.ok) {
    console.error(`the installation still does not boot, so it stays recorded as incomplete (since ${state.at}):`);
    for (const problem of booted.problems) console.error(`  ${problem}`);
    console.error("\nrestore the named packages, then run `amy update --repair` again.");
    return UPDATE_INCOMPLETE;
  }
  clearIncompleteMutation(home);
  console.log(`the installation mounts every profile again; released the record from ${state.at}`);
  return 0;
}

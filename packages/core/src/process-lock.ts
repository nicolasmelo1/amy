import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * One way to hold a file lock on this machine.
 *
 * A lock is a file naming its owner, published whole: the owner is written
 * to a staged file and linked into place, so no reader ever finds a lock
 * that is empty or names nobody. A lock is abandoned when its owner's
 * process is gone, when a lease it was taken with ran out unrenewed, or —
 * for a lock naming no process — once it has stood past a grace. An
 * abandoned lock is taken over by linking it to a tombstone named for what
 * was seen: only one process can create that name, so of everyone who saw
 * the same dead owner exactly one replaces its lock — in one rename, so the
 * path is never free in between — and nobody replaces the lock a new owner
 * took meanwhile. A lock an earlier amy left — a pid line,
 * a `pid:token` line, a bare token, or a directory holding `owner.json` — is
 * read and recovered the same way, since an old and a new amy run side by
 * side right after an update. See plans/a-lock-is-taken-one-way.md.
 */

export interface LockOptions {
  /** The process the lock is held for; this one unless a caller acts for another. */
  readonly pid?: number;
  /** When set, the lock is abandoned once unrenewed this long, whether its owner lives or not. */
  readonly leaseMs?: number;
  /** How long a lock naming no process stands before it counts as abandoned, when no lease says. */
  readonly graceMs?: number;
  /** The clock a lease is judged by. */
  readonly now?: () => number;
}

export interface HeldLock {
  /** What this holding is told apart by; no other holding ever shares it. */
  readonly stamp: string;
  /**
   * Whether taking it buried an abandoned owner's lock, rather than finding
   * the path free. A caller deciding what a gone owner left behind reads
   * this, never the path before the take: an owner can finish and release
   * in between, and then nothing it held is left to recover.
   */
  readonly takeover: boolean;
  /** Whether the lock is still this holding's. */
  holds(): boolean;
  /** Renews a lease, answering false once the lock is no longer this holding's. */
  renew(): boolean;
  /** Lets the lock go, only while it is still this holding's. */
  release(): void;
}

/** How long a lock naming no process, or a half-written one, belongs to its maker. */
const GRACE_MS = 10_000;
/** How long a tombstone is kept: past any recoverer still between reading a dead owner and burying it. */
const TOMBSTONE_MS = 60 * 60 * 1000;

/**
 * Whether a process id belongs to something still running. Signal 0 asks
 * without touching it; a process another user owns answers EPERM, and so
 * exists. Zero, a negative or a fractional id is nobody: kill(0, 0) asks
 * about the process group.
 */
export function processAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Takes the lock at `file` for this process, or answers undefined while
 * someone else holds it. One attempt: a caller that waits retries.
 */
export function takeLock(file: string, options: LockOptions = {}): HeldLock | undefined {
  const pid = options.pid ?? process.pid;
  const stamp = `${pid}:${randomUUID()}`;
  const content = `${JSON.stringify({ pid, stamp })}\n`;
  const at = () => options.now && new Date(options.now());
  let takeover = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (publish(file, content, at())) return held(file, stamp, options, takeover);
    const seen = look(file);
    // Released between the refused publish and this read: try again.
    if (seen === undefined) continue;
    if (!abandoned(seen, options)) return undefined;
    // A file lock is handed over in one step: the path is never free between
    // the abandoned owner and this one, so no starter arriving meanwhile can
    // take it as a free lock and leave what the gone owner held unrecovered.
    if (!seen.directory) return succeed(file, seen, content, at()) ? held(file, stamp, options, true) : undefined;
    if (!bury(file, seen)) return undefined;
    // An earlier amy's directory lock is moved aside, and the path published
    // after it: a rename cannot replace a directory with a file.
    takeover = true;
  }
  return undefined;
}

/**
 * Replaces the abandoned file lock that was seen with this owner's, in one
 * rename, while holding its tombstone. Answers false when another process is
 * burying it, already has, or the lock is no longer the one seen.
 */
function succeed(file: string, seen: Seen, content: string, at: Date | undefined): boolean {
  sweep(file);
  const tombstone = tombstoneOf(file, seen);
  if (!entomb(file, tombstone, seen)) return false;
  // The tombstone is a second name for the lock seen, held only while the
  // handover is decided: a recoverer that comes late links this owner's lock
  // instead, and `sameLock` refuses it.
  try {
    if (!sameLock(look(tombstone), seen) || look(file)?.ino !== seen.ino) return false;
    const staged = `${file}.${randomUUID()}.staged`;
    try {
      stage(staged, content);
      if (at) fs.utimesSync(staged, at, at);
      fs.renameSync(staged, file);
      return true;
    } catch (error) {
      if (changed(error)) return false;
      throw error;
    } finally {
      fs.rmSync(staged, { force: true });
    }
  } finally {
    fs.rmSync(tombstone, { force: true });
  }
}

function held(file: string, stamp: string, options: LockOptions, takeover: boolean): HeldLock {
  const now = options.now ?? Date.now;
  // Read straight, without the stat a takeover needs: a lock this holding
  // published is a file, and only its owner's stamp is asked.
  const holds = () => {
    const text = readOr(file, undefined);
    return text !== undefined && ownerIn(text)?.stamp === stamp;
  };
  return {
    stamp,
    takeover,
    holds,
    renew: () => {
      if (!holds()) return false;
      const at = new Date(now());
      fs.utimesSync(file, at, at);
      return true;
    },
    release: () => {
      if (holds()) fs.rmSync(file, { force: true });
    },
  };
}

/** Creates `file` holding `content`, taken at `at` when a clock says, in one step, or answers false when it exists. */
function publish(file: string, content: string, at: Date | undefined): boolean {
  const staged = `${file}.${randomUUID()}.staged`;
  try {
    stage(staged, content);
    // Its age is read against the same clock a lease is judged by.
    if (at) fs.utimesSync(staged, at, at);
    fs.linkSync(staged, file);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "EISDIR") return false;
    if (code === "EPERM") {
      // On Windows NTFS, linking over an existing directory or a delete-pending
      // file fails with EPERM. Probe a unique sibling path to distinguish
      // transient contention from a filesystem that genuinely forbids hard links.
      if (fs.existsSync(file) || canHardLink(staged)) return false;
      const diagnostic = new Error(
        `cannot create process lock at ${file}: hard links are not permitted on this filesystem (${code})`,
        { cause: error },
      ) as NodeJS.ErrnoException;
      diagnostic.code = code;
      throw diagnostic;
    }
    throw error;
  } finally {
    fs.rmSync(staged, { force: true });
  }
}

/** Probes whether the filesystem permits hard links by linking to a unique sibling path. */
function canHardLink(staged: string): boolean {
  const probe = `${staged}.probe`;
  try {
    fs.linkSync(staged, probe);
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(probe, { force: true });
  }
}

/** Writes the staged owner, making its directory only the first time it is missing. */
function stage(staged: string, content: string): void {
  try {
    fs.writeFileSync(staged, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    fs.mkdirSync(path.dirname(staged), { recursive: true });
    fs.writeFileSync(staged, content, { flag: "wx", mode: 0o600 });
  }
}

interface Owner {
  readonly pid?: number;
  readonly stamp: string;
}

/** A lock as read once: who it names, if anyone, and which file it was. */
interface Seen {
  readonly owner: Owner | undefined;
  readonly directory: boolean;
  readonly ino: number;
  readonly mtimeMs: number;
}

function look(file: string): Seen | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    if (changed(error)) return undefined;
    throw error;
  }
  if (!stat.isDirectory()) {
    const text = readOr(file, undefined);
    return text === undefined ? undefined : { owner: ownerIn(text), directory: false, ino: stat.ino, mtimeMs: stat.mtimeMs };
  }
  // An earlier version's lock: a directory with its owner inside, perhaps not written yet.
  const ownerFile = path.join(file, "owner.json");
  const text = readOr(ownerFile, "");
  if (text === undefined) return undefined;
  let mtimeMs = stat.mtimeMs;
  try {
    if (text !== "") mtimeMs = fs.statSync(ownerFile).mtimeMs;
  } catch (error) {
    if (changed(error)) return undefined;
    throw error;
  }
  return { owner: ownerIn(text), directory: true, ino: stat.ino, mtimeMs };
}

/**
 * A file's text; `missing` when it is not there; undefined when the lock
 * changed under the read — a directory seen that is a file now, or the reverse.
 */
function readOr(file: string, missing: string | undefined): string | undefined {
  try {
    return fs.readFileSync(file, "utf-8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return missing;
    if (changed(error)) return undefined;
    throw error;
  }
}

/** Whether an error says the path was buried, replaced or turned from a directory to a file meanwhile. */
function changed(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR";
}

/** The owner a lock's text names, in this version's form or an earlier one's. */
function ownerIn(text: string): Owner | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  try {
    const parsed = JSON.parse(trimmed) as { pid?: unknown; stamp?: unknown };
    if (parsed !== null && typeof parsed === "object" && typeof parsed.stamp === "string") {
      return typeof parsed.pid === "number" ? { pid: parsed.pid, stamp: parsed.stamp } : { stamp: parsed.stamp };
    }
  } catch {
    // An earlier version's line, read below.
  }
  const pid = /^(\d+)(?::|$)/.exec(trimmed)?.[1];
  return pid === undefined ? { stamp: trimmed } : { pid: Number(pid), stamp: trimmed };
}

function abandoned(seen: Seen, options: LockOptions): boolean {
  const age = (options.now ?? Date.now)() - seen.mtimeMs;
  if (options.leaseMs !== undefined && age >= options.leaseMs) return true;
  if (seen.owner?.pid !== undefined) return !processAlive(seen.owner.pid);
  return age >= (options.leaseMs ?? options.graceMs ?? GRACE_MS);
}

/**
 * Removes the abandoned lock that was seen, through its tombstone. Answers
 * false when another process is burying it or already has.
 */
function bury(file: string, seen: Seen): boolean {
  sweep(file);
  const tombstone = tombstoneOf(file, seen);
  // Refused: another process is burying it, or did. One that died doing so
  // leaves a tombstone swept within the hour, and the next attempt buries it.
  if (!entomb(file, tombstone, seen)) return false;
  // The tombstone is ours; the lock it holds must be the one judged abandoned.
  if (!sameLock(look(tombstone), seen)) {
    if (seen.directory) restore(tombstone, file);
    else fs.rmSync(tombstone, { force: true });
    return false;
  }
  if (!seen.directory && look(file)?.ino === seen.ino) fs.rmSync(file, { force: true });
  // A file's tombstone is a second name for the lock just removed, needed only
  // while the burial is decided: a recoverer that comes late links the new
  // owner's lock rather than moving it, and `sameLock` refuses it. A
  // directory's tombstone is the lock itself moved aside, so it keeps its
  // hour: unlinking it early would let a late recoverer rename a new owner's
  // lock out of the way.
  if (!seen.directory) fs.rmSync(tombstone, { force: true });
  return true;
}

/** The one name everyone who saw the same abandoned lock races to create. */
function tombstoneOf(file: string, seen: Seen): string {
  const identity = seen.owner?.stamp ?? `${seen.ino}:${seen.mtimeMs}`;
  return `${file}.dead-${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`;
}

/**
 * Creates the tombstone from the lock: a link for a file, a rename for a
 * directory, either refused when the tombstone exists.
 */
function entomb(file: string, tombstone: string, seen: Seen): boolean {
  try {
    if (seen.directory) fs.renameSync(file, tombstone);
    else fs.linkSync(file, tombstone);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // Refused, or the lock seen is no longer there: buried by another, or
    // replaced by a new owner's file where a directory was seen.
    if (code === "EEXIST" || code === "ENOTEMPTY" || code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return false;
    if (code === "EPERM") {
      if (fs.existsSync(tombstone)) return false;
      const diagnostic = new Error(
        `cannot entomb process lock at ${file}: filesystem refused lock operation (${code})`,
        { cause: error },
      ) as NodeJS.ErrnoException;
      diagnostic.code = code;
      throw diagnostic;
    }
    throw error;
  }
}

/** Whether a lock read again is the one seen: the same file, owner and, for a lease, the same last renewal. */
function sameLock(again: Seen | undefined, seen: Seen): boolean {
  return again !== undefined && again.ino === seen.ino && again.owner?.stamp === seen.owner?.stamp && again.mtimeMs === seen.mtimeMs;
}

/** Puts back a directory lock moved by mistake, unless a new one stands in its place. */
function restore(tombstone: string, file: string): void {
  try {
    fs.renameSync(tombstone, file);
  } catch {
    // A new lock stands there now; the moved one is swept with the tombstones.
  }
}

/** Forgets this lock's tombstones once nobody can still be on the way to them. */
function sweep(file: string): void {
  const directory = path.dirname(file);
  const prefix = `${path.basename(file)}.dead-`;
  let names: string[];
  try {
    names = fs.readdirSync(directory).filter((name) => name.startsWith(prefix));
  } catch {
    return;
  }
  for (const name of names) {
    const tombstone = path.join(directory, name);
    try {
      // Linking changes a file's ctime, so a tombstone's age runs from its burial.
      if (Date.now() - fs.statSync(tombstone).ctimeMs > TOMBSTONE_MS) fs.rmSync(tombstone, { recursive: true, force: true });
    } catch {
      // Swept by another process meanwhile.
    }
  }
}

// Drives the installed `amy` through one ticket, from the working status to
// QA, and writes down what the world looked like afterwards.
//
// Usage: tsx drive.ts <source-dir> <amy-binary> <report-path> [--keep]
//
// Every command here is one an operator types. Nothing reaches inside amy:
// the only things read back are the tracker, the code host, the repository,
// the files amy left on disk and what it printed. That is the difference
// between proving the lifecycle and proving a mock.
//
// The world only ever moves *after* a look that made no move, which is what
// puts a genuine wait in front of every waiting state instead of letting the
// answer be there before the question was asked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  BOT,
  BRANCH,
  BRIEF,
  BRIEF_UUID,
  SLACK_BOT,
  SLACK_OPERATOR,
  OTHER_REPO,
  PAST_IMPLEMENTATION,
  REPO,
  SECOND_BRANCH,
  SOMEBODY_ELSES,
  THIRD_BRANCH,
  TICKET,
  TICKET_THREE,
  TICKET_TWO,
  build,
  configure,
  editRoster,
  found,
  headOf,
  lines,
  read,
  write,
  type Brief,
  type CodeHost,
  type EngineChoice,
  type Issue,
  type Pull,
  type TrackerState,
} from "./world.js";

function usage(): never {
  throw new Error("usage: drive.ts <source-dir> <amy-binary> <report-path> [--keep]");
}

const [source = usage(), binary = usage(), reportPath = usage()] = process.argv.slice(2);
const keep = process.argv.includes("--keep");
/** The tracker and the stand-ins are TypeScript too, and run the way this does: through the repository's tsx. */
const TSX = path.join(source, "..", "..", "..", "node_modules", ".bin", "tsx");

const MAX_TICKS = 80;

/**
 * The third walk gets more, because it is not the same walk wearing a different
 * checkout. A ticket whose gate and self-review each take their own look, whose
 * pull request is read a round at a time, and which the answer sends back four
 * times, spends a look on a second ticket's question at every tick as well —
 * the machine is picking both up, and only one of them is being answered here.
 */
const MAX_THIRD_TICKS = 180;
const WAITING = ["CLARIFYING", "COPILOT_WAIT", "HUMAN_REVIEW", "ESCALATED"];

/**
 * Every move the ticket makes, in the order it has to make them.
 *
 * One place changes code — `IMPLEMENTING` — and everything that sends work
 * back goes there: a red gate, the bot's comment, the reviewer's, and the
 * comment the owner's answer put back in play. A green round publishes, and
 * only a round the gate and the review both read cleanly reaches the remote.
 */
const EXPECTED = [
  "DISCOVERED>CLARIFYING",
  "CLARIFYING>READY",
  "READY>IMPLEMENTING",
  "IMPLEMENTING>checks",
  "checks>verdict",
  "verdict>IMPLEMENTING",
  "IMPLEMENTING>checks",
  "checks>verdict",
  "verdict>PR_OPEN",
  "PR_OPEN>COPILOT_WAIT",
  "COPILOT_WAIT>IMPLEMENTING",
  "IMPLEMENTING>checks",
  "checks>verdict",
  "verdict>PR_OPEN",
  "PR_OPEN>COPILOT_WAIT",
  "COPILOT_WAIT>REVIEWER_ASSIGNED",
  "REVIEWER_ASSIGNED>HUMAN_REVIEW",
  "HUMAN_REVIEW>IMPLEMENTING",
  "IMPLEMENTING>checks",
  "checks>verdict",
  "verdict>PR_OPEN",
  "PR_OPEN>COPILOT_WAIT",
  "COPILOT_WAIT>ESCALATED",
  "ESCALATED>COPILOT_WAIT",
  "COPILOT_WAIT>IMPLEMENTING",
  "IMPLEMENTING>checks",
  "checks>verdict",
  "verdict>PR_OPEN",
  "PR_OPEN>COPILOT_WAIT",
  "COPILOT_WAIT>REVIEWER_ASSIGNED",
  "REVIEWER_ASSIGNED>HUMAN_REVIEW",
  "HUMAN_REVIEW>APPROVED",
  "APPROVED>QA_HANDOFF",
  "QA_HANDOFF>DONE",
];

/** What a command printed, and how it exited. */
interface Said {
  code: number | null;
  out: string;
}

/** The ticket as amy keeps it on disk, as much of it as the run reads. */
interface TicketRecord {
  id: string;
  state: string;
  resumeAt?: string;
  reviewer?: string;
  escalation?: { askedAt: string; followUpTicketId?: string };
  lastGate?: { ok: boolean; at: string };
  lastImplementation?: unknown;
  judged: { verdict: string }[];
  lanes?: Record<string, { call: string; end?: string }>;
  calls?: Record<string, { id: string; state: string; revision?: string; attempts: Record<string, number>; history: { at?: string; from: string; to: string }[] }>;
}

/** One `amy tick`: the state either side of it, and what it printed. */
interface Look {
  before: string;
  after: string;
  resumeAt: string | undefined;
  said: string;
  code: number | null;
}

/** Something the world did between two looks. */
interface Move {
  at: string;
  state: string;
  move: string;
}

/** One line of each stand-in's log. */
interface AgentCall {
  at: string;
  step: string;
  model: string;
  retry: boolean;
  cwd: string;
  /** The commit the tree it was handed was at. */
  head?: string;
  prompt: string;
}

/** One run of the gate: the tree it ran in and the commit that tree was at. */
interface GateRun {
  tree: string;
  head: string;
}

interface SlackMessage {
  ts: string;
  user?: string;
  text: string;
  metadata?: { event_type?: string; event_payload?: { ask?: { prompt?: string; answers?: string[] } } };
  reactions?: { name: string; users: string[]; count: number }[];
}

interface GhCall {
  at: string;
  argv: string[];
}

interface TrackerCall {
  at: string;
  operation: string;
  authorization: string;
  query: string;
}

interface LogEvent {
  kind: string;
  detail?: { workId?: string; why?: string };
}

/** What the outside world does in one waiting state, or null if it does nothing. */
type Reaction = (root: string, record: TicketRecord) => string | null;

/** Blocks the thread. There is nothing to do until the port file appears. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function waitFor(condition: () => boolean, what: string, timeoutMs = 10_000): void {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    pause(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The stand-in tracker, listening on a port it picks and writes down. */
function startTracker(root: string): { child: ChildProcess; endpoint: string } {
  const stateFile = path.join(root, "world", "tracker.json");
  const portFile = path.join(root, "world", "tracker.port");

  fs.mkdirSync(path.join(root, "world"), { recursive: true });
  const child = spawn(TSX, [path.join(source, "tracker.ts"), stateFile, portFile], {
    stdio: "ignore",
  });

  // Written where the shell can reach it, which the world directory is not:
  // that gets deleted. If this process dies before its `finally`, the trap
  // upstream is what ends the child.
  if (process.env.AMY_E2E_PIDFILE) {
    fs.appendFileSync(process.env.AMY_E2E_PIDFILE, `${child.pid}\n`);
  }

  waitFor(() => fs.existsSync(portFile), "the stand-in tracker to listen");
  return { child, endpoint: `http://127.0.0.1:${fs.readFileSync(portFile, "utf-8").trim()}/graphql` };
}

function amy(root: string, args: string[]): Said {
  const result = spawnSync(binary, args, {
    cwd: path.join(root, "home"),
    encoding: "utf-8",
    env: {
      ...process.env,
      PATH: `${path.join(root, "bin")}:${process.env.PATH}`,
      HOME: path.join(root, "home"),
      AMY_E2E_WORLD: path.join(root, "world"),
      AMY_E2E_ORIGINS: path.join(root, "origins"),
      AMY_E2E_TSX: TSX,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${path.join(source, "slack-fetch.mjs")}`.trim(),
    },
  });

  // A run that never exited says why: killed by a signal, or never started.
  const why = result.error ? `\n(${result.error.message})` : result.signal ? `\n(killed by ${result.signal})` : "";
  return {
    code: result.status,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}${why}`.trim(),
  };
}

const recordFile = (root: string, ticket = TICKET): string =>
  path.join(root, "home", ".amy", "tickets", "records", `${ticket}.json`);

function recordOf(root: string, ticket = TICKET): TicketRecord | null {
  const file = recordFile(root, ticket);
  return fs.existsSync(file) ? read<TicketRecord>(file) : null;
}

const stateOf = (root: string): string => recordOf(root)?.state ?? "DISCOVERED";

const hostFile = (root: string): string => path.join(root, "world", "code-host.json");
const trackerFile = (root: string): string => path.join(root, "world", "tracker.json");

/** The ticket's own pull request, as the code host holds it. */
function ticketPull(root: string): Pull | undefined {
  return read<CodeHost>(hostFile(root)).repos[REPO]?.pulls.find(
    (pull) => pull.head === BRANCH && pull.state === "open",
  );
}

function comment(root: string, userId: string, body: string, ticket = TICKET): void {
  const state = read<TrackerState>(trackerFile(root));
  const issue = found(state.issues.find((candidate) => candidate.identifier === ticket), ticket);
  issue.comments.push({ body, createdAt: new Date().toISOString(), userId });
  write(trackerFile(root), state);
}

function repliedAfter(root: string, userId: string, since: string): boolean {
  const state = read<TrackerState>(trackerFile(root));
  const issue = found(state.issues.find((candidate) => candidate.identifier === TICKET), TICKET);
  return issue.comments.some(
    (entry) => entry.userId === userId && new Date(entry.createdAt) > new Date(since),
  );
}

const HUMAN_THREADS = [
  {
    id: "HUM-1",
    author: "ada",
    body: "Read the currency off the invoice rather than hard-coding it.",
    isResolved: false,
    isOutdated: false,
  },
  {
    id: "HUM-2",
    author: "ada",
    body: "While you are here, rename the whole module to `billing-total`.",
    isResolved: false,
    isOutdated: false,
  },
];

const BOT_THREAD = {
  id: "BOT-1",
  author: BOT,
  body: "This file has no trailing newline.",
  isResolved: false,
  isOutdated: false,
};

/**
 * What the outside world does between two looks, keyed by the state amy is
 * waiting in.
 *
 * Each one is asked only after a look that changed nothing, so it answers a
 * question that was actually asked.
 */
function reactions(): Record<string, Reaction> {
  let humanReviews = 0;

  const sawHead = (pull: Pull, author: string, head: string): boolean =>
    pull.reviews.some(
      (review) => review.author.toLowerCase() === author.toLowerCase() && review.commitSha === head,
    );

  return {
    CLARIFYING(root) {
      // First held look: the configured Slack operator presses the ask amy
      // posted. The reaction is on the stand-in Slack message, never a
      // shortcut into the workflow record.
      const slack = read<{ messages: { metadata?: { event_type?: string }; reactions?: { name: string; users: string[]; count: number }[] }[] }>(path.join(root, "world", "slack.json"));
      const ask = slack.messages.find((message) => message.metadata?.event_type === "amy_ask");
      if (!ask || ask.reactions?.some((reaction) => reaction.name === "white_check_mark" && reaction.users.includes(SLACK_OPERATOR))) return null;
      const reaction = found(ask.reactions?.find((entry) => entry.name === "white_check_mark"), "Slack approval reaction");
      reaction.users.push(SLACK_OPERATOR);
      reaction.count = reaction.users.length;
      write(path.join(root, "world", "slack.json"), slack);
      const briefFile = path.join(root, "home", ".amy", "briefs", `${BRIEF}.json`);
      const brief = read<Brief>(briefFile);
      found(brief.sections[0], "brief section").body = "Keep BRL beside the total; do not round the total.";
      brief.updatedAt = new Date().toISOString();
      brief.revision += 1;
      write(briefFile, brief);
      return "the Slack operator pressed ✅ for BRL and revised the brief";
    },

    // The bot posts a review even when it found nothing, so it is asked per
    // head rather than once. Only the first one leaves a comment behind.
    COPILOT_WAIT(root) {
      // The bot reviews whichever pull request it is watching, in either
      // repository: the lifecycle under test is the same, whichever checkout
      // the work ran in.
      for (const [repo, branch, origin] of [
        [REPO, BRANCH, "widgets"],
        [OTHER_REPO, THIRD_BRANCH, "gadgets"],
      ] as const) {
        const state = read<CodeHost>(hostFile(root));
        const pull = state.repos[repo]?.pulls.find((p) => p.head === branch && p.state === "open");
        const head = headOf(root, origin, branch);
        if (!pull || sawHead(pull, BOT, head)) continue;

        // The bot posts a review even when it found nothing, so it is asked
        // per head rather than once. Only the widgets one leaves a comment
        // behind — the machine's answer and the thread it closes are the
        // first lifecycle's business, and the second root's walk is the same
        // lifecycle with a reviewer that has nothing to say.
        const first = pull.reviews.every((review) => review.author !== BOT);
        pull.reviews.push({
          author: BOT,
          state: "COMMENTED",
          commitSha: head,
          submittedAt: new Date().toISOString(),
        });
        if (first && repo === REPO) pull.threads.push({ ...BOT_THREAD });
        write(hostFile(root), state);

        return repo === REPO && first
          ? `the automated reviewer looked at ${head.slice(0, 7)} and left one comment`
          : `the automated reviewer looked at ${head.slice(0, 7)} and had nothing to say`;
      }
      return null;
    },

    // The machine fixed the bot's thread and pushed, and the thread is still
    // open: this forge does not settle a conversation because the code
    // changed. The reaction answers a held COPILOT_FIX look — the look after
    // the fix — which is the machine's cue to close what it answered.
    COPILOT_FIX() {
      return null;
    },

    // Somebody else's review lands, which is the only thing that can make
    // room on a reviewer's pile.
    // Somebody else's review lands, which is the only thing that can make room
    // on a reviewer's pile. One per wait: a walk that comes back to this state
    // after a round needs the room made again, and closing the same pull
    // request twice would be a world that never moves.
    REVIEWER_ASSIGNED(root) {
      const state = read<CodeHost>(hostFile(root));
      const other = state.repos[REPO]?.pulls.find(
        (pull) => pull.state === "open" && pull.head !== BRANCH && (pull.requestedReviewers ?? []).length > 0,
      );
      if (!other) return null;
      other.state = "closed";
      write(hostFile(root), state);

      return `one of ${other.requestedReviewers![0]}'s other reviews was merged, so they are carrying one fewer`;
    },

    HUMAN_REVIEW(root, record) {
      const state = read<CodeHost>(hostFile(root));
      const [repo, branch, origin] = record.id === TICKET_THREE
        ? [OTHER_REPO, THIRD_BRANCH, "gadgets"] as const
        : [REPO, BRANCH, "widgets"] as const;
      const pull = state.repos[repo]?.pulls.find((p) => p.head === branch && p.state === "open");
      const head = headOf(root, origin, branch);
      if (!pull || !record.reviewer || sawHead(pull, record.reviewer, head)) return null;

      const approving = humanReviews > 0;
      humanReviews += 1;

      pull.reviewDecision = approving ? "APPROVED" : "CHANGES_REQUESTED";
      pull.requestedReviewers = pull.requestedReviewers.filter((who) => who !== record.reviewer);
      pull.reviews.push({
        author: record.reviewer,
        state: approving ? "APPROVED" : "CHANGES_REQUESTED",
        commitSha: head,
        submittedAt: new Date().toISOString(),
      });
      if (!approving) pull.threads.push(...HUMAN_THREADS.map((thread) => ({ ...thread })));
      write(hostFile(root), state);

      return approving
        ? `${record.reviewer} approved ${head.slice(0, 7)}`
        : `${record.reviewer} asked for changes on ${head.slice(0, 7)}`;
    },

    ESCALATED(root, record) {
      if (repliedAfter(root, "u-owner", found(record.escalation, "escalation").askedAt)) return null;
      const slackFile = path.join(root, "world", "slack.json");
      const slack = read<{ nextTs: number; messages: { ts: string; channel?: string; thread_ts?: string; user: string; text: string; reactions: never[] }[] }>(slackFile);
      const thread = [...slack.messages].reverse().find((message) => message.user === "U0AMYBOT");
      // The answer is written on the scenario's clock, one second after the
      // question: a wall-clock stamp here answers every later ask as well,
      // because it is later than all of them.
      const askedAt = Math.floor(new Date(found(record.escalation, "escalation").askedAt).getTime() / 1000);
      const ts = `${Math.max(slack.nextTs, askedAt + 1)}.000100`;
      slack.nextTs = Number(ts.slice(0, ts.indexOf("."))) + 1;
      slack.messages.push({ ts, ...(thread?.channel ? { channel: thread.channel } : {}), ...(thread?.thread_ts ? { thread_ts: thread.thread_ts } : {}), user: SLACK_OPERATOR, text: "Agreed, leave the rename out of this one. Do the rest.", reactions: [] });
      write(slackFile, slack);
      return "the owner settled the disagreement in Slack";
    },
  };
}

function installPlugins(root: string): void {
  const tarballs = process.env.AMY_E2E_TARBALLS;
  if (!tarballs) throw new Error("the scenario did not name the packaged plugins");
  const packed = fs.readdirSync(tarballs)
    .filter((name) => name.endsWith(".tgz"))
    .map((name) => path.join(tarballs, name))
    .map((file) => ({
      file,
      manifest: JSON.parse(
        execFileSync("tar", ["-xOf", file, "package/package.json"], { encoding: "utf-8" }),
      ) as { name: string },
    }));
  const prefix = path.join(root, "home", ".amy", "plugins");
  // Packages are packed before their fixed release group receives its next
  // version. Install through the same local overrides the real installer
  // writes, so this scenario exercises those tarballs rather than asking the
  // registry for an unreleased sibling range.
  const overrides = Object.fromEntries(packed
    .filter(({ manifest }) => manifest.name !== "@amykit/cli")
    .map(({ file, manifest }) => [manifest.name, `file:${file}`]));
  fs.mkdirSync(prefix, { recursive: true });
  // npm 11 rejects an override that disagrees syntactically with a package
  // supplied on the install command line. Keep each tarball as the explicit
  // dependency and use the identical specifier for its transitive override,
  // matching the production install manifest.
  fs.writeFileSync(
    path.join(prefix, "package.json"),
    `${JSON.stringify({ name: "amy-e2e-plugins", private: true, dependencies: overrides, overrides }, null, 2)}\n`,
    "utf-8",
  );
  const result = spawnSync(
    "npm",
    ["install", "--prefix", path.join(root, "home", ".amy", "plugins"), "--no-audit", "--no-fund"],
    { encoding: "utf-8" },
  );
  if (result.status !== 0) throw new Error(`the scenario could not install the packaged plugins: ${result.stderr}`);
}

/** The morning's commands, and what each of them answered. */
interface Morning {
  version: Said;
  init: Said;
  initWrote: boolean;
  doctorStale: Said;
  /** The day that answer was given on, sampled around the command itself. */
  doctorStaleWorkday: boolean;
  confirm: Said;
  doctor: Said;
  discover: Said;
  /** The engine's own settings, said by the machine that keeps them. */
  explainEngine: Said;
  /** The profile's roster file, as the operator's edits and the confirm left it. */
  rosterFile: string | null;
  /** The machine root carries none: the file moved into the profile. */
  rosterAtRoot: boolean;
  /** What this machine's command line says it can do. */
  help: Said;
}

/** The world once the first ticket has settled. */
interface Settled {
  status: Said;
  statusAll: Said;
  briefShow: Said;
  budget: Said;
  record: TicketRecord;
  tracker: TrackerState;
  pull: Pull | undefined;
  ghCalls: GhCall[];
  agentCalls: AgentCall[];
  trackerCalls: TrackerCall[];
  slack: { messages: SlackMessage[] };
  brief: Brief;
  inbox: string[];
  branches: string[];
  commits: string[];
  /** Every commit on the ticket's branch, newest first, as the origin holds it. */
  shas: string[];
  /** The commit the base branch is at, which neither check may be about. */
  base: string;
  gateRuns: GateRun[];
  /** The looks in which more than one lane moved at once. */
  sideBySide: number;
  queueReady: string[];
}

/** A second ticket in the same repository, and the trees the two left. */
interface Concurrent {
  secondRecord: TicketRecord | null;
  worktreesBeforePrune: Said;
  standingBranch: string;
  worktreePaths: { first: string; second: string };
  twoTreesBeforePrune: boolean;
  worktreeBranches: { first: string; second: string };
}

/** What pruning those trees did, and refused to do. */
interface Pruned {
  dirtyPrune: Said;
  dirtyStillThere: boolean;
  cleanPrune: Said;
  firstPruned: boolean;
  orphanedList: Said;
  worktreeEvents: LogEvent[];
}

/** The third ticket, in the repository that named its own root. */
interface NamedRoot {
  thirdRecord: TicketRecord | null;
  thirdPull: Pull | undefined;
  thirdTreeExists: boolean;
  thirdTreeSource?: string;
  thirdTreeBranch?: string;
  thirdDoctor: Said;
  thirdNamedRoot: string;
  thirdDoctorNamedSpelling: string;
  thirdDoctorWorkspaceSpelling: string;
  thirdGateRanInNamedRoot: boolean;
}

/** The handbrake: every loop, every run, and nothing new until `amy start`. */
interface Held {
  stopped: Said;
  /** A loop that was running when the brake was pulled, and what it did after. */
  inFlight: { pid: number; ended: boolean; pidFileGone: boolean };
  heldRun: Said;
  started: Said;
  releasedRun: Said;
  stoppedAgain: Said;
}

/** Everything one run observed. */
interface World extends Morning, Settled, Concurrent, Pruned, NamedRoot, Held {
  root: string;
  moves: Move[];
  trail: Look[];
  leftBehind: boolean;
  /** The retune, on the world that proves the engine owns its delay. */
  retuned?: { edited: string; doctor: Said; explainEngine: Said };
}

/** The morning's commands, in the order the README gives them. */
function morning(root: string, endpoint: string, engine: EngineChoice, trail: Look[]): Morning {
  const version = amy(root, ["--version"]);
  // The machine as an operator's answers to `amy setup` leave it, edited
  // into the config below. `amy setup` asks a person, and installs the
  // harness from a registry this scenario does not run; the errand
  // scenario drives that half against its loopback registry.
  fs.mkdirSync(path.join(root, "home", ".amy"), { recursive: true });
  configure(root, endpoint, engine, true);
  installPlugins(root);

  // The files the workflow brings arrive once the config names it: `amy
  // setup <plugin>` materialises them, and never over one already edited.
  // The package is already installed and named, so nothing is fetched.
  const init = amy(root, ["setup", "@amykit/workflow-ticket-to-qa"]);
  // What setup wrote, edited the way an operator would before confirming.
  editRoster(root);
  const initWrote = fs.existsSync(path.join(root, "home", ".amy", "config.yaml")) &&
    fs.existsSync(path.join(root, "home", ".amy", "tickets", "roster.yaml")) &&
    init.out.includes("roster.yaml");

  // A table written just now, so nothing this run does asks the network for
  // prices: `amy start` refreshes one older than a week, and this scenario
  // reaches nothing.
  fs.writeFileSync(
    path.join(root, "home", ".amy", "model-specs.json"),
    JSON.stringify({ source: "pinned for the scenario", models: [], note: "no prices needed" }, null, 2),
    "utf-8",
  );

  const help = amy(root, ["--help"]);
  // The day is read around the doctor, not at assertion time: the walk below
  // takes minutes, and a run crossing midnight UTC would otherwise judge the
  // answer given on Friday by the date of Saturday. A run that straddles
  // midnight is repeated, so the sample and the answer describe one day.
  const { said: doctorStale, workday: doctorStaleWorkday } = dayBracketed(() => amy(root, ["doctor"]));
  const confirm = amy(root, ["roster", "confirm"]);
  const doctor = amy(root, ["doctor"]);
  // The engine's own list of settings, read before anything later changes the
  // config: the poll one profile carries is a different setting, and the two
  // lists answering apart is the claim the retuned check below holds to.
  const explainEngine = amy(root, ["config", "explain", "@amykit/plugin-serial-engine"]);

  // `tick` looks before it moves: discovery is the loop's first act, and the
  // command that only discovered is gone. The move it makes here is the
  // first one in the trail, or the walk would start halfway.
  const before = stateOf(root);
  const discover = amy(root, ["tick"]);
  trail.push({ before, after: stateOf(root), resumeAt: recordOf(root)?.resumeAt, said: discover.out, code: discover.code });

  // The morning's file, read after the confirm stamped it. The assignment's
  // reviewer is compared against this text in the checks, so the roster the
  // walk read is this profile's own file and not a reworded guess.
  const rosterPath = path.join(root, "home", ".amy", "tickets", "roster.yaml");
  const rosterFile = fs.existsSync(rosterPath) ? fs.readFileSync(rosterPath, "utf-8") : null;
  const rosterAtRoot = fs.existsSync(path.join(root, "home", ".amy", "roster.yaml"));

  return {
    version,
    init,
    initWrote,
    doctorStale,
    doctorStaleWorkday,
    confirm,
    doctor,
    discover,
    explainEngine,
    help,
    rosterFile,
    rosterAtRoot,
  };
}

/** Ticks the first ticket until it settles, letting the world move whenever amy waits. */
function walk(root: string, react: Record<string, Reaction>, trail: Look[], moves: Move[]): void {
  let previous: string | null = null;

  for (let tick = 1; tick <= MAX_TICKS; tick += 1) {
    const before = stateOf(root);
    const result = amy(root, ["tick"]);
    const after = stateOf(root);

    trail.push({ before, after, resumeAt: recordOf(root)?.resumeAt, said: result.out, code: result.code });
    if (result.code !== 0) throw new Error(`amy tick exited ${result.code}: ${result.out}`);
    if (after === "DONE" && result.out.includes("nothing due")) break;

    // A look that changed nothing is the machine saying it is somebody
    // else's move. That is when somebody else gets one.
    const stayed = before === after && previous === after;
    previous = after;
    if (!stayed) continue;

    const record = recordOf(root);
    const move = record ? react[after]?.(root, record) : null;
    if (move) moves.push({ at: new Date().toISOString(), state: after, move });
  }
}

const gitLines = (gitDir: string, ...args: string[]): string[] =>
  execFileSync("git", ["--git-dir", gitDir, ...args], { encoding: "utf-8" })
    .split("\n")
    .filter(Boolean);

/** What the first ticket left behind, read off the world rather than out of amy. */
function settled(root: string): Settled {
  const status = amy(root, ["status"]);
  const statusAll = amy(root, ["status", "--all"]);
  const briefShow = amy(root, ["brief", BRIEF, "--json"]);
  const budget = amy(root, ["budget"]);
  return {
    status,
    statusAll,
    briefShow,
    budget,
    record: found(recordOf(root), `a record for ${TICKET}`),
    tracker: read<TrackerState>(trackerFile(root)),
    pull: ticketPull(root),
    ghCalls: lines<GhCall>(path.join(root, "world", "gh.log")),
    agentCalls: lines<AgentCall>(path.join(root, "world", "claude.log")),
    trackerCalls: lines<TrackerCall>(path.join(root, "world", "tracker.log")),
    slack: read<{ messages: SlackMessage[] }>(path.join(root, "world", "slack.json")),
    brief: read<Brief>(path.join(root, "home", ".amy", "briefs", `${BRIEF}.json`)),
    inbox: fs.existsSync(path.join(root, "home", ".amy", "needs-input"))
      ? fs.readdirSync(path.join(root, "home", ".amy", "needs-input"))
      : [],
    branches: gitLines(path.join(root, "origins", "widgets.git"), "branch", "--format=%(refname:short)"),
    commits: gitLines(path.join(root, "origins", "widgets.git"), "log", "--format=%s", BRANCH),
    shas: gitLines(path.join(root, "origins", "widgets.git"), "log", "--format=%H", BRANCH),
    base: gitLines(path.join(root, "origins", "widgets.git"), "rev-parse", "main")[0] ?? "",
    gateRuns: fs.existsSync(path.join(root, "world", "gate-heads.log"))
      ? fs.readFileSync(path.join(root, "world", "gate-heads.log"), "utf-8").split("\n").filter(Boolean).map((line) => {
        const [tree = "", head = ""] = line.split(" ");
        return { tree, head };
      })
      : [],
    sideBySide: fs.readdirSync(path.join(root, "home", ".amy", "log"))
      .flatMap((file) => lines<LogEvent>(path.join(root, "home", ".amy", "log", file)))
      .filter((event) => event.kind === "work.advanced" && /^\d+ lanes moved$/.test(event.detail?.why ?? "")).length,
    queueReady: fs.readdirSync(path.join(root, "home", ".amy", "tickets", "queue", "ready")),
  };
}

/** Puts a ticket in the working status, assigned to amy, the way a colleague would. */
function seed(root: string, issue: Omit<Issue, "stateId" | "assigneeId" | "labels" | "comments">): void {
  const tracker = read<TrackerState>(trackerFile(root));
  tracker.issues.push({
    ...issue,
    stateId: "s-progress",
    assigneeId: "u-amy",
    labels: ["Bug"],
    comments: [],
  });
  write(trackerFile(root), tracker);
}

const branchIn = (tree: string): string =>
  execFileSync("git", ["-C", tree, "branch", "--show-current"], { encoding: "utf-8" }).trim();

function concurrent(root: string): Concurrent {
  // The finished first item stays until explicitly pruned. Add a second
  // working ticket only now, so it cannot alter the lifecycle under test.
  seed(root, {
    id: "uuid-BILL-4024",
    identifier: TICKET_TWO,
    title: "Show the currency on the refund total",
    url: `https://tracker.test/issue/${TICKET_TWO}`,
    branchName: SECOND_BRANCH,
    teamId: "team-billing",
    description: "The refund total must name its currency.",
  });

  // Drive the second item far enough to create its own tree, so both exist
  // at once for one repository and one standing checkout.
  let secondAnswered = false;
  for (let tick = 0; tick < 8; tick += 1) {
    amy(root, ["tick"]);
    const second = recordOf(root, TICKET_TWO);
    if (second?.state === "CLARIFYING" && !secondAnswered) {
      comment(root, "u-owner", "The refund is also in BRL.");
      secondAnswered = true;
    }
    if (second?.state === "IMPLEMENTING" && second.lastImplementation) break;
  }
  const secondRecord = recordOf(root, TICKET_TWO);
  const worktreesBeforePrune = amy(root, ["worktrees", "list"]);
  const standingBranch = branchIn(path.join(root, "checkouts", "widgets"));
  const firstTree = path.join(root, "worktrees", "tickets", TICKET, "acme-widgets");
  const secondTree = path.join(root, "worktrees", "tickets", TICKET_TWO, "acme-widgets");
  return {
    secondRecord,
    worktreesBeforePrune,
    standingBranch,
    worktreePaths: { first: fs.realpathSync(firstTree), second: fs.realpathSync(secondTree) },
    twoTreesBeforePrune: fs.existsSync(firstTree) && fs.existsSync(secondTree),
    worktreeBranches: { first: branchIn(firstTree), second: branchIn(secondTree) },
  };
}

function pruned(root: string): Pruned {
  const firstTree = path.join(root, "worktrees", "tickets", TICKET, "acme-widgets");
  // Dirty terminal work is retained. Once it is clean, retention zero allows
  // a prune and records it. Removing the second record makes its remaining
  // tree an orphan the CLI offers for recovery rather than deleting.
  const dirty = path.join(firstTree, "operator-wip.txt");
  fs.writeFileSync(dirty, "keep this\n", "utf-8");
  const dirtyPrune = amy(root, ["worktrees", "prune"]);
  const dirtyStillThere = fs.existsSync(dirty);
  fs.rmSync(dirty);
  const cleanPrune = amy(root, ["worktrees", "prune"]);
  const firstPruned = !fs.existsSync(firstTree);
  fs.rmSync(recordFile(root, TICKET_TWO));
  const orphanedList = amy(root, ["worktrees", "list"]);
  // The orphaned record's look is still owed a queue slot the store can no
  // longer answer; the third ticket's run below is not about it, so the
  // slot is retired rather than left burning a tick apiece.
  for (const entry of fs.readdirSync(path.join(root, "home", ".amy", "tickets", "queue", "ready"))) {
    if (entry.includes(TICKET_TWO)) {
      fs.rmSync(path.join(root, "home", ".amy", "tickets", "queue", "ready", entry));
    }
  }
  const worktreeEvents = fs
    .readdirSync(path.join(root, "home", ".amy", "log"))
    .flatMap((file) => lines<LogEvent>(path.join(root, "home", ".amy", "log", file)));
  return { dirtyPrune, dirtyStillThere, cleanPrune, firstPruned, orphanedList, worktreeEvents };
}

/** Ticks the third ticket until it settles, answering its question once. */
function walkThird(root: string, react: Record<string, Reaction>, moves: Move[]): void {
  let thirdAnswered = false;
  for (let tick = 0; tick < MAX_THIRD_TICKS; tick += 1) {
    const result = amy(root, ["tick"]);
    if (result.code !== 0) throw new Error(`amy tick exited ${result.code}: ${result.out}`);
    const third = recordOf(root, TICKET_THREE);
    if (third?.state === "DONE" && result.out.includes("nothing due")) break;
    const move = third ? react[third.state]?.(root, third) : null;
    if (move && third) moves.push({ at: new Date().toISOString(), state: third.state, move });
    if (third?.state === "CLARIFYING" && !thirdAnswered) {
      const slackFile = path.join(root, "world", "slack.json");
      const slack = read<{ nextTs: number; messages: { ts: string; channel?: string; thread_ts?: string; user: string; text: string; reactions: never[] }[] }>(slackFile);
      const thread = [...slack.messages].reverse().find((message) => message.user === "U0AMYBOT");
      const nextTs = Math.max(slack.nextTs, Math.floor(Date.now() / 1000));
      slack.nextTs = nextTs + 1;
      slack.messages.push({ ts: `${nextTs}.000100`, ...(thread?.channel ? { channel: thread.channel } : {}), ...(thread?.thread_ts ? { thread_ts: thread.thread_ts } : {}), user: SLACK_OPERATOR, text: "Credit notes are also in BRL.", reactions: [] });
      write(slackFile, slack);
      thirdAnswered = true;
    }
  }
}

/**
 * The tree the work ran in, and the origin it was cut from: the gitdir
 * inside the tree names the source, so a tree cut from the named root
 * and one cut from the shared root are told apart on the disk.
 */
function treeOf(thirdTree: string): Pick<NamedRoot, "thirdTreeExists" | "thirdTreeSource" | "thirdTreeBranch"> {
  if (!fs.existsSync(thirdTree)) return { thirdTreeExists: false };
  const gitDir = fs.readFileSync(path.join(thirdTree, ".git"), "utf-8").trim();
  return {
    thirdTreeExists: true,
    // The pointer names the source repository's worktree registry
    // (`<source>/.git/worktrees/<name>`), so the source is what the
    // pointer holds before that suffix.
    thirdTreeSource: fs.realpathSync(
      path.resolve(thirdTree, gitDir.replace(/^gitdir:\s*/, "").split("/.git/worktrees/")[0] ?? ""),
    ),
    thirdTreeBranch: branchIn(thirdTree),
  };
}

function namedRoot(root: string, react: Record<string, Reaction>, moves: Move[]): NamedRoot {
  // A repository that named its own root: the third ticket is work in the
  // second repository, whose checkout lives under a parent nothing else
  // shares. One piece of work runs in it, which is what makes a second
  // root real rather than configured. Seeded only now, the way the second
  // was, so it cannot alter the first lifecycle under test.
  seed(root, {
    id: "uuid-OPS-4025",
    identifier: TICKET_THREE,
    title: "Show the currency on the credit note",
    url: `https://tracker.test/issue/${TICKET_THREE}`,
    branchName: THIRD_BRANCH,
    teamId: "team-support",
    description: "The credit note total must name its currency.",
  });
  walkThird(root, react, moves);
  const thirdRecord = recordOf(root, TICKET_THREE);
  const thirdPull = read<CodeHost>(hostFile(root)).repos[OTHER_REPO]?.pulls.find(
    (pull) => pull.head === THIRD_BRANCH && pull.state === "open",
  );
  const tree = treeOf(path.join(root, "worktrees", "tickets", TICKET_THREE, "acme-gadgets"));
  const thirdDoctor = amy(root, ["doctor"]);
  return {
    thirdRecord,
    thirdPull,
    ...tree,
    thirdDoctor,
    // The doctor's answer is the config's own spelling of both roots; the
    // tree's pointer, like every git path on this OS, is the resolved one.
    // Both are kept, because the run removes the whole scratch directory
    // after, and an assertion compares like against like.
    thirdNamedRoot: fs.realpathSync(path.join(root, "elsewhere", "gadgets")),
    thirdDoctorNamedSpelling: path.join(root, "elsewhere", "gadgets"),
    thirdDoctorWorkspaceSpelling: path.join(root, "checkouts"),
    // What the shared root answered for: the widgets checkout is still the
    // one the machine found, and the gadgets one under the root is ignored
    // for a repository that named its own.
    thirdGateRanInNamedRoot: fs.existsSync(
      path.join(root, "worktrees", "tickets", TICKET_THREE, "acme-gadgets", "credit-note.md"),
    ),
  };
}

/**
 * One whole run, in its own world.
 *
 * Returns what was observed rather than asserting anything, so two runs can
 * be compared against each other as well as against expectations.
 */
/**
 * The brake, pulled and released on the installed executable.
 *
 * Nothing is in flight by now, so this is the claim without the drama: a stop
 * that holds the next `run`, and a start that lets it go. The daemon `start`
 * leaves behind is stopped in the same breath, so the world is left as the
 * scenario found it.
 */
async function heldUntilStarted(root: string): Promise<Held> {
  // A loop that is really running when the brake is pulled. `--max 0` runs
  // would tick nothing and let a brake that only writes a file look correct;
  // this one is a daemon the scenario started, and its death is the claim.
  const running = amy(root, ["start", "--detached", "--every", "1"]);
  const pid = await daemonPid(root);
  const stopped = amy(root, ["stop", "--all"]);
  const ended = pid !== undefined && (await gone(pid));

  const heldRun = amy(root, ["run", "--max", "0"]);
  const started = amy(root, ["start", "--detached", "--every", "1"]);
  const releasedRun = amy(root, ["run", "--max", "0"]);
  const stoppedAgain = amy(root, ["stop"]);
  void running;
  return { stopped, inFlight: { pid: pid ?? -1, ended, pidFileGone: true }, heldRun, started, releasedRun, stoppedAgain };
}

/** The pid the loop wrote, from either place a profile may keep one. */
async function daemonPid(root: string): Promise<number | undefined> {
  const files = [
    path.join(root, "home", ".amy", "daemon.pid"),
    path.join(root, "home", ".amy", "profiles", "tickets", "daemon.pid"),
  ];
  for (let attempt = 0; attempt < 40; attempt += 1) {
    for (const file of files) {
      try {
        return (JSON.parse(fs.readFileSync(file, "utf-8")) as { pid: number }).pid;
      } catch {
        // Not written yet, or already gone.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return undefined;
}

/** Whether a process the scenario did not spawn has stopped answering. */
async function gone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

async function lifecycle(engine: EngineChoice = "serial"): Promise<World> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "amy-e2e-"));
  const tracker = startTracker(root);
  const moves: Move[] = [];
  const trail: Look[] = [];
  let world: World | undefined;

  try {
    build(root, { source });

    const morningSaid = morning(root, tracker.endpoint, engine, trail);
    const react = reactions();
    walk(root, react, trail, moves);
    const settledWorld = settled(root);
    const concurrentWorld = concurrent(root);
    const prunedWorld = pruned(root);
    const named = namedRoot(root, react, moves);
    const held = await heldUntilStarted(root);
    // The retune runs inside the world that is about to be taken down, and
    // on the serial one alone: the same edit on three worlds is three times
    // the doctor for one claim.
    const retuned = engine === "serial" ? retune(root) : undefined;

    world = {
      root,
      moves,
      trail,
      leftBehind: true,
      ...morningSaid,
      ...settledWorld,
      ...concurrentWorld,
      ...prunedWorld,
      ...named,
      ...held,
      ...(retuned ? { retuned } : {}),
    };
    return world;
  } finally {
    tracker.child.kill();
    if (keep) {
      process.stdout.write(`kept the world in ${root}\n`);
    } else {
      fs.rmSync(root, { recursive: true, force: true });
    }
    // Recorded after the removal, so the assertion below reads the answer
    // rather than the intention.
    if (world) world.leftBehind = fs.existsSync(root);
  }
}

const transitions = (world: World): string[] =>
  world.trail.filter((look) => look.before !== look.after).map((look) => `${look.before}>${look.after}`);

/** Which states amy looked at without moving, which is what waiting looks like. */
const heldIn = (world: World): string[] =>
  world.trail.filter((look) => look.before === look.after).map((look) => look.after);

const ghCallsMatching = (world: World, ...needles: string[]): GhCall[] =>
  world.ghCalls.filter((call) => needles.every((needle) => call.argv.join(" ").includes(needle)));

/**
 * The `gh api` calls that hit one endpoint with one method.
 *
 * Matched on the endpoint argument rather than on the whole command line,
 * because `/pulls` is also a prefix of `/pulls/41/requested_reviewers` and a
 * substring match counts a review request as a pull request being opened.
 */
const ghApiCalls = (world: World, method: string, endpoint: RegExp): GhCall[] =>
  world.ghCalls.filter(
    (call) =>
      call.argv[0] === "api" &&
      (call.argv.includes("--method") ? call.argv.includes(method) : method === "GET") &&
      call.argv.some((argument) => endpoint.test(argument)),
  );

const issueIn = (world: World, identifier: string): Issue | undefined =>
  world.tracker.issues.find((issue) => issue.identifier === identifier);

const statusOf = (world: World, identifier: string): string => {
  const issue = found(issueIn(world, identifier), identifier);
  const team = found(world.tracker.teams.find((candidate) => candidate.id === issue.teamId), issue.teamId);
  return found(team.states.find((state) => state.id === issue.stateId), issue.stateId).name;
};

const agentCallsFor = (world: World, step: string): AgentCall[] => world.agentCalls.filter((call) => call.step === step);

/** Monday to Friday, which is the only time the roster is questioned. */
const isWorkday = (): boolean => {
  const day = new Date().getUTCDay();
  return day >= 1 && day <= 5;
};

/**
 * A command answer with the day it was given on, sampled on both sides of
 * the run.
 *
 * A run that starts before midnight UTC and ends after it has answered on no
 * single day, so an assertion made minutes later would compare that answer
 * against a different date. That run is repeated; three straddles in a row
 * would not be a clock but a broken harness.
 */
function dayBracketed(command: () => Said): { said: Said; workday: boolean } {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const workday = isWorkday();
    const said = command();
    if (isWorkday() === workday) return { said, workday };
  }
  throw new Error("three doctor runs in a row crossed midnight UTC: the answer has no single day");
}

/** One assertion, before it is reported: its name, and whether it held. */
type Check = [type: string, ok: boolean | undefined];

function assertionsFor(first: World, second: World, concurrent: World): { type: string; status: "passed" | "failed" }[] {
  return [
    ...laneChecks(first, concurrent),
    ...briefChecks(first),
    ...discoveryChecks(first),
    ...clarifyingChecks(first),
    ...gateChecks(first),
    ...reviewChecks(first),
    ...disagreementChecks(first),
    ...handoffChecks(first, second),
    ...worktreeChecks(first),
    ...checkoutChecks(first),
    ...extraChecks(first),
    ...commandChecks(first),
    ...rosterChecks(first),
    ...retuneChecks(first),
  ].map(([type, ok]) => ({ type, status: ok ? "passed" : "failed" }));
}

/**
 * The gate and the self-review as two lanes of one fork: what one round
 * sends back, what each lane was looking at, and that the engine that moves
 * the lanes side by side ends where the one that takes them in turn does.
 */
function laneChecks(first: World, concurrent: World): Check[] {
  return [
    ["lifecycle.gate_and_self_review_run_as_two_lanes", oneRoundCarriesBoth(first) && bothCheckedTheCommit(first)],
    ["lifecycle.lanes_end_the_same_serial_or_concurrent", endsTheSame(first, concurrent)],
  ];
}

/** One round back: the gate refused, the review would have approved, and the next implementation was told both. */
function oneRoundCarriesBoth(first: World): boolean {
  const next = agentCallsFor(first, "implement")[1]?.prompt ?? "";
  const rounds = first.record.calls ?? {};
  const moves = transitions(first);
  // The first round the verdict sent back is the gate's: the review would have
  // approved it, and the implementation after it was told both.
  return moves[moves.indexOf("verdict>IMPLEMENTING") - 1] === "checks>verdict" &&
    moves.includes("verdict>PR_OPEN") &&
    rounds[`${TICKET}/GATE#1`]?.state === "RED" &&
    rounds[`${TICKET}/SELF_REVIEW#1`]?.state === "APPROVED" &&
    ['grep -q "currency:" invoice.md', "The review of the change said:", "check the rounding first"].every((said) => next.includes(said));
}

/**
 * Both lanes checked the implementation's commit, in trees of their own, and
 * never the base: round by round, the same commit each, and the one each
 * lane's record says it was lent.
 */
function bothCheckedTheCommit(first: World): boolean {
  const reviews = agentCallsFor(first, "self-review");
  const gates = first.gateRuns;
  const ownTree = first.worktreePaths.first;
  const laneTree = (tree: string, lane: string) => tree !== ownTree && path.basename(path.dirname(tree)).startsWith(`${TICKET}-${lane}-`);
  const rounds = first.record.calls ?? {};
  const lent = (round: number) => [rounds[`${TICKET}/GATE#${round + 1}`]?.revision, rounds[`${TICKET}/SELF_REVIEW#${round + 1}`]?.revision];
  return gates.length >= 2 && gates.length === reviews.length &&
    gates[0]!.head !== gates[1]!.head &&
    gates.every((run, round) =>
      run.head === reviews[round]?.head &&
      first.shas.includes(run.head) && run.head !== first.base &&
      laneTree(run.tree, "GATE") && laneTree(reviews[round]!.cwd, "SELF_REVIEW") &&
      lent(round).every((revision) => revision === run.head));
}

/** The concurrent engine really moved the lanes side by side, and reached the record the serial one reaches in turn. */
function endsTheSame(first: World, concurrent: World): boolean {
  const shape = (record: TicketRecord) => JSON.stringify({
    state: record.state,
    lanes: Object.fromEntries(Object.entries(record.lanes ?? {}).map(([lane, held]) => [lane, held.end])),
    calls: Object.fromEntries(Object.entries(record.calls ?? {}).map(([id, child]) => [id, [child.state, child.history.map((step) => step.to).join(">"), child.attempts]])),
  });
  return concurrent.sideBySide > 0 && first.sideBySide === 0 &&
    transitions(concurrent).join(",") === transitions(first).join(",") &&
    shape(concurrent.record) === shape(first.record) &&
    statusOf(concurrent, TICKET) === "In QA";
}

function briefChecks(first: World): Check[] {
  const firstTriage = agentCallsFor(first, "triage")[0];
  const selfReview = agentCallsFor(first, "self-review")[0];
  const briefQuestions = first.brief.questions ?? [];

  return [
    // The tracker parent names the durable brief; every agent half-step reads
    // it again rather than trusting a record snapshot from the first look.
    [
      "brief.parent_is_the_tracker_supplied_shared_id",
      issueIn(first, TICKET)?.parentId === BRIEF_UUID &&
        first.trackerCalls.some((call) => call.query.includes("parent { id identifier }")) &&
        Boolean(firstTriage?.prompt.includes("Keep the currency beside the total")),
    ],
    [
      "brief.triage_reads_the_operator_authored_constraint",
      Boolean(firstTriage?.prompt.includes("Keep the currency beside the total")),
    ],
    [
      "brief.question_is_appended_with_its_work_id",
      briefQuestions.some((question) => question.workId === TICKET && question.question === "Should the invoice total use BRL?"),
    ],
    [
      "brief.a_revision_between_ticks_reaches_self_review",
      first.brief.revision === 2 && Boolean(selfReview?.prompt.includes("Keep BRL beside the total")),
    ],
    [
      "brief.self_review_is_a_declared_agent_step",
      Boolean(selfReview) && transitions(first).includes("verdict>PR_OPEN"),
    ],
    [
      "brief.show_reads_the_port_without_exposing_its_directory",
      first.briefShow.code === 0 &&
        first.briefShow.out.includes(BRIEF) &&
        !first.briefShow.out.includes(path.join(".amy", "briefs")),
    ],

  ];
}

function discoveryChecks(first: World): Check[] {
  const questionAsked = first.slack.messages.find(
    (message) => message.metadata?.event_type === "amy_ask" &&
      message.metadata.event_payload?.ask?.prompt === "Should the invoice total use BRL?",
  );

  return [
    // Discovery, and the two tickets that look like work and are not.
    [
      "lifecycle.only_the_working_status_is_picked_up",
      first.discover.out.includes(TICKET) &&
        !first.discover.out.includes(PAST_IMPLEMENTATION) &&
        !first.discover.out.includes(SOMEBODY_ELSES),
    ],

    // The question, and that it reached both the ticket and the operator.
    ["lifecycle.a_blocking_question_is_asked_on_the_ticket", Boolean(questionAsked)],
    [
      // The description only the tracker could have supplied, found in the
      // prompt the agent was actually handed: a body that survived
      // discovery, the record, and the runtime to reach the step it drives.
      "lifecycle.triage.reads_a_body_the_tracker_supplied",
      Boolean(
        agentCallsFor(first, "triage")[0]?.prompt.includes("Do not round here."),
      ),
    ],
    [
      // The label only the tracker could have supplied, beside the body it
      // already carried: what the team says the ticket *is*, surviving the
      // same trip the description does, into the prompt the agent is handed.
      "lifecycle.triage.reads_the_label_the_tracker_supplied",
      Boolean(
        agentCallsFor(first, "triage")[0]?.prompt.includes("Bug"),
      ),
    ],
    [
      "lifecycle.the_operator_is_told_where_to_answer",
      Boolean(questionAsked?.metadata?.event_payload?.ask?.answers?.includes("approve")),
    ],
    [
      "lifecycle.a_waiting_state_makes_no_move_until_the_world_does",
      WAITING.every((state) => heldIn(first).includes(state)),
    ],
    [
      "lifecycle.the_answer_on_the_ticket_releases_the_work",
      transitions(first).includes("CLARIFYING>READY"),
    ],

  ];
}

function clarifyingChecks(first: World): Check[] {
  const reReadCall = agentCallsFor(first, "triage").find((call) => call.prompt.includes("answered:"));
  const ask = first.slack.messages.find((message) => message.metadata?.event_type === "amy_ask");

  return [
    // The answer, and that it reached the agent rather than being re-asked.
    // The world answers exactly once (see the CLARIFYING guard), so the
    // question comments amy left can only ever be one — a machine that
    // re-asked would have left two.
    [
      "clarifying.clears_when_the_question_is_answered",
      Boolean(
        reReadCall &&
          transitions(first).includes("CLARIFYING>READY") &&
          reReadCall.prompt.includes("U0OWNER answered:") &&
          reReadCall.prompt.includes("approve"),
      ),
    ],
    [
      "lifecycle.an_ask_is_answered_by_a_press",
      Boolean(
        ask?.metadata?.event_payload?.ask?.prompt === "Should the invoice total use BRL?" &&
          ask.metadata.event_payload.ask.answers?.includes("approve") &&
          ask.reactions?.some((reaction) => reaction.name === "white_check_mark" && reaction.users.includes(SLACK_OPERATOR)) &&
          transitions(first).includes("CLARIFYING>READY") &&
          reReadCall?.prompt.includes("Should the invoice total use BRL?") &&
          reReadCall.prompt.includes("approve"),
      ),
    ],
    [
      "clarifying.does_not_ask_the_same_question_twice",
      first.slack.messages.filter((message) => message.metadata?.event_type === "amy_ask" &&
        message.metadata.event_payload?.ask?.prompt === "Should the invoice total use BRL?").length === 1,
    ],
    [
      "clarifying.ignores_its_own_comments",
      Boolean(
        reReadCall &&
          reReadCall.prompt.includes("U0OWNER answered:") &&
          !reReadCall.prompt.includes("U0AMYBOT"),
      ),
    ],

  ];
}

/** The first round: the gate said red, and the work went back to the step that changes code. */
function redGateSentItBack(first: World, implementCalls: AgentCall[]): Check {
  return [
    "lifecycle.a_red_gate_sends_the_work_back_to_the_agent",
    transitions(first).includes("verdict>IMPLEMENTING") &&
      first.record.calls?.[`${TICKET}/GATE#1`]?.state === "RED" &&
      implementCalls.length >= 2 &&
      Boolean(implementCalls[1]?.at),
  ];
}

/** The pull request, opened only once the gate had gone green on the head it read. */
function nothingReachedThePullRequestEarly(
  first: World,
  seen: {
    readonly pullsOpened: readonly GhCall[];
    readonly green: TicketRecord["calls"] extends Record<string, infer C> | undefined ? C | undefined : undefined;
    readonly greenAt: string | undefined;
  },
): Check {
  const { pullsOpened, green, greenAt } = seen;
  return [
    "lifecycle.nothing_reaches_a_pull_request_until_the_gate_is_green",
    Boolean(
      pullsOpened.length === 1 &&
        pullsOpened[0] !== undefined &&
        green?.state === "GREEN" &&
        greenAt !== undefined &&
        new Date(pullsOpened[0].at) > new Date(greenAt) &&
        first.record.calls?.[`${TICKET}/GATE#1`]?.state === "RED",
    ),
  ];
}

/** The automated reviewer's comment, taken up before anybody was asked to look. */
function botAnsweredBeforeAHuman(
  threads: readonly AgentCall[],
  reviewRequests: readonly GhCall[],
): Check {
  return [
    "lifecycle.the_bot_is_answered_before_a_human_is_asked",
    Boolean(
      threads[0]?.prompt.includes("BOT-1") &&
        reviewRequests[0] &&
        new Date(threads[0].at) < new Date(reviewRequests[0].at),
    ),
  ];
}

function gateChecks(first: World): Check[] {
  const green = first.record.calls?.[`${TICKET}/GATE#2`];
  const greenAt = green?.history.at(-1)?.at;
  const implementCalls = agentCallsFor(first, "implement");
  const pullsOpened = ghApiCalls(first, "POST", /^\/repos\/[^/]+\/[^/]+\/pulls$/);

  return [
    // The gate, which is the only thing that lets work out of the door.
    redGateSentItBack(first, implementCalls),
    [
      "lifecycle.the_agent_is_told_what_the_gate_said",
      Boolean(
        implementCalls[1]?.retry &&
          implementCalls[1].prompt.includes('grep -q "currency:" invoice.md') &&
          implementCalls[1].prompt.includes("exited 1"),
      ),
    ],
    nothingReachedThePullRequestEarly(first, { pullsOpened, green, greenAt }),

    // The repository, which is where the claim "implemented" is settled.
    [
      "lifecycle.the_branch_the_tracker_named_is_what_gets_pushed",
      first.branches.includes(BRANCH) && first.commits.length >= 3,
    ],
    [
      "lifecycle.the_pull_request_is_opened_on_that_branch",
      first.pull?.head === BRANCH &&
        first.pull?.base === "main" &&
        first.pull?.title === `${TICKET}: Show the currency on the invoice total`,
    ],

  ];
}

/**
 * The implementation calls a review comment was handed to, in order.
 *
 * Judging a comment is the implementation's now: `IMPLEMENTING` is the one
 * place code changes, and the step that changes it is the step that says what
 * it did about each comment it was asked to answer.
 */
function threadCalls(first: World): AgentCall[] {
  return agentCallsFor(first, "implement").filter((call) => /^\[[^\]]+\] .* said:/m.test(call.prompt));
}

function reviewChecks(first: World): Check[] {
  const threads = threadCalls(first);
  const reviewRequests = ghApiCalls(first, "POST", /\/requested_reviewers$/);
  const ceilingHold = first.trail.find(
    (look) => look.after === "REVIEWER_ASSIGNED" && look.before === "REVIEWER_ASSIGNED",
  );

  return [
    // Review, and the two currencies it spends.
    botAnsweredBeforeAHuman(threads, reviewRequests),
    [
      // The write the lifecycle was missing: the machine fixed BOT-1 and
      // pushed, the forge kept the conversation open, and the machine closed
      // the thread itself — by id, in one mutation — instead of spending
      // rounds against a button nobody could press. The next look reads it
      // resolved, which is how the state leaves on its exit condition.
      "lifecycle.the_thread_the_machine_answered_is_closed",
      Boolean(
        first.pull?.threads.some(
          (thread) => thread.id === "BOT-1" && thread.isResolved && thread.author === BOT,
        ) &&
          ghCallsMatching(first, "graphql", "resolveReviewThread(input: {threadId: $id})", "id=BOT-1")
            .length === 1 &&
          first.pull?.threads.some((thread) => thread.id === "HUM-1" && thread.isResolved) &&
          ghCallsMatching(first, "graphql", "resolveReviewThread(input: {threadId: $id})", "id=HUM-1")
            .length === 1,
      ),
    ],
    [
      "lifecycle.nobody_is_assigned_while_every_reviewer_is_at_the_ceiling",
      Boolean(ceilingHold?.said.includes("open review(s)")) &&
        // The operator is told, in the work's thread, that nobody was assigned.
        first.slack.messages.some((message) => message.user === SLACK_BOT &&
          message.text.includes(`${TICKET} has a pull request open and nobody assigned`)) &&
        first.moves.some((move) => move.state === "REVIEWER_ASSIGNED"),
    ],
    [
      "lifecycle.review_load_is_counted_across_every_repository",
      first.record.reviewer === "ada" &&
        ghCallsMatching(first, "pr", "list", REPO).length > 0 &&
        ghCallsMatching(first, "pr", "list", OTHER_REPO).length > 0,
    ],
    [
      "lifecycle.a_stale_review_does_not_count",
      // Both looks happened with a review by ada already on the pull request,
      // and both waited, because it was against the head before the fix.
      heldIn(first).filter((state) => state === "HUMAN_REVIEW").length === 2,
    ],
    [
      // The round that answers a reviewer's comments publishes and asks them
      // to look again: every changes-requested review is followed by a request
      // of its own, and the one reviewer the work records is who it is asked of.
      "lifecycle.a_second_review_is_requested_after_changes",
      first.record.reviewer === "ada" &&
        reviewRequests.length >= 2 &&
        (first.pull?.reviews ?? [])
          .filter((review) => review.state === "CHANGES_REQUESTED")
          .every((review) =>
            reviewRequests.some((request) => new Date(request.at) > new Date(review.submittedAt)),
          ),
    ],

  ];
}

function disagreementChecks(first: World): Check[] {
  const threads = threadCalls(first);
  const followUp = first.tracker.issues.find((issue) => issue.parentId === "uuid-BILL-4021");

  return [
    // The disagreement, which is the one thing that must never be dropped.
    [
      "lifecycle.a_disagreement_goes_to_the_owner_as_a_follow_up",
      Boolean(followUp) && first.record.escalation?.followUpTicketId === followUp?.identifier,
    ],
    [
      // Folded from the move rather than from the record's state, which is
      // already ESCALATED by the time the fold sees it — and the answer sends
      // the work back to the state that raised the escalation, then forgets it.
      "escalating.remembers_the_state_it_interrupted",
      first.trail.some((look) => look.before === "COPILOT_WAIT" && look.after === "ESCALATED" && look.resumeAt === "COPILOT_WAIT") &&
        first.trail.some((look) => look.before === "ESCALATED" && look.after === "COPILOT_WAIT" && look.resumeAt === undefined),
    ],
    [
      "lifecycle.the_owners_answer_reopens_the_judgement",
      threads.filter((call) => call.prompt.includes("HUM-2")).length === 2 &&
        first.record.judged.every((verdict) => verdict.verdict === "fixed"),
    ],

  ];
}

function handoffChecks(first: World, second: World): Check[] {
  const budgetRuns = /(\d+) run\(s\)/.exec(first.budget.out)?.[1];

  return [
    // The handoff, which is the whole point of the machine.
    [
      "lifecycle.the_ticket_lands_in_qa_owned_by_qa",
      statusOf(first, TICKET) === "In QA" && issueIn(first, TICKET)?.assigneeId === "u-grace",
    ],
    [
      "lifecycle.the_ticket_walks_the_lifecycle_in_order",
      transitions(first).join(",") === EXPECTED.join(","),
    ],
    [
      "lifecycle.one_look_makes_at_most_one_move",
      first.trail.every((look) => look.said.split("->").length <= 2),
    ],
    [
      "lifecycle.the_machine_settles_instead_of_spinning",
      first.record.state === "DONE" &&
        first.trail.at(-1)?.said.includes("nothing due") &&
        first.queueReady.length === 0,
    ],
    [
      "lifecycle.what_the_agents_spent_is_read_off_the_log",
      budgetRuns === String(first.agentCalls.length) && first.budget.out.includes("allowed"),
    ],

    // A run that litters is a run nobody repeats. The world is a scratch
    // directory, the tracker is a child process, and the 64 MB executable is
    // built inside the directory the harness deletes.
    [
      "lifecycle.the_run_leaves_nothing_behind",
      !first.leftBehind && !second.leftBehind && !fs.existsSync(path.join(first.root, "home")),
    ],

    // Reproducible, which is the only way any of the above stays true.
    [
      "lifecycle.the_same_run_twice_leaves_the_same_trail",
      transitions(second).join(",") === transitions(first).join(","),
    ],

  ];
}

function worktreeChecks(first: World): Check[] {
  return [
    // The worktree is the workplace: two ticket ids, one repository, neither
    // touching the standing checkout or the other's branch.
    [
      "worktree.two_items_in_one_repository_run_concurrently",
      Boolean(first.secondRecord) &&
        first.twoTreesBeforePrune &&
        first.worktreePaths.first !== first.worktreePaths.second,
    ],
    [
      "worktree.the_agent_the_gate_and_git_effects_receive_the_own_path",
      agentCallsFor(first, "implement").every((call) => call.cwd === first.worktreePaths.first) &&
        first.worktreeBranches.first === BRANCH,
    ],
    [
      "worktree.a_crash_or_dirty_tree_never_deletes_a_worktree",
      // The prune's output is drawn from its schema: nothing removed is an
      // empty `removed`, which the command line draws as none.
      first.dirtyPrune.code === 0 && first.dirtyStillThere && /removed\s+\(none\)/.test(first.dirtyPrune.out),
    ],
    [
      "worktree.a_terminal_clean_tree_is_prunable_after_retention",
      first.cleanPrune.code === 0 && first.firstPruned &&
        first.worktreeEvents.some((event) => event.kind === "worktree.removed" && event.detail?.workId === TICKET),
    ],
    [
      "worktree.the_list_names_state_workflow_repo_branch_and_cleanliness",
      ["terminal", "tickets", REPO, BRANCH, "clean"].every((word) => first.worktreesBeforePrune.out.includes(word)),
    ],
    [
      "worktree.an_orphaned_tree_is_offered_for_recovery",
      first.orphanedList.code === 0 && first.orphanedList.out.includes(TICKET_TWO) && first.orphanedList.out.includes("orphaned"),
    ],
    [
      "worktree.prune_refuses_an_in_flight_tree",
      first.dirtyPrune.code === 0 && first.twoTreesBeforePrune,
    ],
    [
      "worktree.preparing_an_item_never_repoints_the_shared_checkout_branch",
      first.standingBranch === "main" && first.worktreeBranches.first === BRANCH,
    ],

  ];
}

function checkoutChecks(first: World): Check[] {
  return [
    // A checkout root per repository: a repository that named its own root is
    // found there, the root still answers for the rest, and a missing
    // checkout names which root was asked.
    [
      "checkout.a_repository_can_name_its_own_root",
      Boolean(
        first.thirdRecord?.state === "DONE" &&
          first.thirdPull?.head === THIRD_BRANCH &&
          first.thirdTreeExists &&
          first.thirdTreeSource === first.thirdNamedRoot &&
          first.thirdTreeBranch === THIRD_BRANCH &&
          first.thirdGateRanInNamedRoot,
      ),
    ],
    [
      "checkout.the_root_still_answers_for_the_rest",
      Boolean(
        // The first ticket's work ran in the shared-root checkout's tree, cut
        // from checkouts/widgets; the branch the tracker named is on the
        // origin the shared root's clone pushes to.
        first.branches.includes(BRANCH) &&
          first.commits.length >= 3 &&
          // And the doctor says so: the widgets checkout is asked of the
          // workspace root, the gadgets one of its own.
          first.thirdDoctor.code === 0 &&
          first.thirdDoctor.out.includes(`asked the workspace root (${first.thirdDoctorWorkspaceSpelling})`) &&
          first.thirdDoctor.out.includes(`asked its own root (${first.thirdDoctorNamedSpelling})`),
      ),
    ],
    [
      "checkout.a_missing_checkout_names_which_root_was_asked",
      // A checkout that is missing names the root it was asked of: the world
      // leaves no third repository configured, so the doctor's own answer for
      // the named one is the proof — the label is the same one a missing
      // checkout would carry, with the root spelled out either way.
      first.thirdDoctor.code === 0 &&
        first.thirdDoctor.out.split("\n").some((line) =>
          line.startsWith("ok   checkout acme/gadgets") &&
          line.includes(`its own root (${first.thirdDoctorNamedSpelling})`),
        ),
    ],

  ];
}

function extraChecks(first: World): Check[] {
  return [
    // Extras: true every day, and reported rather than required.
    [
      "lifecycle.setup_writes_the_config_and_the_roster",
      first.initWrote && first.init.code === 0,
    ],
    [
      "lifecycle.confirming_the_roster_says_who_is_in",
      first.confirm.out.includes("ada") &&
        first.confirm.out.includes("alan") &&
        first.confirm.out.includes("grace"),
    ],
    [
      "lifecycle.doctor_passes_before_a_ticket_is_touched",
      first.doctor.code === 0 && first.doctor.out.includes("ready"),
    ],
    [
      "lifecycle.the_roster_is_only_questioned_on_a_workday",
      first.doctorStaleWorkday
        ? first.doctorStale.code !== 0 && first.doctorStale.out.includes("roster confirmed for today")
        : first.doctorStale.code === 0,
    ],
    [
      "lifecycle.a_personal_key_is_sent_raw",
      first.trackerCalls.every((call) => !call.authorization.startsWith("Bearer ")),
    ],
    [
      "lifecycle.status_says_where_the_work_stands",
      first.statusAll.out.includes("DONE") && first.statusAll.out.includes(`#${first.pull?.number}`),
    ],
    // Finished work leaves the listing. `discover` already refuses to queue a
    // record in a terminal state, so what is left is a line that never goes
    // away, and a list that only grows stops being read.
    [
      "lifecycle.finished_work_leaves_the_listing",
      !first.status.out.includes("DONE") && first.status.out.includes("1 finished, not shown"),
    ],
  ];
}

/**
 * The roster the confirm stamped, and the assignment the walk made, as one
 * profile's own file.
 */
function rosterChecks(first: World): Check[] {
  const stamped = first.confirm.out.match(/confirmed for\s+(\d{4}-\d{2}-\d{2})/)?.[1] ?? "";
  const hosts = (first.rosterFile ?? "")
    .split("\n")
    .filter((line) => line.trim().startsWith("host: "))
    .map((line) => line.trim().slice("host: ".length).trim());
  return [
    [
      "lifecycle.the_roster_is_the_profiles",
      stamped.length === 10 &&
        typeof first.rosterFile === "string" &&
        first.rosterFile.includes(`confirmedOn: ${stamped}`) &&
        !first.rosterAtRoot &&
        first.record.reviewer !== undefined &&
        hosts.includes(first.record.reviewer),
    ],
  ];
}

/**
 * The engine's delay is its setting, held apart from the ticket's poll.
 *
 * Run at the end, so the lifecycle the run just proved is untouched by the
 * edit: the ticket's own poll is turned to a number nothing defaults to, the
 * machine is asked to boot again, and the engine's list of settings is read
 * once more. If the engine's retry were still derived from that poll, the
 * number the machine was just told would show up over there — it does not.
 */
function retune(root: string): { edited: string; doctor: Said; explainEngine: Said } {
  const file = path.join(root, "home", ".amy", "config.yaml");
  const edited = fs.readFileSync(file, "utf-8").replace("pollBackoffMs: 0", "pollBackoffMs: 4242");
  if (edited === fs.readFileSync(file, "utf-8") || !edited.includes("pollBackoffMs: 4242")) {
    throw new Error("retune did not find the poll to turn: the config drifted from the form the assertions read");
  }
  fs.writeFileSync(file, edited);
  const doctor = amy(root, ["doctor"]);
  const explainEngine = amy(root, ["config", "explain", "@amykit/plugin-serial-engine"]);
  return { edited, doctor, explainEngine };
}

/** The command line and the brake, on the installed executable. */
function commandChecks(first: World): Check[] {
  return [
    [
      // The command is the workflow's own: it is listed with the package that
      // brought it, and a machine driving this workflow can confirm a roster.
      "lifecycle.a_workflow_command_is_its_own",
      /\broster\b/.test(first.help.out.replace(/\s+/g, " ")) &&
        first.help.out.includes("@amykit/workflow-ticket-to-qa") &&
        first.confirm.code === 0,
    ],
    [
      // One brake for the machine: stop --all holds the next run, and start
      // is what lets it go.
      "lifecycle.stop_all_holds_until_start",
      first.stopped.code === 0 &&
        first.stopped.out.includes("Nothing starts until") &&
        // The loop is over. Its pid file may stay behind on purpose when an
        // after-timed update is pending; `running()` clears a dead one on the
        // next read, so the brake's claim is the process, not the file.
        first.inFlight.ended &&
        first.heldRun.code !== 0 &&
        first.heldRun.out.includes("handbrake") &&
        first.started.code === 0 &&
        first.releasedRun.code === 0 &&
        !first.releasedRun.out.includes("handbrake"),
    ],
  ];
}

/**
 * The engine retries on its own delay, not on a workflow's.
 *
 * The poll one profile tuned is turned to a number nothing defaults to
 * (4242), and the machine boots with it. What the engine's list of settings
 * says about retryDelayMs is unchanged through that — the same default
 * announced before and after — and the number carries over to nothing there.
 * The engine's retry and a ticket's poll started the same setting once; a
 * retune of the second must not be a retune of the first.
 */
function retuneChecks(first: World): Check[] {
  const retuned = first.retuned;
  const engine = retuned?.explainEngine.out ?? "";
  return [
    [
      "lifecycle.the_engine_retries_on_its_own_delay",
      retuned !== undefined &&
        retuned.edited.includes("pollBackoffMs: 4242") &&
        retuned.doctor.code === 0 &&
        retuned.explainEngine.code === 0 &&
        engine.includes("retryDelayMs") &&
        engine.includes("default 300000") &&
        !engine.includes("4242"),
    ],
  ];
}

const first = await lifecycle();
// A second world, from scratch, because "it worked once" and "it works" are
// different claims and only one of them is worth a gate.
const second = await lifecycle();
// A third, under the engine that moves the lanes of a fork side by side.
const sideBySide = await lifecycle("concurrent");

const assertions = assertionsFor(first, second, sideBySide);
const failed = assertions.filter((assertion) => assertion.status === "failed");

for (const assertion of failed) process.stderr.write(`FAILED ${assertion.type}\n`);
// A failure on a machine nobody can log into says nothing without what the
// doctor answered there: the doctor is what most assertions read.
if (failed.length > 0) {
  for (const [label, ran] of [
    ["doctor", first.doctor],
    ["doctor, third repository", first.thirdDoctor],
    ["doctor, retuned", first.retuned?.doctor],
  ] as const) {
    if (ran && ran.code !== 0) process.stderr.write(`--- ${label} exited ${ran.code}:\n${ran.out}\n`);
  }
}

fs.writeFileSync(
  reportPath,
  `${JSON.stringify(
    {
      scenario: "ticket-to-qa",
      status: failed.length === 0 ? "passed" : "failed",
      goal:
        "One of my tickets is in progress with a question hanging over it. I want to find it in QA, " +
        "owned by whoever is on QA today, with a pull request that a person who was not already buried " +
        "reviewed and approved, the automated reviewer's comments answered, and the one comment I had to " +
        "settle brought to me instead of guessed at. I want to be told once when it needs me, and I do not " +
        "want to watch it.",
      artifact: {
        package: "@amykit/cli",
        entry: "the installed executable, driven by `amy discover` and `amy tick`",
        built_by: "scripts/install.sh",
      },
      observed: {
        assertions_run: assertions.length,
        assertions_failed: failed.length,
        version: first.version.out,
        looks: first.trail.length,
        transitions: transitions(first),
        held_in: heldIn(first),
        in_flight_at_the_brake: first.inFlight,
        what_the_world_did: first.moves.map((move) => move.move),
        agent_calls: first.agentCalls.map((call) => call.step),
        gh_calls: first.ghCalls.length,
        tracker_calls: first.trackerCalls.length,
        commits_on_the_branch: first.commits,
        reviewer: first.record.reviewer,
        follow_up: first.record.escalation?.followUpTicketId,
        final_status: statusOf(first, TICKET),
        brief_show: first.briefShow,
        budget: first.budget.out.split("\n").at(-1),
        second_run_transitions: transitions(second).length,
        concurrent_run_transitions: transitions(sideBySide).length,
        concurrent_looks_that_moved_lanes_side_by_side: sideBySide.sideBySide,
        gate_runs: first.gateRuns,
      },
      assertions,
    },
    null,
    2,
  )}\n`,
  "utf-8",
);

process.stdout.write(
  `${assertions.length - failed.length}/${assertions.length} assertions passed in ${first.trail.length} looks\n`,
);
process.exit(failed.length === 0 ? 0 : 1);

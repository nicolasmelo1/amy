import type {
  BriefDeclaration,
  BriefOperation,
  BriefStore,
  EnqueueRequest,
  Operation,
  OperationContext,
  QueueItem,
} from "@amykit/core";

export interface BriefSectionInfo {
  readonly phase: string | null;
  readonly section: string;
}

export interface BriefPhaseInfo {
  readonly phase: string | null;
  readonly workflow: string;
  readonly sections: string[];
  readonly check: boolean;
}

export interface BriefSectionsResult {
  readonly phases: BriefPhaseInfo[];
  readonly sections: BriefSectionInfo[];
}

export interface BriefShowResult {
  readonly id: string;
  readonly found: boolean;
  readonly sections: string[];
  readonly content?: string;
  readonly text?: string;
  readonly revision?: number;
  readonly explains?: string[];
  readonly updatedAt?: string;
}

export interface BriefWriteResult {
  readonly id: string;
  readonly section: string;
  readonly written: boolean;
  readonly revision?: number;
}

export interface BriefRefusal {
  readonly phase: string | null;
  readonly workflow: string;
  readonly section?: string;
  readonly rule: string;
}

export interface BriefCheckResult {
  readonly id: string;
  readonly ok: boolean;
  readonly missing: string[];
  readonly problems: string[];
  readonly revision?: number;
  readonly refusals?: BriefRefusal[];
  readonly next?: { readonly phase: string | null; readonly section: string } | null;
}

/** What a mounted workflow declared about its brief, with the phase that declared it. */
export interface BriefPhaseSource {
  readonly phase: string | null;
  readonly workflow: string;
  readonly declaration?: BriefDeclaration;
}

/** The host assembled the brief's mount: declarations, store and offered operations, or why not. */
export type BriefMount =
  | {
      readonly ok: true;
      readonly profile: string;
      readonly briefs: readonly BriefPhaseSource[];
      readonly store: BriefStore;
      readonly offered: readonly BriefOperation[];
    }
  | { readonly ok: false; readonly why: string };

/** One answer read from infrastructure: bytes from a file, or why they could not be read. */
export type BriefReadResult = { readonly body: string } | { readonly refused: string };

/**
 * The brief domain's infrastructure: assembly of the mount, and reading an
 * answer from a file or from standard input. The section rules — what is
 * declared, what is blank, what changes and what revision that makes — live
 * in BriefService, not here.
 */
export interface BriefRuntime {
  mount(): Promise<BriefMount>;
  readFile?(from: string): Promise<BriefReadResult>;
  readStdin?(): Promise<string>;
}

export interface ConfigExplainResult {
  readonly path: string;
  readonly profiles: string[];
  readonly entries: string[];
  readonly lines?: string[];
  readonly problems?: string[];
  readonly failed?: boolean;
}

export interface ConfigRuntime {
  explain(input: { key?: string }): Promise<ConfigExplainResult>;
}

/** One profile's name, as a contribution records the profiles that mount it. */
export interface ContractProfile {
  readonly name: string;
}

/** The part of an installed contribution the contract projection reads: its operations and mounting profiles. */
export interface ContractContribution {
  readonly operations: readonly Operation[];
  readonly profiles: readonly ContractProfile[];
}

/** A contract's scope: the profile whose mounted operations are usable; absent, every installed operation is. */
export interface ContractScope {
  readonly profile?: string;
}

/** What the host gathers for a contract read: the installed contributions and the profile the reader scoped to. */
export interface ContractInstall {
  readonly contributions: readonly ContractContribution[];
  readonly profile?: string;
}

export interface ContractRuntime {
  /** Gathers the install's contributions and selected profile; the domain owns the projection policy. */
  install(): Promise<ContractInstall>;
}

export interface DiscoveryResult {
  readonly discovered: number;
  readonly items: string[];
}

export interface DiscoveryRuntime {
  discover(): Promise<DiscoveryResult>;
}

export interface DoctorResult {
  readonly ok: boolean;
  readonly findings: string[];
  readonly problems?: number;
  readonly supervisor?: { readonly kind: string; readonly name?: string; readonly detail?: string } | null;
}

export interface UpdateResult {
  readonly ok?: boolean;
  readonly updated: boolean;
  readonly package?: string;
  readonly version?: string;
  readonly message: string;
  /** The exit code the update ended with: 0, 1 recoverable, 2 busy, 3 incomplete. */
  readonly code?: number;
}

export interface InstallRuntime {
  doctor(): Promise<DoctorResult>;
  update(input: { package?: string; check?: boolean; repair?: boolean }): Promise<UpdateResult>;
}

export interface MachineStartResult {
  readonly started: boolean;
  readonly resumed: boolean;
  readonly pid?: number;
  readonly profile?: string;
  readonly message: string;
  readonly log?: string;
}

export interface MachineStopResult {
  readonly stopped: boolean;
  readonly paused: boolean;
  readonly pid?: number;
  readonly profile?: string;
  readonly message: string;
}

export interface MountCheckResult {
  readonly ok: boolean;
  readonly profile?: string;
  readonly problems: string[];
}

export interface MachineRuntime {
  startDaemon(input: { profile?: string; foreground?: boolean; every?: string; detached?: boolean }): Promise<{ started: boolean; pid?: number; profile?: string; message: string; log?: string }>;
  stopDaemon(input: { all?: boolean; profile?: string }): Promise<{ stopped: boolean; pid?: number; profile?: string; message: string }>;
  checkMount(input: { profile?: string; all?: boolean }): Promise<MountCheckResult>;
}

export interface PluginInfo {
  readonly name: string;
  readonly spec: string;
  readonly kind?: string;
  readonly profile?: string;
}

export interface PluginAddResult {
  readonly ok?: boolean;
  readonly added: boolean;
  readonly spec: string;
  readonly name?: string;
  readonly message: string;
}

export interface PluginListingEntry {
  readonly spec: string;
  readonly loaded: boolean;
  readonly installed: boolean;
  readonly version?: string;
}

export interface PluginAssemblySummary {
  readonly ports: number;
  readonly actions: number;
  readonly contributions: number;
  readonly workflow?: string;
  readonly problems: string[];
}

export interface PluginListResult {
  readonly plugins: string[];
  readonly profile?: string;
  readonly source?: string;
  readonly entries?: PluginListingEntry[];
  readonly problems?: string[];
  readonly installed?: string[];
  readonly mountedCount?: number;
  readonly assembled?: PluginAssemblySummary;
}

export interface PluginsRuntime {
  add(input: { spec: string; profile?: string; fork?: boolean; package?: boolean; to?: string }): Promise<PluginAddResult>;
  list(): Promise<PluginListResult>;
}

export interface QueueItemSummary {
  readonly id: string;
  readonly workId: string;
  readonly reason: string;
  readonly attempt: number;
}

export interface QueueListResult {
  readonly items: string[];
  readonly count: number;
}

export interface QueuePruneResult {
  readonly pruned: number;
  readonly retiredBriefs: number;
  readonly days: number;
}

export interface QueueRecoverResult {
  readonly recovered: number;
  readonly ids: string[];
}

export interface QueuePolicy {
  readonly retentionDays: number;
  readonly staleClaimMs: number;
  readonly isProjectProfile?: boolean;
}

export interface QueueBriefRetirement {
  retire(days: number, now: Date): Promise<number>;
}

export interface QueueRuntime {
  /** Opens the profile's queue port when not already mounted on `context.port("Queue")`. */
  openQueue(): Promise<import("@amykit/core").Queue>;
  /** Reads the profile's retention and stale-claim policy. */
  policy(): Promise<QueuePolicy>;
  /** Optional brief retirement hook for profile-local briefs during prune. */
  briefRetirement?: QueueBriefRetirement;
}

export interface SkillsInstallResult {
  readonly written: number;
  readonly targets: string[];
  readonly message: string;
}

export interface SkillsRuntime {
  detectHarnesses(): Promise<string[]>;
  install(input: { all?: boolean; harness?: string; dir?: string; recorded?: boolean }): Promise<SkillsInstallResult>;
}

export interface StatusSnapshotInput {
  readonly all?: boolean;
  readonly at: string;
  readonly home: string;
  readonly profile: string;
  readonly workflow: string;
  readonly mounted: boolean;
  readonly problems: readonly string[];
  readonly states: readonly string[];
  readonly waitingStates: readonly string[];
  readonly terminalStates: readonly string[];
  readonly records: readonly Record<string, unknown>[];
  readonly queue: {
    readonly due: number;
    readonly pending: number;
    readonly running: number;
    readonly finished: number;
  };
  readonly phases: readonly Record<string, unknown>[];
  readonly loop: { readonly pid: number; readonly workflow: string; readonly startedAt: string } | null;
  readonly pauseReason: string | null;
  readonly notes: number;
  readonly needsInput: number;
  readonly usage: readonly Record<string, unknown>[];
}

export interface StatusReadResult {
  readonly all?: boolean;
  readonly running: boolean;
  readonly paused: boolean;
  readonly pid?: number;
  readonly profile?: string;
  readonly active: number;
  readonly queued: number;
  readonly summary: string;
  readonly at?: string;
  readonly home?: string;
  readonly workflow?: string;
  readonly mounted?: boolean;
  readonly problems?: string[];
  readonly states?: string[];
  readonly waitingStates?: string[];
  readonly terminalStates?: string[];
  readonly records?: Record<string, unknown>[];
  readonly queue?: {
    readonly due: number;
    readonly pending: number;
    readonly running: number;
    readonly finished: number;
  };
  readonly phases?: Record<string, unknown>[];
  readonly loop?: { readonly pid: number; readonly workflow: string; readonly startedAt: string } | null;
  readonly pauseReason?: string;
  readonly notes?: number;
  readonly needsInput?: number;
  readonly usage?: Record<string, unknown>[];
}

export interface BudgetWindowSummary {
  readonly window: string;
  readonly runs: number;
  readonly tokens: number;
  readonly costUsd: number;
  readonly prevented: number;
  readonly unpriced: number;
}

export interface BudgetReadResult {
  readonly ceiling?: number;
  readonly spent: number;
  readonly remaining?: number;
  readonly records: number;
  readonly allowed?: boolean;
  readonly reason?: string;
  readonly windows?: BudgetWindowSummary[];
  readonly usage?: Record<string, unknown>[];
  readonly report?: string;
}

export interface BudgetSourceData {
  readonly rawBudget: unknown;
  readonly events: (since: Date) => readonly import("@amykit/core").Event[];
  readonly usage: () => Promise<readonly Record<string, unknown>[]>;
  readonly clock?: () => Date;
}

export interface StatusRuntime {
  readStatus?(input: { profile?: string; all?: boolean }): Promise<StatusReadResult>;
  readBudget?(): Promise<BudgetReadResult>;
  readSnapshot?(input: { profile?: string; all?: boolean }): Promise<StatusSnapshotInput>;
  readBudgetSource?(): Promise<BudgetSourceData>;
}

export interface WorkItemSummary {
  readonly id: string;
  readonly state?: string;
  readonly summary?: string;
}

export interface WorkLookResult {
  readonly profile?: string;
  readonly count: number;
  readonly items: string[];
  readonly message?: string;
}

/** The move one pass took, as the domain's own discriminated result (never a bare kind). */
export type WorkMoveOutcome =
  | { readonly kind: "idle" }
  | { readonly kind: "stopped"; readonly reason: string }
  | {
      readonly kind: "worked";
      readonly workId: string;
      readonly from: string;
      readonly to: string;
      readonly plan?: string;
      readonly why: string;
      readonly retryAfterMs?: number;
    }
  | { readonly kind: "failed"; readonly workId: string; readonly state: string; readonly error: string }
  | {
      readonly kind: "parked";
      readonly workId: string;
      readonly state: string;
      readonly reason: string;
      readonly retryAfterMs: number;
    };

/** What discovery could not look at before the deadline, if anything. */
export interface WorkPassMissed {
  readonly host: string;
  readonly deadlineMs: number;
}

export interface WorkTickResult {
  readonly ticked: boolean;
  readonly processed: number;
  readonly summary: string;
  readonly found?: string[];
  readonly moved?: WorkMoveOutcome;
  readonly missed?: WorkPassMissed;
  /** Whether the move failed, which a command line has always exited 1 for. */
  readonly failed?: boolean;
}

/** One pass of a run, kept whole so the door can render each move as it happened. */
export interface WorkRunStep {
  readonly found: string[];
  readonly moved: WorkMoveOutcome;
  readonly missed?: WorkPassMissed;
}

export interface WorkRunResult {
  readonly ran: boolean;
  readonly paused: boolean;
  readonly processed: number;
  readonly summary: string;
  readonly steps?: WorkRunStep[];
  readonly max?: number;
  readonly stopped?: boolean;
  readonly stopReason?: string;
  /** Whether any move failed, which a command line has always exited 1 for. */
  readonly failed?: boolean;
}

export interface WorkPassOutcome {
  readonly found: string[];
  readonly moved: WorkMoveOutcome;
  readonly missed?: WorkPassMissed;
}

interface WorkExecutionSession {
  onePass(options: { discover: boolean }): Promise<WorkPassOutcome>;
  cancelRunning?(): void;
}

/** The little of a queue a look touches: enough to ask and to move one look, nothing more. */
export interface WorkLookQueue {
  running(): readonly QueueItem[];
  pending(): readonly QueueItem[];
  promote(workId: string, now: Date): number;
  enqueue(request: EnqueueRequest, now: Date): QueueItem;
}

/** The one store operation a look needs: changing a record, or leaving it as it is. */
export interface WorkLookStore {
  updateRecord(workId: string, change: (record: Record<string, unknown>) => Record<string, unknown> | undefined): void;
}

/** Where a look reaches the queue and the store; the host supplies these, the domain decides what to ask. */
export interface WorkLookSource {
  readonly profile?: string;
  readonly queue: WorkLookQueue;
  readonly store: WorkLookStore;
  readonly now?: Date;
}

export interface WorkRuntime {
  /** The queue and store one look reaches; the domain owns the poke and the record decision. */
  lookSource?(): WorkLookSource | Promise<WorkLookSource>;
  tick?(input: { profile?: string }): Promise<WorkTickResult>;
  run?(input: { once?: boolean; profile?: string; max?: string }): Promise<WorkRunResult>;
  /** Reusable execution primitive: runs a callback inside a mounted work session. */
  withSession?<T>(fn: (session: WorkExecutionSession) => Promise<T>): Promise<T>;
  /** What the runtime resolves before a run accepts its input: the profile it drives. */
  ensureRunnable?(): void | Promise<void>;
  /** Whether manual tick should run discovery first (defaults to true). */
  readonly discoverOnTick?: boolean;
  /** Whether manual run should run discovery first (defaults to true). */
  readonly discoverOnRun?: boolean;
}

export interface WorkflowNewResult {
  readonly created: boolean;
  readonly name: string;
  readonly directory: string;
}

export interface WorkflowAddResult {
  readonly added: boolean;
  readonly spec: string;
  readonly name?: string;
  readonly directory?: string;
  readonly entry?: string;
}

export interface WorkflowCheckResult {
  readonly name: string;
  readonly mode: "walk" | "compose";
  readonly ok: boolean;
  readonly problems: string[];
  readonly summary: string;
  readonly status?: string;
  readonly diagnostics?: Record<string, unknown>[];
  readonly composition?: Record<string, unknown>;
  readonly stubs?: string[];
  readonly drawnNotWalked?: { readonly from: string; readonly to: string }[];
  readonly covered?: Readonly<Record<string, string[]>>;
}

export interface WorkflowPatchResult {
  readonly patched: boolean;
  readonly name: string;
  readonly summary: string;
}

export interface WorkflowListItem {
  readonly name: string;
  readonly profile?: string;
  readonly spec: string;
  readonly records: number;
  readonly isDefault: boolean;
  readonly running: boolean;
  readonly local: boolean;
  readonly installed: boolean;
  readonly marks: string[];
}

export interface WorkflowListResult {
  readonly workflows: string[];
  readonly items?: WorkflowListItem[];
  readonly defaultProfile?: string;
  readonly localDirectory?: string;
}

export interface WorkflowsRuntime {
  create(input: { name: string; dir?: string }): Promise<WorkflowNewResult>;
  add(input: { spec: string; profile?: string }): Promise<WorkflowAddResult>;
  check(input: { name: string; mode: "walk" | "compose" }): Promise<WorkflowCheckResult>;
  patch(input: { name: string; file?: string; apply?: boolean; revision?: string }): Promise<WorkflowPatchResult>;
  list(): Promise<WorkflowListResult>;
}

/**
 * Typed infrastructure capabilities injected into `@amykit/services` through
 * `OperationContext.host`. Any adapter (CLI, HTTP server, SDK, tests) can
 * supply these capabilities without importing or starting the CLI.
 */
export interface ServicesRuntime {
  readonly brief?: BriefRuntime;
  readonly config?: ConfigRuntime;
  readonly contract?: ContractRuntime;
  readonly discovery?: DiscoveryRuntime;
  readonly install?: InstallRuntime;
  readonly machine?: MachineRuntime;
  readonly plugins?: PluginsRuntime;
  readonly queue?: QueueRuntime;
  readonly skills?: SkillsRuntime;
  readonly status?: StatusRuntime;
  readonly work?: WorkRuntime;
  readonly workflows?: WorkflowsRuntime;
}

/** Reads a typed capability from `OperationContext.host`, refusing clearly if absent. */
export function capabilityOf<K extends keyof ServicesRuntime>(
  context: OperationContext,
  key: K,
  operationId: string,
): NonNullable<ServicesRuntime[K]> {
  const runtime = context.host as ServicesRuntime | undefined;
  const capability = runtime?.[key];
  if (!capability) {
    throw new Error(`\`${operationId}\` requires the \`${String(key)}\` runtime capability, and none was provided`);
  }
  return capability as NonNullable<ServicesRuntime[K]>;
}

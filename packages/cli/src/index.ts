#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console } from "node:console";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
// Type-only: the CLI reports what a tick returned and mounts no engine itself.
import type { TickResult } from "@amykit/plugin-serial-engine";
import {
  BriefStore,
  CommandRunner,
  ConfigSchema,
  DeclaredFailure,
  Engine,
  FileStopSwitch,
  Mounted,
  NodeCommandRunner,
  WorkRecord,
  Workflow,
  answerTheChat,
  type Budget,
  type ChatDesk,
  type Operation,
  callPath,
  callStanding,
  laneStanding,
  describeBuild,
  mount,
  processAlive,
  stampId,
  unmetNeeds,
  WORKSPACE_PORT,
} from "@amykit/core";
import { FileEventLog } from "@amykit/plugin-file-log";
// Inspection builds these directly: `amy status` has to work even when a
// plugin will not mount, which is exactly when you want to look.
import { FileQueue } from "@amykit/plugin-file-queue";
import { FileStore } from "@amykit/plugin-file-store";
import { specTable } from "@amykit/model-specs";
import { USAGE_COLLECTION, type UsageReader, type UsageResult } from "@amykit/agent-kit";
import { usageThenNow, type StatusRecord, type SubscriptionUsage } from "./status-page.js";
import {
  AmyConfig,
  chatSkills,
  harnessSkills,
  configuredAutoUpdateProblems,
  configuredChatProblems,
  configuredMacOSProcessType,
  type MacOSProcessType,
  configuredSkillRoots,
  configsOfProfiles,
  defaultProfileOf,
  loadConfig,
  loadConfigFrom,
  addModeFor,
  profileSettings,
  profileSettingsFrom,
  removeExtraPlugin,
  removeProfile,
  writeExtraPlugins,
  writeProfilePlugins,
  writeWorkflowProfile,
} from "./config.js";
import { environmentFor, envFiles, loadEnvFiles } from "./env.js";
import { diagnose, supervisorCheck } from "./doctor.js";
import { CHAT_COMMANDS, chatAct, chatCommands } from "./chat-action.js";
import { LoopSpec, MachineFacts, RESTART_EXIT, findSupervisor, labelFor } from "./supervisor/index.js";
import { LoadResult, NOT_INSTALLED, installedPlugins, isFilesystemWorkflow, load, pluginVersion } from "./loader.js";
import { pluginResolver } from "./plugin-commands.js";
import { onePass } from "./pass.js";
import type { Pass } from "./pass.js";
import { Profile, profiles, resolveProfile } from "./profiles.js";
import { Assembled, ChatParts, assembleChat, assembleProfile, chatPartsOf, linkableHarnesses } from "./assemble.js";
import { pricedForTheCeiling } from "./chat-pricing.js";
import { resolveSetupPlugin, runSetupWalk } from "./setup.js";
import { PhaseBrief, briefsOf, phasesOf } from "./project.js";
import { installedStamp } from "./stamp.js";
import { explainReport } from "./config-explain.js";
import { hostPaths, pluginList, pluginSlices } from "./slices.js";
import { installIntoPluginsRoot } from "./install.js";
import {
  BootCheck,
  Picked,
  addFork,
  importPluginBySpec,
  installedPackageNames,
  nameInstalledPackage,
  uninstallFromPluginsRoot,
  unmetAction,
  whatBoots,
  whatMountingSays,
  whatPackageIs,
  withoutSpec,
  workflowProfileConflict,
  workflowProfileName,
} from "./add.js";
import { claimDaemonBoundary, claimExitedDaemon, clearDaemon, readDaemon, runLoop, running, runningForWorkflow, writeDaemon, DiscoveryCadence } from "./daemon.js";
import { Harness as HarnessTarget, harnesses, install, installedHarnesses, linkHarnessSkills } from "./harnesses.js";
import { shipped } from "./skills.js";
import { amyHome } from "./home.js";
import { paths, profileDaemonPids, profilePaths } from "./paths.js";
import { packageEntrySpecifier } from "./spec.js";
import { Carrier, carriedBy, configWithout, dropFork, stillMounted } from "./remove.js";
import { removeProfileAndState as forgetProfile } from "./removal.js";
import {
  CommandEnvironment,
  Contribution,
  checks as pluginChecks,
  gather,
  migrateRootFiles,
  runSetup,
  writeFiles,
} from "./plugin-commands.js";
import { readAnswer } from "./operations/answer.js";
import { ANSWERED, normalizeRecordArgv, register } from "./operations/commands.js";
import { refreshPricesWhenStale } from "./prices.js";
import { checkComposition, compositionOf, exportWorkflow, inspectWorkflow, localWorkflow, patchComposition, workflowsDirectory, writeWorkflow } from "./workflow.js";
import { addWorkflowInto } from "./workflow-add.js";
import { ForkTarget, applyForkUpdates, treeDigest, forkTargets, mergeForks, prepareForks, profileForkDirectories, readRecord, readTree, writeMarkedMerges, writeRecord, writeTree } from "./fork.js";
import { aboveRelease, belowRelease, compareVersions, Copy, firstParty, firstPartyCopies, Held, isRange, line, localRoot, migrateSettingsFile, move, Release, restore, Root, roots, survey, versionIn } from "./update.js";
import { beginAutoUpdateInvocation, clearIncompleteMutation, hasDaemonUpdate, hasPendingUpdate, repairIncompleteInstallation, incompleteInstallation, markPendingUpdate, markIncompleteMutation, runWithAutoUpdate, takePendingUpdate, UPDATE_BUSY, UPDATE_INCOMPLETE, UPDATE_RECOVERABLE, type IncompleteInstallation } from "./auto-update.js";
import { operationsOffered, services, type ServicesRuntime, type WorkMoveOutcome } from "@amykit/services";
import { plugin as setupWorkflowPlugin } from "@amykit/workflow-setup";
import { keepSkills, locateSkill, ownSkillRoot, recordWrite, skillRoots, writeSkills } from "./skills-record.js";

// One amy per machine, not one per directory: it is reached from whichever
// harness you are in, from wherever you happen to be standing.
const ruleRoot = process.env.AMY_COMMAND_RULE_ROOT;
if (ruleRoot !== undefined) {
  // A development check over a checkout, never loaded by an installed command:
  // the rule reads TypeScript, which the install does not carry.
  const { commandRuleProblems } = await import("./command-rule.js");
  const problems = commandRuleProblems(ruleRoot);
  for (const problem of problems) console.error(problem);
  process.exit(problems.length === 0 ? 0 : 1);
}

const home = amyHome();
const runner = new NodeCommandRunner();
// Read once, at the top, and handed to every log this process opens. A
// release that logged `dev` would be a stamp that cannot be joined to
// anything, which is the only thing it is for.
const stamp = installedStamp();
const build = stampId(stamp);
const stopSwitch = new FileStopSwitch(paths(home).stop);

// Before anything reads process.env, so a key kept in .env is picked up. The
// project first, then the profile, then the machine: the first file that has
// a key is the one the process keeps, and a key exported here beats all three.
const activeProfile = requestedProfile(process.argv) || defaultProfileOf(home);
const inheritedFileKeys = carriedEnvKeys(process.env.AMY_ENV_FROM_FILES);
delete process.env.AMY_ENV_FROM_FILES;
for (const key of inheritedFileKeys) delete process.env[key];
const envFromFiles = loadEnvFiles(envFiles(home, {
  ...(activeProfile ? { profile: activeProfile } : {}),
  cwd: process.cwd(),
  ...(process.env.AMY_PROJECT_ENV ? { project: process.env.AMY_PROJECT_ENV } : {}),
}));

/** Read only the names carried by our parent, never the values. */
function carriedEnvKeys(value: string | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function falsifier(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
}

function childEnvironment(profile: string): Record<string, string> {
  const base = { ...process.env };
  if (!falsifier("drop_update_env_provenance")) {
    for (const key of envFromFiles) delete base[key];
  }
  const env = environmentFor(home, profile, { base });
  const fromFiles = Object.keys(env).filter((key) => base[key] === undefined);
  return Object.fromEntries(Object.entries({ ...env, AMY_ENV_FROM_FILES: JSON.stringify(fromFiles) }).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

/**
 * The profile this invocation was asked for, from the one word that chooses
 * it before the config has been read: a global `--workflow`, wherever it was
 * typed, in either spelling commander accepts.
 */
function requestedProfile(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index]!;
    if (word === "--workflow") return argv[index + 1]?.trim();
    if (word.startsWith("--workflow=")) return word.slice("--workflow=".length).trim();
  }
  return undefined;
}

/**
 * Every load resolves the same way, or a workflow of your own exists only for
 * the command that mounts it.
 *
 * One resolver for every command, built once from the state directory: the
 * local workflow directory wins, the plugin root answers a package name, and
 * a spec that is already a file or URL passes through. A resolver passed at
 * one call site and not the others is what made `plugin list` report a
 * directory `amy workflow new` had just written as `FAIL`.
 */
function loadMountable(specs: readonly string[], profile: string): Promise<LoadResult> {
  return load(specs, pluginResolver(home, profile), paths(home).plugins);
}

/**
 * Assembles one profile with this process's runner, loader, log and host glue.
 *
 * A fork whose source moved is built first, and its copy in the profile's
 * root refreshed, so what mounts is what the fork says now; a fork that does
 * not build refuses the boot by name.
 */
async function assemble(profile: Profile, config: AmyConfig = configFor(profile)): Promise<Assembled> {
  const prepared = await prepareForks(runner, home, paths(home).plugins, profile.name, pluginList(config, profile));
  if (!prepared.ok) return prepared;
  return assembleLoaded(profile, config);
}

/**
 * What one profile reads: the machine's config with the profile's own over
 * it. Every profile-scoped command goes through this one function, so no
 * reader has to remember that a profile has a file.
 */
function configFor(profile: Profile | string): AmyConfig {
  return loadConfig(home, typeof profile === "string" ? profile : profile.name);
}

/** The plugin names one profile's own file carries a slice for. */
function ownSliceKeys(profile: string): string[] {
  if (!profile) return [];
  const plugins = profileSettings(home, profile)?.plugins;
  return typeof plugins === "object" && plugins !== null && !Array.isArray(plugins) ? Object.keys(plugins) : [];
}

/**
 * What each declared profile mounts, for the doctor's one cross-profile
 * question: a slice in the machine's block may belong to a sibling.
 *
 * A sibling whose own file does not read is reported on that file's own
 * check, and here answers with what the machine's file gives it: its plugin
 * list lives in the machine's `workflows:` table, so the plugin is still
 * mounted by that profile rather than by nothing. Answering "nothing" would
 * blame this profile for a file it does not own.
 */
function mountsOf(config: AmyConfig): Record<string, readonly string[]> {
  const mounts: Record<string, readonly string[]> = {};
  const machine = loadConfig(home);
  for (const profile of Object.values(profiles(config, home))) {
    try {
      mounts[profile.name] = pluginList(configFor(profile.name), profile);
    } catch {
      mounts[profile.name] = pluginList(machine, profile);
    }
  }
  return mounts;
}

/**
 * Whether any profile still mounts this package: the machine's list, or a
 * profile's own file that names it.
 *
 * A profile whose file does not read answers "still mounted": a package is
 * cheaper to leave installed than to remove while something might need it.
 */
function mountedAnywhere(spec: string): boolean {
  if (stillMounted(loadConfig(home), spec)) return true;
  try {
    return Object.values(configsOfProfiles(home)).some((config) => stillMounted(config, spec));
  } catch {
    return true;
  }
}

/** Mounts a profile for a read-only inspection without preparing edited forks. */
async function assembleForInspection(profile: Profile): Promise<Assembled> {
  return assembleLoaded(profile, configFor(profile), true);
}

function assembleLoaded(profile: Profile, config: AmyConfig, readOnly = false): Promise<Assembled> {
  return assembleProfile(home, config, profile, {
    runner,
    load: (specs) => loadMountable(specs, profile.name),
    log: (file) => new FileEventLog(file, undefined, build, !readOnly),
    host: [],
    readOnly,
  });
}

/** Runs this executable's update command and returns its exact exit status. */
function scheduledUpdate(): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [process.argv[1]!, "update"], {
      stdio: "inherit",
      env: { ...childEnvironment(activeProfile ?? ""), AMY_SCHEDULED_UPDATE: "1" },
    });
    child.once("error", (error) => {
      console.error(`could not start amy update: ${error.message}`);
      resolve(1);
    });
    child.once("exit", (code) => resolve(incompleteInstallation(home) !== undefined ? UPDATE_INCOMPLETE : code ?? UPDATE_RECOVERABLE));
  });
}

/** The updater, not the caller, consumes the shared request under its boundary. */
async function settlePendingDaemonUpdate(profile: Profile, command: string, config: AmyConfig): Promise<void> {
  if (incompleteInstallation(home) !== undefined) throw new Error("installation is incomplete; run amy update --repair");
  if (anotherProfileDaemonIsRunning(profile, config)) return;
  const legacy = Object.values(profiles(config, home)).some((pending) => hasDaemonUpdate(home, pending.name));
  if (!hasPendingUpdate(home) && !legacy) return;
  const code = await scheduledUpdate();
  if (code === UPDATE_INCOMPLETE || incompleteInstallation(home) !== undefined) {
    throw new Error("the installation is incomplete; run amy update --repair");
  }
  if (code !== 0 && code !== UPDATE_BUSY) {
    if (falsifier("hold_supervised_restart_on_clean_rollback")) markPendingUpdate(home);
    console.error(`scheduled update failed (exit ${code}); continuing ${command} on the working installation`);
  }
}

/** A profile may start while a sibling owns the shared package installation. */
function anotherProfileDaemonIsRunning(profile: Profile, config: AmyConfig): boolean {
  return Object.values(profiles(config, home)).some((candidate) => candidate.name !== profile.name && runningProfileDaemon(candidate));
}

/** Applies the persisted schedule around one foreground workflow invocation. */
async function aroundWorkflow(profile: Profile, work: () => Promise<void>): Promise<void> {
  const config = configFor(profile);
  const problems = configuredAutoUpdateProblems(config);
  if (problems.length > 0) throw new Error(problems.join("; "));
  await runWithAutoUpdate({ home, profile: profile.name, config, update: () => { markPendingUpdate(home); return scheduledUpdate(); }, work });
}

/**
 * Which workflow this invocation drives.
 *
 * A global option rather than a second executable, because everything a
 * profile needs is already in this one install. `mount()` still claims a
 * single workflow, so the profile is what chooses which.
 */
function selected(config: AmyConfig = loadConfig(home)): Profile {
  const resolution = resolveProfile(config, program.opts<{ workflow?: string }>().workflow, home);
  if (resolution.ok) return resolution.profile;

  throw new DeclaredFailure("amy.unresolved", resolution.problem);
}

/** A config transition must not hide the daemon its prior layout published. */
function runningProfileDaemon(profile: Profile): { file: string; record: NonNullable<ReturnType<typeof running>> } | undefined {
  for (const file of profileDaemonPids(home, profile)) {
    const record = runningForWorkflow(file, profile.name);
    if (record) return { file, record };
  }
  return undefined;
}

/** The legacy PID is shared, so it must never be overwritten by another profile. */
function runningSharedDaemon(): ReturnType<typeof running> {
  return running(paths(home).pid);
}

/** Assembles, or prints why it could not and stops. */
/**
 * Links the chosen harnesses' own skills into amy's root, as `harnessSkills`
 * says now, for this run or tick: the setting is acted on here and nowhere
 * else. The relay already refused, at the mount, a name no harness plugin
 * contributed. A link that cannot be made is said, and the run goes on: a
 * skill it leaves missing is refused where it is asked for.
 */
function linkForTheRun(config: AmyConfig, linkable: ReturnType<typeof linkableHarnesses>): void {
  try {
    for (const line of linkHarnessSkills(ownSkillRoot(home), path.join(home, "harness-skills.json"), harnessSkills(config), linkable)) {
      console.log(`harnessSkills: ${line}`);
    }
  } catch (error) {
    console.error(`harnessSkills: the harness skills could not be linked: ${(error as Error).message}`);
  }
}

async function engineOrExit(run = false): Promise<Engine> {
  const machine = loadConfig(home);
  const profile = selected(machine);
  // The schedule and the chat ceiling are the profile's to set as much as any
  // other setting, so the config that is checked and mounted is the layered one.
  const config = configFor(profile);
  const scheduleProblems = configuredAutoUpdateProblems(config);
  if (scheduleProblems.length > 0) {
    throw new DeclaredFailure(
      "amy.unresolved",
      ["amy could not start:", ...scheduleProblems.map((problem) => `  ${problem}`)].join("\n"),
    );
  }

  const outcome = await assemble(profile, config);
  if (outcome.ok) {
    if (run) linkForTheRun(config, linkableHarnesses(chatPartsOf(outcome.mounted)));
    return outcome.engine;
  }

  const lines = ["amy could not start:", ...outcome.problems.map((problem) => `  ${problem}`)];

  // Once, rather than beside every missing plugin: the list is the same one
  // each time, and what makes a typo visible is seeing the near miss next to
  // the name that was asked for.
  if (outcome.problems.some((problem) => problem.includes(NOT_INSTALLED))) {
    lines.push("", `Installed: ${installed()}`);
  }

  throw new DeclaredFailure("amy.unresolved", lines.join("\n"));
}

/** What this machine has, for a refusal to be answerable rather than final. */
function installed(): string {
  const found = installedPlugins(paths(home).plugins);
  return found.length > 0 ? found.join(", ") : "nothing that looks like a plugin";
}

const program = new Command();

program
  .name("amy")
  .description(
    "A state machine you leave running. Everything in it is a plugin, and the workflow is yours.",
  )
  .option("--workflow <name>", "which workflow to drive, by the name the config gives it")
  .version(describeBuild(stamp));

/**
 * The one way to set a machine up: `amy setup` is the walk. The `amy init`
 * that wrote a template and left the person to it is gone, alias included.
 */
const setTheMachineUp = async (
  plugin: string | undefined,
  options: { harness?: string; workflow?: string; channels?: string; settings?: Readonly<Record<string, Readonly<Record<string, unknown>>>> },
): Promise<void> => {
  const settings = options.settings ?? {};
  // `--workflow` is also the program's own option, and commander hands a
  // name both declare to the program: read there, the answer still reaches
  // the walk instead of leaving the workflow ask open.
  const workflow = options.workflow ?? program.opts<{ workflow?: string }>().workflow;
  process.exitCode = await runSetupWalk(
    home,
    {
      ...(plugin !== undefined ? { plugin: resolveSetupPlugin(plugin) } : {}),
      ...(options.harness !== undefined ? { harness: options.harness } : {}),
      ...(workflow !== undefined ? { workflow } : {}),
      ...(options.channels !== undefined
        ? { channels: options.channels.split(",").map((one) => one.trim()).filter(Boolean) }
        : {}),
      settings,
    },
    runner,
    hostSpeaker.out,
  );
};



/** The `.env` files this diagnosis read, by path: what the doctor names back. */
function envFileList(profile: string): string[] {
  return [...envFiles(home, {
    ...(profile ? { profile } : {}),
    cwd: process.cwd(),
    ...(process.env.AMY_PROJECT_ENV ? { project: process.env.AMY_PROJECT_ENV } : {}),
  })];
}

/**
 * The brief sections the selected workflow's phases declared, in walk order.
 *
 * The mounted workflow's own plugin is the one that knows them; a profile that
 * did not mount (a bare install) is asked nothing, and a mount that failed is
 * its own answer.
 */
function briefsFor(
  profile: Profile,
  problem: string | undefined,
  assembled: Awaited<ReturnType<typeof assemble>>,
  loaded: Awaited<ReturnType<typeof loadMountable>>,
): readonly PhaseBrief[] {
  if (problem) return [];
  const mounted = assembled.ok ? assembled.workflowPlugin : undefined;
  return briefsOf(mounted ?? ("bySpec" in loaded ? loaded.bySpec.get(profile.workflow) : undefined));
}

/** Waits until the daemon is gone, so an after update never sees a live loop. */
async function waitForDaemonExit(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (!processAlive(pid)) return;
    await sleep(50);
  }
  throw new Error(`daemon ${pid} did not exit after SIGTERM`);
}

/** Waits for a watched daemon to exit on its own or after a stop signal. */
async function waitUntilProcessExits(pid: number): Promise<void> {
  while (processAlive(pid)) await sleep(50);
}

/** Keeps an exited daemon's PID file intact when a scheduled update reaper owns it. */
function shouldPreserveDaemonPid(workflow: string): boolean {
  return hasPendingUpdate(home) || hasDaemonUpdate(home, workflow);
}

/** Finds a live daemon for a profile without touching PID files already preserved for a reaper. */
function liveProfileDaemon(profile: Profile, preserved: ReadonlySet<string>): { file: string; record: NonNullable<ReturnType<typeof running>> } | undefined {
  for (const file of profileDaemonPids(home, profile)) {
    if (preserved.has(file)) continue;
    const record = runningForWorkflow(file, profile.name);
    if (record) return { file, record };
  }
  return undefined;
}

function backgroundProfiles(config: AmyConfig): Profile[] {
  return falsifier("stop_only_default_workflow") ? [selected(config)] : Object.values(profiles(config, home));
}

async function stopBackgroundList(): Promise<string[]> {
  const config = loadConfig(home);
  const ended: string[] = [];
  const preserved = new Set<string>();
  for (const profile of backgroundProfiles(config)) {
    const live = liveProfileDaemon(profile, preserved);
    await unsupervise(profile);
    if (!live) continue;
    if (processAlive(live.record.pid)) process.kill(live.record.pid, "SIGTERM");
    await waitForDaemonExit(live.record.pid);
    if (shouldPreserveDaemonPid(live.record.workflow)) preserved.add(live.file);
    else clearDaemon(live.file);
    ended.push(`${live.record.workflow} (pid ${live.record.pid})`);
  }

  const sharedPidFile = paths(home).pid;
  const shared = preserved.has(sharedPidFile) ? undefined : runningSharedDaemon();
  if (shared) {
    process.kill(shared.pid, "SIGTERM");
    await waitForDaemonExit(shared.pid);
    if (!shouldPreserveDaemonPid(shared.workflow)) clearDaemon(sharedPidFile);
    ended.push(`the shared loop (pid ${shared.pid})`);
  }

  return ended;
}


/** Spawns a detached scheduled daemon loop and records its PID file. */
function spawnDetachedDaemon(profile: Profile, every: string): { pid: number | undefined; out: number } {
  const place = profilePaths(home, profile);
  fs.mkdirSync(path.dirname(place.pid), { recursive: true });
  const out = fs.openSync(path.join(path.dirname(place.pid), "daemon.log"), "a");
  const child = spawn(
    process.execPath,
    [process.argv[1]!, "--workflow", profile.name, "daemon", "--scheduled", "--every", every],
    { detached: true, stdio: ["ignore", out, out], env: childEnvironment(profile.name) },
  );
  child.unref();
  writeDaemon(place.pid, {
    pid: child.pid ?? 0,
    workflow: profile.name,
    startedAt: new Date().toISOString(),
  });
  return { pid: child.pid, out };
}

/** A detached loop leaves its after-update to a separate owner. */
function scheduleDetachedReaper(schedule: { due: boolean; timing: "before" | "after" }, profile: Profile, pid: number | undefined, out: number): void {
  if (!schedule.due || schedule.timing !== "after") return;
  markPendingUpdate(home);
  const reaper = spawn(
    process.execPath,
    [process.argv[1]!, "--workflow", profile.name, "after-daemon", String(pid), profile.name],
    { detached: true, stdio: ["ignore", out, out], env: childEnvironment(profile.name) },
  );
  reaper.unref();
}


program
  .command("after-daemon", { hidden: true })
  .description("Internal: update after a started daemon has exited")
  .argument("<pid>")
  .argument("<workflow>")
  .action(async (pidText: string, workflow: string) => {
    const pid = Number(pidText);
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`invalid daemon pid ${pidText}`);
    await waitUntilProcessExits(pid);
    const resolution = resolveProfile(loadConfig(home), workflow, home);
    if (!resolution.ok) return;
    if (!profileDaemonPids(home, resolution.profile).some((file) => claimExitedDaemon(file, pid))) return;
    await settlePendingDaemonUpdate(resolution.profile, "after-daemon", loadConfig(home));
  });

program
  .command("daemon", { hidden: true })
  .description("The loop itself, in the foreground. `amy start` runs this for you")
  .option("--every <seconds>", "how long to wait after finding nothing to do", "60")
  .option("--scheduled", "internal: the parent start command already scheduled this lifecycle")
  .option("--supervised", "internal: the machine's supervisor runs this loop and starts it again when it dies")
  .option("--log <file>", "internal: append the loop's output to this file")
  .action(async (options: { every: string; scheduled?: boolean; supervised?: boolean; log?: string }) => {
    if (options.log) appendOutputTo(options.log);
    const current = loadConfig(home);
    let profile = selected(current);
    const config = restartingConfig(profile) ?? configFor(profile);
    profile = selected(config);
    let exit: "restart" | "stop" | undefined;
    const drive = async () => {
      const idleMs = Math.max(1, Number(options.every)) * 1000;
      let stopping = false;

      for (const signal of ["SIGTERM", "SIGINT"] as const) {
        process.on(signal, () => {
          stopping = true;
          runner.killAll();
        });
      }

      // The chat does not depend on the workflow mounting (S29): a loop whose
      // mount fails still answers in the chat, says what failed, and takes
      // `/action`, so a broken config is fixed from the phone.
      const mounted = await mountForLoop(profile, config, options.supervised === true);
      if (!mounted) {
        // Nothing to drive and nobody to answer: as before, a refusal.
        process.exitCode = 1;
        return;
      }
      const { engine, mountProblem, parts } = mounted;
      // Every pass is a tick: the harness skills are linked as the config says
      // before the chat and the work read them, from whichever harnesses came
      // up, the chat's own when the workflow did not mount.
      const link = () => linkForTheRun(config, mounted.linkable);
      const reader = chatReader(profile, config, mounted, options.supervised === true, (how) => {
        exit = how;
        stopping = true;
      });
      const chat = async () => {
        if (!stopping) await reader();
      };

      console.log(`${new Date().toISOString()} loop up as pid ${process.pid}${engine ? `, looking every ${idleMs / 1000}s` : ""}${parts.conversation?.chat ? ", reading the chat" : ""}`);
      await sayRestarted(parts.conversation, profile, mountProblem);

      // A workflow that did not mount may not be there to digest at all.
      let mountedAt = engine ? sourceDigest(profile) : "";
      const brokenAt = brokenMountDigest(profile);
      // The cadence is this loop's own: it starts with the process, and a
      // restart looks at the world on its first pass again.
      const cadence = new DiscoveryCadence(config.discoverySkipLoops);
      await runLoop({
        idleMs,
        stopping: () => stopping,
        paused: () => stopSwitch.isRequested(),
        skipped: () => cadence.skipped(),
        turn: async () => {
          link();
          // The chat first, then the work: a message that arrives mid-turn
          // waits for the next one (S20).
          await chat();
          // An iteration with nothing mounted, or one the handbrake stopped,
          // did no work: it is not a pass and spends none of the cadence.
          if (stopping || !engine) {
            cadence.skipped();
            return { idle: true };
          }
          // Discovery on the cadence, because work appears in the world rather
          // than being handed over: a ticket moved into the working status
          // while nothing was due is exactly what this loop exists to notice.
          const looked = cadence.due();
          const pass = await onePass(engine, { discover: looked });
          cadence.took(pass.missed !== undefined);
          if (!falsifier("omit_daemon_missed_report")) reportMissed(pass, looked);
          const result = pass.moved as TickResult;
          report(result);
          // SF_FALSIFIER=skip_idle_wait_after_skipped_discovery: a pass that
          // skipped its look stops waiting when there was nothing to do.
          const waits = !falsifier("skip_idle_wait_after_skipped_discovery") || looked;
          return { idle: waits && (result.kind === "idle" || result.kind === "stopped") };
        },
        changed: () => engine === undefined
          ? options.supervised === true && brokenMountDigest(profile) !== brokenAt
          : sourceDigest(profile) !== mountedAt,
        remount: async () => {
          if (!engine) {
            exit = "restart";
            stopping = true;
            return;
          }
          mountedAt = sourceDigest(profile);
          if (await remountedElsewhere(profile, options)) {
            stopping = true;
            if (options.supervised) exit = "restart";
          }
        },
        // The chat is read while the loop waits too, so a person is answered
        // in seconds rather than when the next look is due.
        sleep: async (ms) => {
          const until = Date.now() + ms;
          while (!stopping && Date.now() < until) {
            await sleep(Math.min(CHAT_EVERY_MS, until - Date.now()));
            await chat();
          }
        },
      });

      console.log(`${new Date().toISOString()} loop down${exit === "restart" ? ", for its supervisor to start the new one" : ""}`);
    };
    if (options.scheduled) await drive();
    else await visibleForegroundDaemon(profile, drive);
    // A restart exits as a failure, which is what makes a supervisor start
    // it again; a stop asks amy stop to remove it from the supervisor, which
    // ends this process cleanly.
    if (exit === "restart") process.exitCode = RESTART_EXIT;
    if (exit === "stop") stopFromTheChat(profile);
  });

/**
 * What the loop runs on: the engine and the chat, or the chat alone when the
 * workflow does not mount (S29), which says what failed. Nothing when there
 * is neither and no supervisor would only start it again.
 */
async function mountForLoop(profile: Profile, config: AmyConfig, supervised: boolean): Promise<{ engine?: Engine; mounted?: Mounted; linkable: ReturnType<typeof linkableHarnesses>; mountProblem?: string; parts: ChatParts; spend?: ChatDesk["spend"] } | undefined> {
  const assembled = await assembleOrSay(profile, config);
  if (assembled.ok) {
    const parts = chatPartsOf(assembled.mounted);
    return { engine: assembled.engine, mounted: assembled.mounted, linkable: linkableHarnesses(parts), ...chargedTo(config, profile, parts) };
  }
  const parts = await assembleChat(home, config, profile, { runner, load: (specs) => loadMountable(specs, profile.name), log: (file) => new FileEventLog(file, undefined, build), host: [] });
  const chat = parts.conversation?.chat !== undefined;
  if (!chat && !supervised) return undefined;
  // Under a supervisor, exiting would only be started again, and again: the
  // loop waits instead, and a change to the config or the workflow is the
  // restart that mounts it.
  console.error(`${new Date().toISOString()} ${chat ? "only the chat runs" : "nothing runs"} until the workflow mounts${supervised ? "; a change to the config or the workflow restarts the loop" : ""}`);
  return { mountProblem: assembled.problems.join("; "), linkable: linkableHarnesses(parts), ...chargedTo(config, profile, parts) };
}

/**
 * Where the chat is charged, only when the person asked for it (chat.budget).
 * Asked for and with no budget mounted to hold it to, a turn is refused rather
 * than spent outside the ceiling the person meant it to count against.
 */
function chargedTo(config: AmyConfig, profile: Profile, parts: ChatParts): { parts: ChatParts; spend?: ChatDesk["spend"] } {
  const chatProblems = configuredChatProblems(config);
  // A degraded loop keeps its chat available to explain a broken workflow,
  // but malformed chat policy must not silently turn its budget ceiling off.
  // Treat it as a denied budget until the operator repairs the config.
  if (chatProblems.length > 0) {
    const reason = chatProblems.join("; ");
    return {
      parts,
      spend: {
        budget: { mayStart: () => ({ ok: false, window: "chat", measure: "costUsd", used: 0, limit: 0, stopAt: 0, retryAfterMs: 60_000, reason }) },
        log: new FileEventLog(profilePaths(home, profile).log, undefined, build),
      },
    };
  }
  if (!config.chat.budget) return { parts };
  const budget: Budget = parts.budget ?? {
    mayStart: () => ({ ok: false, window: "chat", measure: "costUsd", used: 0, limit: 0, stopAt: 0, retryAfterMs: 60_000, reason: "chat.budget is on and no agent budget is mounted to count this turn against" }),
  };
  // A dollar ceiling holds only harnesses whose turns arrive with a price. A
  // slice that will not resolve mounted no relay, so no budget lets a turn start.
  let setting: unknown;
  try {
    setting = configuredBudget(config, profile);
  } catch {
    setting = undefined;
  }
  const priced = pricedForTheCeiling(parts, setting, specTable(home));
  if (priced.unpriced.length > 0) {
    console.error(`${new Date().toISOString()} the chat does not offer ${priced.unpriced.join(", ")}: chat.budget charges a costUsd ceiling and nothing can price their turns`);
  }
  return { parts: priced.parts, spend: { budget, log: new FileEventLog(profilePaths(home, profile).log, undefined, build) } };
}

/** One pass over the chat, as this loop answers it; a failure to read it is said and waits for the next pass. */
function chatReader(profile: Profile, config: AmyConfig, mounted: { mounted?: Mounted; mountProblem?: string; parts: ChatParts; spend?: ChatDesk["spend"] }, supervised: boolean, exit: (how: "restart" | "stop") => void): () => Promise<void> {
  const conversation = mounted.parts.conversation;
  // Only a supervisor starts a loop with --supervised, so the flag is what
  // says the next loop will be started; a detached loop says why not.
  const unsupervised = supervised ? undefined : "this loop was started without one: amy start --detached, amy start on a machine with none, or amy daemon";
  const act = chatAct({
    runner,
    amy: [process.execPath, process.argv[1]!],
    workflow: profile.name,
    config: paths(home).config,
    restartMarker: restartMarkerOf(profile),
    blocks: path.join(home, "chat", "blocks"),
    ...(unsupervised ? { unsupervised } : {}),
    pid: process.pid,
    exit: async (how) => exit(how),
  });
  return async () => {
    if (!conversation?.chat) return;
    try {
      // Read afresh every pass: a skill installed, deleted or replaced on
      // disk is what the next message sees, without a restart.
      const table = chatSkillTable(config, home);
      const pass = await answerTheChat({
        conversation,
        harnesses: mounted.parts.harnesses,
        cwd: profile.project?.root ?? home,
        // Every action turn is one event, whether or not the chat is charged.
        log: new FileEventLog(profilePaths(home, profile).log, undefined, build),
        runner,
        directory: path.join(home, "chat"),
        commands: process.env.SF_FALSIFIER === "chat_reader_fixed_only" ? CHAT_COMMANDS : chatCommands(CHAT_COMMANDS, mounted.mounted),
        act,
        ...(table.size > 0 ? { skills: table } : {}),
        ...(mounted.mountProblem ? { mountProblem: mounted.mountProblem } : {}),
        ...(mounted.spend ? { spend: mounted.spend } : {}),
        about: `This amy drives the workflow \`${profile.name}\` (${profile.workflow}); its state is in ${home}.`,
      });
      for (const after of pass.after) await after();
    } catch (error) {
      console.error(`${new Date().toISOString()} the chat could not be read: ${(error as Error).message}`);
    }
  };
}

/**
 * The skills the chat may start with, by name, each where this machine holds
 * it: amy's own root first, then the roots the config names, then the
 * harness's own directory, the same order a step's skill is looked up in.
 *
 * A name the ladder holds with no directory is kept with none: the turn says
 * so, and names `amy skills` rather than answering without the method.
 */
function chatSkillTable(config: AmyConfig, home: string): ReadonlyMap<string, string | undefined> {
  const roots = skillRoots(home, configuredSkillRoots(config));
  return new Map(chatSkills(config).map((name) => [name, locateSkill(roots, name)]));
}

/** What a loop whose workflow did not mount waits to see change: the config, and the workflow's source. */
function brokenMountDigest(profile: Profile): string {
  let config: string;
  try {
    config = fs.readFileSync(paths(home).config, "utf-8");
  } catch {
    config = "";
  }
  let source: string;
  try {
    source = sourceDigest(profile);
  } catch {
    source = "";
  }
  return `${config}\0${source}`;
}

/** How often the chat is read while the loop waits. */
const CHAT_EVERY_MS = 5_000;

/** Assembles the loop's mount, saying why when it does not come up. */
async function assembleOrSay(profile: Profile, config: AmyConfig): Promise<Assembled> {
  const scheduleProblems = [...configuredAutoUpdateProblems(config), ...configuredChatProblems(config)];
  if (scheduleProblems.length > 0) {
    console.error("amy could not start:");
    for (const problem of scheduleProblems) console.error(`  ${problem}`);
    return { ok: false, problems: scheduleProblems };
  }
  const outcome = await assemble(profile, config);
  if (outcome.ok) return outcome;
  console.error("amy could not start:");
  for (const problem of outcome.problems) console.error(`  ${problem}`);
  if (outcome.problems.some((problem) => problem.includes(NOT_INSTALLED))) console.error(`\nInstalled: ${installed()}`);
  return outcome;
}

/** Where a restart asked from the chat leaves its promise to say the new pid. */
function restartMarkerOf(profile: Profile): string {
  // A profile may switch between a packaged workflow (whose daemon is at the
  // machine root) and a project workflow (whose daemon is under profiles/).
  // The handoff belongs to the profile, not either daemon layout.
  return path.join(home, "profiles", profile.name, "restart.json");
}

/** The config bytes a chat restart already proved mount, until that restart announces itself. */
function restartingConfig(profile: Profile): AmyConfig | undefined {
  try {
    const marker = JSON.parse(fs.readFileSync(restartMarkerOf(profile), "utf-8")) as { config?: unknown };
    // The bytes were proved for this profile and this loop boots from them,
    // so the profile's own file is laid over them as `loadConfig` does.
    return typeof marker.config === "string" ? loadConfigFrom(home, marker.config, profile.name) : undefined;
  } catch {
    return undefined;
  }
}

/** A loop a restart started says so where the restart was asked, with its new pid (S28). */
async function sayRestarted(conversation: ChatParts["conversation"], profile: Profile, mountProblem: string | undefined): Promise<void> {
  const marker = restartMarkerOf(profile);
  let asked: { place: string; source?: string; pid: number } | undefined;
  try {
    asked = JSON.parse(fs.readFileSync(marker, "utf-8")) as { place: string; source?: string; pid: number };
  } catch {
    return;
  }
  // Asked in a chat this loop no longer reads (a channel changed with the restart): there is nowhere to say it.
  if (!conversation?.say || asked.source !== conversation.source) {
    hostSpeaker.out(`${new Date().toISOString()} restarted as pid ${process.pid}, was ${asked.pid}; the chat it was asked in is not this one`);
    fs.rmSync(marker, { force: true });
    return;
  }
  const warning = mountProblem ? ` The workflow did not mount, so only the chat runs: ${mountProblem}` : "";
  try {
    await conversation.say(asked.place, `Restarted: pid ${process.pid}, was ${asked.pid}.${warning}`);
    fs.rmSync(marker, { force: true });
  } catch (error) {
    // Kept, so the next loop to come up says it: the restart was promised there.
    hostSpeaker.err(`${new Date().toISOString()} could not say the restart in the chat: ${(error as Error).message}`);
  }
}

/** `/action stop`: amy stop removes this loop from its supervisor and ends it, from another process. */
function stopFromTheChat(profile: Profile): void {
  const child = spawn(process.execPath, [process.argv[1]!, "--workflow", profile.name, "stop"], { detached: true, stdio: "ignore", env: process.env });
  child.unref();
}

/**
 * The process type a supervised start installs. macOS is the machine that
 * reads the block and launchd the only supervisor that does, so a detached
 * start and a machine with no supervisor at all ignore it — and the value is
 * refused here, before any launchctl runs.
 */
function supervisedProcessType(config: AmyConfig, detached: boolean): MacOSProcessType | undefined {
  if (detached || process.platform !== "darwin" || process.env.AMY_SUPERVISOR === "none") return undefined;
  return configuredMacOSProcessType(config);
}

/**
 * Starts a workflow's loop under the machine's supervisor, saying its pid;
 * answers false, having said why, when the machine has none.
 */
async function startedUnderSupervisor(profile: Profile, every: string, processType: MacOSProcessType | undefined): Promise<boolean> {
  const found = await findSupervisor(machine());
  if (!found.ok) {
    hostSpeaker.out(`no supervisor: ${found.why}. The loop runs detached, and nothing brings it back if it stops.`);
    return false;
  }
  if (found.refuse) hostSpeaker.err(`warning: ${found.refuse}`);
  const spec = loopSpecFor(profile, every);
  await found.supervisor.start(found.supervisor.name === "launchd" && processType !== undefined ? { ...spec, macOSProcessType: processType } : spec);
  const pid = await recordedPid(profile, 30_000);
  if (pid === undefined) {
    hostSpeaker.err(`${found.supervisor.name} took ${profile.name} but no loop said its pid; read ${spec.log}`);
    process.exitCode = 1;
  } else {
    hostSpeaker.out(`started ${profile.name} under ${found.supervisor.name}: pid ${pid}`);
    hostSpeaker.out(`Watch it: tail -f ${spec.log}`);
  }
  return true;
}

/** What finding a supervisor reads of this machine. */
function machine(): MachineFacts {
  let procVersion: string | undefined;
  try {
    procVersion = fs.readFileSync("/proc/version", "utf-8");
  } catch {
    procVersion = undefined;
  }
  return { platform: process.platform, runner, home: os.homedir(), user: os.userInfo().username, uid: process.getuid?.() ?? 0, env: process.env, ...(procVersion ? { procVersion } : {}) };
}

/** The loop as a supervisor runs it: this amy, its state directory, and the PATH its harnesses are found on. */
function loopSpecFor(profile: Profile, every: string): LoopSpec {
  const log = path.join(path.dirname(profilePaths(home, profile).pid), "daemon.log");
  return {
    label: labelFor(home, profile.name),
    description: `amy, driving ${profile.name}`,
    program: process.execPath,
    args: [process.argv[1]!, "--workflow", profile.name, "daemon", "--supervised", "--every", every, "--log", log],
    env: {
      AMY_HOME: home,
      HOME: os.homedir(),
      PATH: process.env.PATH ?? "",
      ...(process.env.LANG ? { LANG: process.env.LANG } : {}),
      ...(process.env.AMY_SUPERVISOR ? { AMY_SUPERVISOR: process.env.AMY_SUPERVISOR } : {}),
      ...(process.env.SF_FALSIFIER ? { SF_FALSIFIER: process.env.SF_FALSIFIER } : {}),
      AMY_PROJECT_ENV: process.cwd(),
    },
    workingDirectory: home,
    log,
    directory: path.join(home, "supervisor"),
  };
}

/** Removes a workflow's loop from the supervisor that runs it, naming that supervisor, or nothing when none does. */
async function unsupervise(profile: Profile): Promise<string | undefined> {
  const found = await findSupervisor(machine());
  if (!found.ok) return undefined;
  const label = labelFor(home, profile.name);
  if (!await found.supervisor.installed(label)) return undefined;
  await found.supervisor.stop(label);
  return found.supervisor.name;
}

/** The pid a workflow's loop wrote, once it has, within a wait. */
async function recordedPid(profile: Profile, waitMs: number): Promise<number | undefined> {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    const live = runningProfileDaemon(profile);
    if (live) return live.record.pid;
    await sleep(200);
  }
  return undefined;
}


/** Everything the loop prints goes to its log, which every supervisor then agrees on. */
function appendOutputTo(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const stream = fs.createWriteStream(file, { flags: "a" });
  const logged = new Console(stream, stream);
  console.log = logged.log.bind(logged);
  console.error = logged.error.bind(logged);
  console.warn = logged.warn.bind(logged);
}

/** One digest over what a profile mounts from source: its forks, and a workflow of your own. */
function sourceDigest(profile: Profile): string {
  const trees = [...profileForkDirectories(home, profile.name).values()];
  const own = localWorkflow(home, profile.workflow);
  if (own) trees.push(path.dirname(fileURLToPath(own)));
  else if (profile.project) trees.push(profile.project.root);
  else if (isFilesystemWorkflow(profile.workflow)) {
    const resolved = path.resolve(profile.workflow);
    trees.push(fs.statSync(resolved).isDirectory() ? resolved : path.dirname(resolved));
  }
  return trees.map((tree) => treeDigest(readTree(tree))).join(":");
}

/**
 * Remounts a running daemon (S17): a changed fork is built and its copy
 * refreshed, the new mount is assembled in a child first, and only a mount
 * that boots replaces this process, which ends its loop for it. Modules are
 * cached for the life of a process, so a new mount is a new process; a
 * failing build or mount leaves this one on the mount it had.
 */
async function remountedElsewhere(profile: Profile, options: { every: string; scheduled?: boolean; supervised?: boolean }): Promise<boolean> {
  const config = configFor(profile);
  const prepared = await prepareForks(runner, home, paths(home).plugins, profile.name, pluginList(config, profile));
  if (!prepared.ok) {
    console.error(`${new Date().toISOString()} the source changed and does not build; the loop keeps the mount it had:`);
    for (const problem of prepared.problems) console.error(`  ${problem}`);
    return false;
  }
  if (!options.scheduled && !options.supervised) {
    console.log(`${new Date().toISOString()} the source changed and is built; restart this loop to mount it`);
    return false;
  }
  const checked = await runner.run(process.execPath, [process.argv[1]!, "--workflow", profile.name, "mount-check"], { timeoutMs: 10 * 60 * 1000, env: childEnvironment(profile.name) });
  if (!checked.ok) {
    console.error(`${new Date().toISOString()} the source changed and does not mount; the loop keeps the mount it had:`);
    console.error(checked.stdout || checked.stderr);
    return false;
  }
  // A supervised loop exits for its supervisor to start the new mount; only a
  // detached one starts its own replacement.
  if (options.supervised) {
    console.log(`${new Date().toISOString()} the source changed and mounts: exiting for the supervisor to start it`);
    return true;
  }
  const { pid } = spawnDetachedDaemon(profile, options.every);
  console.log(`${new Date().toISOString()} the source changed: remounted as pid ${pid}`);
  return true;
}


/** Makes a directly invoked foreground daemon visible to concurrent update. */
async function visibleForegroundDaemon(profile: Profile, drive: () => Promise<void>): Promise<void> {
  const config = configFor(profile);
  const problems = configuredAutoUpdateProblems(config);
  if (problems.length > 0) throw new Error(problems.join("; "));
  await settlePendingDaemonUpdate(profile, "daemon", config);
  const schedule = beginAutoUpdateInvocation(home, profile.name, config);
  // A before update settles before this foreground process becomes the daemon;
  // an after update settles after its record is removed.
  await runDueBeforeDaemonUpdate(schedule, profile, config);
  const file = profilePaths(home, profile).pid;
  const release = claimDaemonBoundary(paths(home).pid);
  if (!release) throw new Error("the loop is starting or amy update is running; try again when it finishes");
  try {
    if (incompleteInstallation(home) !== undefined) throw new Error("installation is incomplete; run amy update --repair");
    const shared = runningSharedDaemon();
    if (shared) throw new Error(`already running: pid ${shared.pid}, driving ${shared.workflow}`);
    const live = runningProfileDaemon(profile);
    if (live) throw new Error(`already running: pid ${live.record.pid}, driving ${live.record.workflow}`);
    writeDaemon(file, { pid: process.pid, workflow: profile.name, startedAt: new Date().toISOString() });
  } finally {
    release();
  }
  try {
    await drive();
  } finally {
    if (schedule.due && schedule.timing === "after") markPendingUpdate(home);
    // Do not erase a record a later owner wrote after this process ended.
    if (readDaemon(file)?.pid === process.pid) clearDaemon(file);
  }
  if (schedule.due && schedule.timing === "after") await settlePendingDaemonUpdate(profile, "daemon", config);
}

/** Publish a due request before the owner attempts it. */
async function runDueBeforeDaemonUpdate(schedule: { due: boolean; timing: "before" | "after" }, profile: Profile, config: AmyConfig): Promise<void> {
  if (!schedule.due || schedule.timing !== "before") return;
  markPendingUpdate(home);
  await settlePendingDaemonUpdate(profile, "daemon", config);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));










/** The mounted brief port and what the selected workflow declares about briefs, or why there is neither. */
/** The workflow plugin a profile runs: the composed walk for a project, the configured workflow otherwise. */
async function workflowPluginOf(profile: Profile, assembled: Assembled): Promise<object | undefined> {
  if (assembled.ok && assembled.workflowPlugin) return assembled.workflowPlugin;
  const loaded = await loadMountable([profile.workflow], profile.name);
  return loaded.bySpec.get(profile.workflow);
}

/** Everything piped to the command, for an answer too long for one argument. */
async function readStandardInput(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf-8");
}

/** Readers run only for inspection; one unavailable subscription leaves the others visible. */
async function subscriptionUsage(assembled: Assembled): Promise<readonly SubscriptionUsage[]> {
  if (!assembled.ok) return [];
  const readers = [...(assembled.mounted.contributions.get(USAGE_COLLECTION)?.values() ?? [])] as UsageReader[];
  return await Promise.all(readers.map(async (reader) => ({
    subscription: reader.label,
    result: await readUsage(reader),
  })));
}

/** A reader's exception is a visible unavailable answer, never a failed status. */
async function readUsage(reader: UsageReader): Promise<UsageResult> {
  try {
    return await reader.read();
  } catch {
    return { unavailable: `${reader.label} usage is unavailable` };
  }
}

/** Where a record stands through the calls it is in, for a workflow that would mount. */
function standingThroughCalls(workflow: Workflow | undefined, record: WorkRecord): Pick<StatusRecord, "calls" | "attention" | "waitingInACall" | "lanes"> {
  const calls = callPath(record).slice(1).map((call) => ({ id: call.id, state: call.state, history: call.history }));
  const standing = workflow ? callStanding(workflow, record) : undefined;
  const lanes = workflow ? laneStanding(workflow, record).map((lane) => ({
    lane: lane.lane, id: lane.record.id, state: lane.record.state, ended: lane.ended, attention: lane.attention, history: lane.record.history,
  })) : [];
  const inCalls = calls.length > 0 || lanes.some((lane) => !lane.ended);
  return { calls, attention: standing?.attention ?? null, waitingInACall: standing ? inCalls && standing.waiting : null, ...(lanes.length > 0 ? { lanes } : {}) };
}

/** How many markdown files a directory holds, and none when there is none. */
function countIn(directory: string): number {
  if (!fs.existsSync(directory)) return 0;
  return fs.readdirSync(directory).filter((name) => name.endsWith(".md")).length;
}


/**
 * Where an added package lands in the config, from what mounting it said.
 *
 * A workflow becomes a profile — the name read out of the package name, the
 * way `amy workflow new` names one — and a plugin joins the machine-wide
 * list. One edit each, so the write is a read of what came back rather than
 * a decision made beside it.
 */
async function writeAddedEntry(
  home: string,
  config: AmyConfig,
  picked: Picked,
  workflow: boolean,
  schema: ConfigSchema | undefined,
): Promise<{ message: string; profile?: string }> {
  if (workflow) {
    const name = workflowProfileName(picked.imported);
    const conflict = workflowProfileConflict(config.workflows, picked.imported);
    if (conflict) throw new Error(conflict);
    // The schema is what the package says it needs asked of it: the required
    // settings it carries an example for are the ones the operator starts
    // with, written in its own words. The rest is the schema's defaults, at
    // the mount.
    writeWorkflowProfile(home, name, picked.imported, config, schema ? profileSettingsFrom(schema) : {});
    return { message: `added ${picked.imported} as the workflow \`${name}\``, profile: name };
  }

  writeExtraPlugins(home, [...config.extraPlugins, picked.imported]);
  return { message: `added ${picked.imported} to every profile` };
}

/**
 * One command for both kinds, because adding a workflow and adding a plugin
 * are the same act from the operator's side and only differ in what came
 * back. Which of the two it is, is asked of the machine — mounting the
 * package alone into a throwaway registry — rather than assumed from a name
 * convention or a manifest field.
 *
 * The order is the order of an undo: install, import, probe, write, boot. A
 * package that fails to mount is uninstalled again; a half-added workflow
 * that only shows up as a boot refusal three commands later is worse than a
 * command that failed.
 */
/**
 * The profile `add`'s probe resolves through: the one this machine boots, or
 * the one `add` is about to write on a machine that boots nothing yet.
 */
function profileForAdd(config: AmyConfig, picked: Picked): string {
  if (config.defaultWorkflow !== "") return config.defaultWorkflow;
  return Object.keys(config.workflows)[0] ?? workflowProfileName(picked.imported);
}

async function addCommand(home: string, spec: string): Promise<{ ok: boolean; added: boolean; spec: string; name?: string; message: string }> {
  const config = loadConfig(home);
  const place = paths(home);
  const runner = new NodeCommandRunner();

  // Before anything is run: a path that is not a package is refused here,
  // with its package.json named, rather than by npm's own refusal an
  // install later.
  const picked = whatPackageIs(spec, process.cwd(), place.plugins);

  // Already named is already mounted: a repeat of a name, a URL that
  // produced the same name, or a path the config already carries, is one
  // install and says so. Judged on the imported form, which is what the
  // config carries — the same package by two specs is still one. Judged
  // without a profile: `add` is what writes the first one, so a machine with
  // nothing configured is the machine this command is for.
  const declared = Object.values(config.workflows).map((entry) => entry.workflow);
  const importAlreadyNamed = [
    ...config.extraPlugins,
    ...declared,
  ].includes(picked.imported);

  if (importAlreadyNamed) {
    const message = `${picked.imported} is already mounted`;
    hostSpeaker.out(message);
    return { ok: true, added: false, spec, name: picked.imported, message };
  }

  const outcome = await addInstalled(runner, home, picked, declared, profileForAdd(config, picked));
  if (outcome instanceof AddRefused) {
    return { ok: false, added: false, spec, ...(picked.imported ? { name: picked.imported } : {}), message: outcome.why };
  }

  let added: { message: string; profile?: string };
  try {
    added = await writeAddedEntry(home, config, outcome.picked, outcome.workflow, outcome.schema);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    await rollback(runner, place.plugins, outcome.picked, outcome.before, why);
    return { ok: false, added: false, spec, ...(outcome.picked.imported ? { name: outcome.picked.imported } : {}), message: why };
  }
  hostSpeaker.out(added.message);

  // The rest of the machine. A workflow's recommended set is derived at
  // every read, so a bare machine now names plugins it has never seen —
  // installed here, by the same command. A plugin add installs nothing extra: it
  // joined a set that already boots.
  if (outcome.workflow) {
    const refused = await supplyWorkflowDependencies(home, place.plugins, runner, added.profile);
    if (refused !== undefined) {
      return { ok: false, added: false, spec, name: picked.imported, message: refused };
    }
  }

  // Confirm the resulting machine rather than assuming the config write did.
  const booted = await bootsAfterAdd(home, outcome.workflow, added.profile);
  if (!booted.ok) {
    const lines = [
      "amy does not boot with the entry written:",
      ...booted.problems.map((problem) => `  ${problem}`),
      `Fix the config, or run \`amy remove ${picked.imported}\`.`,
    ];
    return { ok: false, added: false, spec, name: picked.imported, message: lines.join("\n") };
  }

  await writeAddedFiles(home, picked.imported, added.profile);
  hostSpeaker.out("the machine boots: run `amy doctor`, then `amy tick`.");
  return { ok: true, added: true, spec, name: picked.imported, message: added.message };
}

/** Installs the packages the new profile's workflow recommends; answers a failure's words. */
async function supplyWorkflowDependencies(
  home: string,
  plugins: string,
  runner: NodeCommandRunner,
  profile: string | undefined,
): Promise<string | undefined> {
  const fresh = loadConfig(home);
  const resolution = resolveProfile(fresh, profile);
  if (!resolution.ok) throw new Error(resolution.problem);
  const wanted = pluginList(fresh, resolution.profile);
  const missing = wanted.filter((name) => !localWorkflow(home, name) && !pickedIsInstalled(plugins, name));
  if (missing.length === 0) return undefined;
  hostSpeaker.out(`\ninstalling what the workflow asks for: ${missing.join(", ")}`);
  const supplied = await installIntoPluginsRoot(runner, plugins, missing);
  if (supplied.ok) return undefined;
  return `${supplied.command} failed:\n${supplied.output || "it said nothing"}\nInstall them by hand, then run \`amy doctor\`.`;
}

/**
 * `amy add --fork`: the package's source becomes this profile's to edit, under
 * the package's own name (S11). The profile mounts the name if it did not
 * already, and the machine is booted with the fork in it before this says so.
 */
async function forkCommand(home: string, config: AmyConfig, spec: string, to: string | undefined): Promise<{ ok: boolean; added: boolean; spec: string; name?: string; message: string }> {
  const profile = selected(config);
  const specs = pluginList(config, profile);
  hostSpeaker.out(`forking ${spec} for the profile \`${profile.name}\`…`);
  const forked = await addFork({ runner, home, profile, specs, spec, cwd: process.cwd(), to, forks: config.forks || undefined });
  const message = `forked ${forked.name}@${forked.record.base.version} into ${forked.directory}`;
  hostSpeaker.out(message);
  if (!specs.includes(forked.name)) {
    const own = profile.plugins.length > 0 ? profile.plugins : specs.filter((name) => !config.extraPlugins.includes(name));
    writeProfilePlugins(home, profile.name, [...own, forked.name], config);
    hostSpeaker.out(`the profile \`${profile.name}\` mounts ${forked.name}`);
  }
  const assembled = await assemble(selected(loadConfig(home)));
  if (!assembled.ok) {
    const lines = [
      "amy does not boot with the fork in it:",
      ...assembled.problems.map((problem) => `  ${problem}`),
      `Fix the fork at ${forked.directory}, or run \`amy remove ${forked.name}\` to go back to the published package.`,
    ];
    return { ok: false, added: false, spec, name: forked.name, message: lines.join("\n") };
  }
  hostSpeaker.out("the machine boots with it: edit the fork, and the next boot builds it.");
  return { ok: true, added: true, spec, name: forked.name, message };
}

/** The files the package just added brings, for every profile that mounts it. */
async function writeAddedFiles(home: string, spec: string, profileName?: string): Promise<void> {
  const config = loadConfig(home);
  const known = Object.values(profiles(config, home));
  const mounting = known.filter((profile) =>
    profile.name === profileName || profile.workflow === spec || pluginList(config, profile).includes(spec),
  );
  const gathered = await gatherBuilt(config, mounting);
  for (const profile of mounting) {
    writeFiles(home, config, profile, gathered.contributions, commandOut);
    await runSetup(home, config, profile, gathered.contributions, commandOut, runner);
  }
}

/**
 * The contributions the update's own epilogue reads, taken after the update:
 * the register-time read ran against the file that may only now have moved,
 * and a config the update migrated refuses its old shape — the catch that
 * keeps `amy --help` alive on such a machine would otherwise leave the move
 * below with nothing to read.
 */
async function postUpdateContributions(): Promise<readonly Contribution[]> {
  return pluginContributions();
}

/**
 * The refusals `add` answers before it writes: already the workflow this
 * profile drives, unable to import, and unable to mount.
 *
 * A class rather than a union member: every refusal but the first uninstalls
 * what the install put down, and a caller that forgets that distinction is
 * the half-added package this command exists to prevent.
 */
class AddRefused {
  constructor(readonly why: string) {}
}

/**
 * Install, import and probe one package, undoing the install when any of the
 * three fails.
 *
 * The probe answers what the package is; a package already carried as a
 * profile's workflow is refused here rather than after the write, so a
 * refusal never leaves an entry behind to uninstall.
 */
interface Added {
  picked: Picked;
  workflow: boolean;
  /** Complete root snapshot, so a refusal never removes an older package. */
  before: readonly string[];
  /** What the package says it mounts with, for the settings it requires. */
  schema: ConfigSchema | undefined;
}

/** Boots the profile the write just created; a bare plugin was already probed alone. */
async function bootsAfterAdd(home: string, workflow: boolean, name?: string) {
  const config = loadConfig(home);
  if (Object.keys(config.workflows).length === 0) return { ok: true as const, problems: [] };
  return whatBoots(async () => {
    const profile = workflow ? resolveProfile(config, name, home) : { ok: true as const, profile: selected(config) };
    if (!profile.ok) return { ok: false, problems: [profile.problem] };
    const assembled = await assemble(profile.profile);
    return assembled.ok
      ? { ok: true as const, problems: [], mounted: assembled.mounted }
      : { ok: false as const, problems: assembled.problems };
  });
}

async function addInstalled(
  runner: NodeCommandRunner,
  home: string,
  picked: Picked,
  declared: readonly string[],
  profile: string,
): Promise<AddRefused | Added> {
  const place = paths(home);
  const before = installedPackageNames(place.plugins);

  hostSpeaker.out(`installing ${picked.install} into ${place.plugins}…`);
  const install = await installIntoPluginsRoot(runner, place.plugins, [picked.install]);
  if (!install.ok) {
    hostSpeaker.err(`${install.command} failed:`);
    hostSpeaker.err(install.output || "it said nothing");
    return new AddRefused("the install failed");
  }

  let completed: Picked;
  try {
    completed =
      picked.kind === "git" || picked.kind === "tarball"
        ? { ...picked, imported: nameInstalledPackage(place.plugins, before) }
        : picked;
  } catch (error) {
    return rollback(
      runner,
      place.plugins,
      picked,
      before,
      error instanceof Error ? error.message : String(error),
    );
  }

  // The probe resolves through the root, the way the next boot will. A path
  // is installed there as a copy under the name its manifest carries, so a
  // workflow importing the core it is declared with resolves it there, and
  // not beside the directory it was added from, where there is none.
  const loaded = await importPluginBySpec(completed.imported, pluginResolver(home, profile, place.plugins));
  if (!loaded.ok) return rollback(runner, place.plugins, completed, before, loaded.problem);

  const probe = await whatMountingSays(loaded.plugin, place.plugins);
  if (!probe.ok) {
    return rollback(
      runner,
      place.plugins,
      completed,
      before,
      `${completed.imported} does not mount:\n${probe.problems.map((problem) => `  ${problem}`).join("\n")}`,
    );
  }

  const alreadyDrives = declared.includes(completed.imported);
  if (alreadyDrives) {
    return rollback(
      runner,
      place.plugins,
      completed,
      before,
      `${completed.imported} is the workflow a profile already drives`,
    );
  }

  return { picked: completed, workflow: probe.workflow, before, schema: loaded.plugin.configSchema };
}

/**
 * The packages this add introduced, preserving packages the root already had.
 *
 * `npm install` is allowed to succeed when the named package was already in
 * the private root. A later failed probe must leave that package alone: this
 * command did not introduce it, even though it was not yet named in config.
 */
export function packagesIntroducedSince(before: readonly string[], after: readonly string[]): string[] {
  return after.filter((name) => !before.includes(name));
}

/** Uninstalls only what this add introduced, then returns one refusal. */
async function rollback(
  runner: NodeCommandRunner,
  root: string,
  picked: Picked,
  before: readonly string[],
  why: string,
): Promise<AddRefused> {
  const introduced = packagesIntroducedSince(before, installedPackageNames(root));
  if (introduced.length === 0) return new AddRefused(why);

  const outcome = await uninstallFromPluginsRoot(runner, root, introduced);
  if (outcome.ok) hostSpeaker.out(`uninstalled ${picked.install} again`);
  else {
    hostSpeaker.err(`${outcome.command} failed:`);
    hostSpeaker.err(outcome.output || "it said nothing");
    hostSpeaker.err("Remove it by hand, or leave it unmounted.");
  }
  return new AddRefused(why);
}

/**
 * The machine the config would become with one package dropped from it, as
 * the tick would mount it.
 *
 * Every place the config could carry the name is emptied for the trial — the
 * profile that declares it, the selected profile's own list, the machine-wide
 * list and the slice the mount would hand it — and the remaining machine is
 * mounted for real. A trial that refuses means the removal refuses, with the
 * mount's own problems carried back out.
 */
async function mountingWithout(
  home: string,
  config: AmyConfig,
  profile: Profile,
  spec: string,
  carrier: Carrier,
): Promise<BootCheck> {
  const trialConfig = configWithout(config, profile, spec, carrier, home);

  // Extras mount under every profile. The trial is therefore all remaining
  // profiles, not merely the one selected by this invocation.
  for (const trialProfile of Object.values(profiles(trialConfig, home))) {
    const trialSlices = { ...pluginSlices(trialConfig, trialProfile, home) };
    delete trialSlices[spec];
    const loaded = await loadMountable(pluginList(trialConfig, trialProfile), trialProfile.name);
    if (loaded.problems.length > 0) return { ok: false, problems: loaded.problems };

    const outcome = await mount(
      loaded.plugins,
      trialSlices,
      {
        runner,
        now: () => new Date(),
        log: new FileEventLog(profilePaths(home, trialProfile).log, undefined, build),
        paths: hostPaths(profilePaths(home, trialProfile).base, trialProfile),
      },
    );
    if (!outcome.ok) return { ok: false, problems: outcome.problems };
    if (!outcome.mounted.engine) {
      return { ok: false, problems: ["no plugin mounted an engine, so nothing can advance work"] };
    }
    if (!outcome.mounted.workflow) {
      return { ok: false, problems: ["no plugin mounted a workflow, so there is no order to follow"] };
    }
    const unmet = unmetNeeds(outcome.mounted, outcome.mounted.workflow);
    if (unmet.length > 0) return { ok: false, problems: unmet, mounted: outcome.mounted };
  }

  // Removing the sole workflow returns the machine to its bare, valid state.
  return { ok: true, problems: [] };
}

/**
 * `amy remove`, the same command in reverse: drop the entry, uninstall from
 * the root, and never touch records, queue or log.
 *
 * Refuses first, in the order the machine would hit the problems: a name the
 * config does not carry, a workflow that is running, and then the boot the
 * remaining machine would have to survive — with the action that would have
 * no port named, the refusal the mount writes, moved to the moment somebody
 * can still change their mind.
 */

/**
 * Refuses what would make the removal a bad idea, in the order a person
 * would want to hear them: a name the config never carried, and a workflow
 * that is running right now.
 */
function refuseRemoval(
  home: string,
  config: AmyConfig,
  profile: Profile,
  spec: string,
  carrier: Carrier,
): string | undefined {
  const carried =
    Object.values(config.workflows).some((entry) => entry.workflow === spec) ||
    Object.values(profiles(config, home)).some((candidate) =>
      candidate.workflow === spec || pluginList(config, candidate).includes(spec),
    );

  if (!carried) return `the config does not name ${spec}`;

  const live = carrier.place === "extras"
    ? Object.values(profiles(config, home)).map(runningProfileDaemon).find(Boolean)?.record
    : carrier.profile ? runningProfileDaemon(profiles(config, home)[carrier.profile] ?? profile)?.record : undefined;
  if (live) {
    return `${live.workflow} is running as pid ${live.pid}. Run \`amy stop\` first.`;
  }

  return pendingRemovalProblem(home, config, spec, carrier);
}

/** A removed profile must not leave its scheduled updater stranded. */
function pendingRemovalProblem(home: string, config: AmyConfig, spec: string, carrier: Carrier): string | undefined {
  const affected = carrier.profile ? profiles(config, home)[carrier.profile] : undefined;
  if (affected && hasDaemonUpdate(home, affected.name)) {
    return `${affected.name} has a scheduled daemon update. Let it settle before removing ${spec}.`;
  }
  return undefined;
}

/**
 * Drops the entry the config carried the spec in, and says which.
 *
 * The config first, so an uninstall that fails leaves the machine able to
 * boot into the old shape rather than unable to boot at all — a config that
 * names what is not installed is a boot refusal, and that refusal has to be
 * recoverable by editing the config.
 */
function removeFromConfig(
  home: string,
  config: AmyConfig,
  profile: Profile,
  spec: string,
  carrier: Carrier,
): void {
  if (carrier.place === "extras") {
    removeExtraPlugin(home, spec);
    console.log(`removed ${spec} from the machine-wide list`);
    return;
  }

  // A carried workflow takes its whole profile with it: the profile exists
  // to name it, and a profile pointing at an uninstalled workflow is a boot
  // refusal waiting three commands ahead.
  if (carrier.place === "workflow" && carrier.profile) {
    removeProfile(home, carrier.profile, config);
    console.log(`removed the \`${carrier.profile}\` profile for ${spec}`);
    return;
  }

  const name = carrier.profile ?? profile.name;
  const target = profiles(config, home)[name] ?? profile;
  const own = target.plugins.length > 0
    ? target.plugins
    : pluginList(config, target).filter((name) => !config.extraPlugins.includes(name));
  const clearsBriefStore =
    (spec === "@amykit/plugin-file-brief-store" && !target.briefStore) || target.briefStore === spec;
  writeProfilePlugins(home, name, withoutSpec(own, spec), config, clearsBriefStore ? "" : target.briefStore);
  console.log(`removed ${spec} from ${name}`);
}

/**
 * Uninstalls the package the config stopped naming.
 *
 * Records, queue and log are never touched here — that sentence is the
 * command's last word, and everything above it kept it.
 */
async function uninstallRemoved(
  runner: NodeCommandRunner,
  root: string,
  spec: string,
): Promise<void> {
  if (!pickedIsInstalled(root, spec)) return;

  const outcome = await uninstallFromPluginsRoot(runner, root, [spec]);
  if (!outcome.ok) {
    console.error(`${outcome.command} failed:`);
    console.error(outcome.output || "it said nothing");
    console.error("Uninstall it by hand; the config no longer names it.");
    process.exitCode = 1;
    return;
  }
  console.log(`uninstalled ${spec}`);
}

async function removeCommand(home: string, spec: string, options: { keepState?: boolean; yes?: boolean } = {}): Promise<void> {
  const config = loadConfig(home);
  const runner = new NodeCommandRunner();

  // A profile and the package it names are one thing to the operator: `amy
  // remove ticket-to-qa` is the reverse of the `amy add` that wrote the block,
  // and asking two commands to undo one is how state gets left behind.
  const named = profiles(config, home)[spec];
  if (named) {
    await forgetProfile(home, config, named, options, {
      running: (profile) => runningProfileDaemon(profile)?.record,
      pendingUpdate: (profile) => hasDaemonUpdate(home, profile.name),
      uninstall: (workflow) => uninstallRemoved(runner, paths(home).plugins, workflow),
      confirm: confirmDeletion,
      say: (line) => console.log(line),
    });
    return;
  }

  // Machine-wide plugins may exist before the first workflow. They were
  // probed alone at add time, and removal must not require a profile merely
  // to reverse that durable config entry.
  if (Object.keys(config.workflows).length === 0) {
    if (!config.extraPlugins.includes(spec)) {
      console.error(`the config does not name ${spec}`);
      process.exitCode = 1;
      return;
    }
    removeExtraPlugin(home, spec);
    await uninstallRemoved(runner, paths(home).plugins, spec);
    console.log(`removed ${spec} from the machine-wide list`);
    return;
  }
  const profile = selected(config);
  if (profileForkDirectories(home, profile.name).has(spec)) {
    const dropped = await dropFork(runner, home, profile.name, spec, pluginList(config, profile));
    if (!dropped.ok) {
      console.error(dropped.problem);
      process.exitCode = 1;
      return;
    }
    console.log(`the profile \`${profile.name}\` resolves the published ${spec} again; the fork at ${dropped.directory} is yours and stays`);
    if (!installedPlugins(paths(home).plugins).includes(spec)) {
      console.log(`${spec} is not installed on this machine: \`amy add ${spec} --package\` installs it, or \`amy remove ${spec}\` again drops it from the profile`);
    }
    return;
  }
  const carrier = carriedBy(config, profile, spec, home);

  const refusal = refuseRemoval(home, config, profile, spec, carrier);
  if (refusal) {
    console.error(refusal);
    process.exitCode = 1;
    return;
  }

  const booted = await whatBoots(() => mountingWithout(home, config, profile, spec, carrier));

  if (!booted.ok) {
    // The action first when the mount still holds the workflow: it is the
    // machine's own refusal about its remaining order, and the port it names
    // is the thing the removal would have left unmounted.
    const lead = booted.mounted ? unmetAction(booted.mounted, booted.problems) : booted.problems[0];
    console.error(`removing ${spec} would leave the machine unable to boot — ${lead}:`);
    for (const problem of booted.problems) console.error(`  ${problem}`);
    process.exitCode = 1;
    return;
  }

  removeFromConfig(home, config, profile, spec, carrier);
  if (!mountedAnywhere(spec)) await uninstallRemoved(runner, paths(home).plugins, spec);
  else console.log(`${spec} remains mounted by another profile`);

  console.log("records, queue and log are kept: nothing here touches them.");
}


/** Asks before deleting what somebody may still want, and answers no without a terminal. */
function confirmDeletion(directories: readonly string[]): boolean {
  if (!process.stdin.isTTY) {
    console.log("no terminal to ask on, so the state is kept; add --yes to delete it.");
    return false;
  }
  const answer = readAnswer(`Delete ${directories.length} director(ies) of state? [y/N] `).toLowerCase();
  return answer === "y" || answer === "yes";
}

/** Whether the package root holds this name, by its manifest. */
function pickedIsInstalled(root: string, name: string): boolean {
  const manifest = path.join(root, "node_modules", ...name.split("/"), "package.json");
  try {
    return JSON.parse(fs.readFileSync(manifest, "utf-8")) !== null;
  } catch {
    return false;
  }
}

/**
 * Every record the profile holds, in whatever shape its workflow gave them.
 *
 * The core's `WorkRecord` is all this reads, plus two fields a workflow may
 * or may not carry. That is the difference between a status command and a
 * status command per workflow.
 */
type AnyRecord = WorkRecord & { pullRequestNumber?: number; repo?: string };

/** The `budget` setting, from the plugin slice the relay is given. */
function configuredBudget(config: AmyConfig = configFor(selected()), profile: Profile = selected(config)): unknown {
  const slice = pluginSlices(config, profile)["@amykit/plugin-agent-relay"];
  return slice && typeof slice === "object" ? (slice as Record<string, unknown>).budget : undefined;
}



program
  .command("remove")
  .description("Remove a workflow profile or a plugin, refusing what the machine would not survive")
  .argument("<spec>", "the profile, or the package name the config carries")
  .option("--keep-state", "keep the profile's records and queue")
  .option("--yes", "delete the profile's state without asking")
  .action(async (spec: string, options: { keepState?: boolean; yes?: boolean }) => {
    try {
      await removeCommand(home, spec, options);
    } catch (error) {
      hostError(error);
    }
  });


/** The migration's own words, printed the way an update says anything. */
function migrationSays(home: string): void {
  const said = migrateSettingsFile(home);
  for (const line of said.said) hostSpeaker.out(line);
  if (said.movedTo !== undefined) hostSpeaker.out(`kept   ${said.movedTo}`);
}

/**
 * Takes the installation, or answers why this attempt may not run.
 *
 * Somebody else starting a loop or updating means this attempt moves
 * nothing, so it must not report an outcome over theirs. A machine that may
 * already have moved is not updated again either: the repair is what turns
 * unknown files into verified ones.
 */
function beginUpdate(home: string): { release: () => void } | number {
  const release = updateBoundary(home);
  if (release === undefined) {
    hostSpeaker.err("the loop is starting or amy update is already running; try again when it finishes");
    return UPDATE_BUSY;
  }
  const unfinished = incompleteInstallation(home);
  if (unfinished !== undefined) {
    if (falsifier("clear_incomplete_update_on_noop")) {
      clearIncompleteMutation(home);
      return { release };
    }
    release();
    hostSpeaker.err(`the installation may have moved at ${unfinished.at} and no verified state replaced the files:`);
    for (const one of unfinished.moved) hostSpeaker.err(`  ${one.name}@${one.have}  (${one.root})`);
    hostSpeaker.err("\nrepair it with `amy update --repair`, which tests the profiles and releases the machine only if they mount.");
    return UPDATE_INCOMPLETE;
  }
  if (falsifier("mark_unsafe_before_mutation")) markIncompleteMutation(home, []);
  return { release };
}

/** Claims package mutation before inspecting the daemon state. */
function updateBoundary(home: string): (() => void) | undefined {
  return claimDaemonBoundary(paths(home).pid) ?? undefined;
}

/** The update's command body, kept apart from its declaration so a test can drive it. */
export async function updateCommand(
  home: string,
  runner: CommandRunner,
  pkg: string | undefined,
  check: boolean,
  deps: {
    /** Whether every configured profile still boots, with the problems named. */
    mountProfiles: () => Promise<{ ok: true } | { ok: false; problems: string[] }>;
    /** Rewrites the skills into the harnesses they were written into before. */
    skillsInto: () => string[];
    /** Where the install root is; the running CLI's own answer by default. */
    installRoot?: string | Root;
    scheduled?: boolean;
  },
): Promise<number> {
    const begun = beginUpdate(home);
    if (typeof begun === "number") return begun;
    const release = begun.release;
    if (falsifier("release_update_lock_before_rollback")) release();
    try {
      return await executeUpdateUnderBoundary(home, runner, pkg, check, deps);
    } catch (error) {
      hostSpeaker.err(error instanceof Error ? error.message : String(error));
      return incompleteInstallation(home) === undefined ? UPDATE_RECOVERABLE : UPDATE_INCOMPLETE;
    } finally {
      release();
    }
}

async function executeUpdateUnderBoundary(
  home: string,
  runner: CommandRunner,
  pkg: string | undefined,
  check: boolean,
  deps: UpdateDeps & { installRoot?: string | Root; scheduled?: boolean },
): Promise<number> {
  // Migrate old settings only after the recorded daemon check.
  if (!check) {
    if (refuseRecordedDaemon(home) !== undefined) return UPDATE_BUSY;
    migrationSays(home);
  }
  if (refuseWhileRunning(home) !== undefined) return UPDATE_BUSY;
  if (!check && pkg === undefined && !takePendingUpdate(home) && deps.scheduled) return 0;
  return settleScheduledOutcome(home, deps.scheduled, await surveyAndUpdate(home, runner, pkg, check, deps));
}

function settleScheduledOutcome(home: string, scheduled: boolean | undefined, code: number): number {
  if (scheduled && code === UPDATE_RECOVERABLE && falsifier("retry_clean_rollback_forever")) markPendingUpdate(home);
  return code;
}

/** Surveys and executes an update while the caller holds the installation. */
async function surveyAndUpdate(home: string, runner: CommandRunner, pkg: string | undefined, check: boolean, deps: UpdateDeps & { installRoot?: string | Root }): Promise<number> {
    const where = await roots(home, runner);
    const installRoot = resolveUpdateInstallRoot(deps.installRoot, where.install);
    const { held: everything, release } = await survey(runner, home, installRoot);

    if (pkg !== undefined && !everything.some((held) => held.name === pkg)) {
      hostSpeaker.err(`no package named ${pkg} in either root`);
      return 1;
    }

    // A first-party name selects the release, not one package of it: the
    // group is released as one, and moving the CLI alone would leave its
    // plugins a version behind under a report that says they moved together.
    const selected = updateSelection(pkg, release);
    const moving = everything.filter((one) => selected(one) && one.want !== undefined && one.want !== one.have);

    reportWhatIsHeld(everything, installRoot);

    const unresolvedFailure = reportUnresolved(everything, selected);
    if (unresolvedFailure !== undefined) return unresolvedFailure;

    const pinned = reportRelease(everything, moving, release);
    const targets = forkTargets(home, Object.keys(profiles(loadConfig(home), home)), versionAfterUpdate(moving, everything, release?.version));
    if (check) return reportOnly(moving, pinned, targets);

    const group = updateReleaseGroup(everything, release);
    return await withForksMerged(home, runner, targets, moving, () => moving.length === 0 ? nothingMoved(deps, pinned) : moveEverything(home, runner, where.plugins, installRoot, moving, deps, group));
}

function resolveUpdateInstallRoot(requested: string | Root | undefined, discovered: Root | undefined): Root | undefined {
  return typeof requested === "string" ? localRoot(requested) : requested ?? discovered;
}

function updateSelection(pkg: string | undefined, release: Release | undefined): (one: Held) => boolean {
  return (one) => pkg === undefined || one.name === pkg || (release !== undefined && firstParty(pkg) && firstParty(one.name));
}

function updateReleaseGroup(everything: readonly Held[], release: Release | undefined): { version: string; heldPast: ReadonlySet<string> } | undefined {
  if (release === undefined) return undefined;
  return {
    version: release.version,
    heldPast: new Set(everything.filter((one) => firstParty(one.name) && compareVersions(one.have, release.version) > 0).map((one) => one.name)),
  };
}

/**
 * Moves every package and settles the machine the moves leave behind.
 *
 * The boot check runs after the moves: an update that leaves a config that
 * cannot boot has not worked, and everything that moved goes back. The
 * skills rewrite comes after the boot check for the same reason — a rollback
 * would otherwise leave skills describing a CLI the machine no longer runs,
 * the exact failure this plan exists to end. The rewrite is a postcondition
 * of a CLI move: a refusal fails the update and rolls the CLI move back.
 */
async function moveEverything(
    home: string,
    runner: CommandRunner,
    pluginsRoot: string,
    installRoot: Root | undefined,
    moving: readonly Held[],
    deps: MountProfiles & SkillsInto,
    release?: { version: string; heldPast: ReadonlySet<string> },
): Promise<number> {
    // The owner has already marked the installation incomplete, including
    // fork and skills changes. Only the enclosing attempt clears it.
    const movedList = await moveEach(runner, pluginsRoot, installRoot, moving);
    if (movedList.failed > 0) {
      // A refusal partway through the list leaves the earlier moves in
      // place: a machine of mixed versions is not the "versions that boot
      // are still in place" the message promises, so everything that moved
      // is put back before the command fails.
      const restored = await rollBackAll(runner, pluginsRoot, installRoot, movedList.moved);
      if (!restored) return UPDATE_INCOMPLETE;
      hostSpeaker.err(`\n${movedList.failed} package(s) refused to move; every move is rolled back.`);
      return 1;
    }

    // What the moves depend on resolved through carets, which can land past
    // the release inside its minor. A machine holding two versions of the
    // group is not on the release, whatever the installs said.
    if (release !== undefined && movedList.moved.some((one) => firstParty(one.name))) {
      const refused = await refuseStrays(runner, pluginsRoot, installRoot, movedList.moved, release);
      if (refused !== undefined) return refused;
    }

    // Every update writes the skills: the CLI moved or not, amy's own root
    // travels with it, so an install whose copy was deleted is repaired here
    // and a rewrite that cannot happen is the update's failure. They are
    // written before the boot check, since a config whose chat names a skill
    // only that root held boots only once it is back.
    //
    // Kept first, so a release that does not boot takes away what only it shipped.
    const putBack = keepSkills(home, (name) => harnesses().find((harness) => harness.name === name)?.skills);
    const rewrite = await rewriteSkillsOrRollBack(runner, pluginsRoot, installRoot, movedList.moved, deps);
    if (rewrite !== undefined) return rewrite;

    // Every configured profile mounts before the update is called done: an
    // update that leaves a config that cannot boot has not worked, and
    // finding that out at the next tick means finding it out from the daemon.
    const booted = await deps.mountProfiles();
    if (!booted.ok) return settleUnbootable(runner, pluginsRoot, installRoot, movedList.moved, deps, putBack, booted.problems);
    for (const line of rewriteSkillsSaid) hostSpeaker.out(line);

    if (release !== undefined) reportHeldBelow(belowRelease(copiesOnDisk(pluginsRoot, installRoot), release.version), release.version);
    // Every move is back or forward, the skills are the CLI's own, and every
    // profile mounts: the machine is in a state somebody verified.
    hostSpeaker.out(`\n${movedList.moved.length} package(s) moved; every configured profile mounts. Run \`amy doctor\`, then \`amy start\`.`);
    return 0;
}

/**
 * Runs the skills rewrite after a CLI move, or rolls the whole move back.
 *
 * The CLI itself moved, so the skills travel with it, into every harness
 * they were written into before — the record under ~/.amy, not a guess from
 * what is installed now. The rewrite is a postcondition of the move, not
 * decoration: a new CLI that cannot write its own skills leaves a machine
 * whose skills lie about what is installed, so a refusal rolls the CLI move
 * back and returns the update's exit status; success returns nothing, with
 * the rewrite's lines in `rewriteSkillsSaid` for the caller to print.
 */
let rewriteSkillsSaid: string[] = [];

async function rewriteSkillsOrRollBack(
    runner: CommandRunner,
    pluginsRoot: string,
    installRoot: Root | undefined,
    moved: readonly Held[],
    deps: SkillsInto,
): Promise<number | undefined> {
    const said = deps.skillsInto();
    rewriteSkillsSaid = said;
    if (said.length > 0) return undefined;
    hostSpeaker.err("\nthe updated CLI could not rewrite its skills; rolling the CLI move back.");
    if (!(await rollBackAll(runner, pluginsRoot, installRoot, moved))) return UPDATE_INCOMPLETE;
    return 1;
}

/**
 * The refusal that comes before anything is read, or nothing when it may run.
 *
 * Swapping a package under a running loop is the one thing that turns a
 * deterministic machine into a flaky one, so it is the first question and
 * it names the pid it is refusing to interrupt.
 */
function refuseWhileRunning(home: string): number | undefined {
    const recorded = refuseRecordedDaemon(home);
    if (recorded !== undefined) return recorded;
    const live = Object.values(profiles(loadConfig(home), home)).map(runningProfileDaemon).map((daemon) => daemon?.record)
      .find((record) => record !== undefined);
    if (!live) return undefined;
    hostSpeaker.err(`the loop is running as pid ${live.pid}, driving ${live.workflow}. Run \`amy stop\` first.`);
    return 1;
}

/** Refuses a machine-level or legacy-profile daemon without parsing its config. */
function refuseRecordedDaemon(home: string): number | undefined {
    const live = running(paths(home).pid) ?? orphanedProfileDaemons(home)[0];
    if (!live) return undefined;
    hostSpeaker.err(`the loop is running as pid ${live.pid}, driving ${live.workflow}. Run \`amy stop\` first.`);
    return 1;
}

/** Daemons outlive a manual profile rename, so update discovers their PID files instead of trusting config. */
function orphanedProfileDaemons(home: string): Array<NonNullable<ReturnType<typeof running>>> {
  const profilesDirectory = path.join(home, "profiles");
  try {
    return fs.readdirSync(profilesDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => running(path.join(profilesDirectory, entry.name, "daemon.pid")))
      .filter((record): record is NonNullable<ReturnType<typeof running>> => record !== undefined);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** The one-line report of everything the two roots hold. */
function reportWhatIsHeld(everything: readonly Held[], installRoot: Root | undefined): void {
    const where = installRoot === undefined
      ? "the plugins root (running from a checkout, so no CLI half to move)"
      : installRoot.kind === "global"
        ? `both roots (the CLI's is npm's global prefix, ${installRoot.dir})`
        : "both roots";
    hostSpeaker.out(`${everything.length} package(s) in ${where}`);
    for (const one of everything) hostSpeaker.out(`  ${line(one)}`);
}

/**
 * Names the release the first-party packages move to, and an operator's
 * intent that holds the CLI below a newer one. Says whether it named a
 * pin, so the caller does not then report `nothing to move` over it.
 */
function reportRelease(everything: readonly Held[], moving: readonly Held[], release: Release | undefined): boolean {
    if (release === undefined) return false;
    const first = moving.filter((one) => firstParty(one.name));
    if (first.length > 0) {
      const from = (everything.find((one) => one.name === "@amykit/cli") ?? first[0]!).have;
      hostSpeaker.out(`\nrelease ${from} -> ${release.version}  (every @amykit/* package, @amykit/cli ${release.intent})`);
    }
    if (release.newest === undefined) return false;
    hostSpeaker.out(
      `\n@amykit/cli is held below the release by its registry intent ${release.intent}: ` +
        `${release.newest} is published, and ${release.intent} allows ${release.version}.`,
    );
    return true;
}

/** Names the first-party copies a third-party package's own range holds below the release. */
function reportHeldBelow(below: readonly Copy[], release: string): void {
    if (below.length === 0) return;
    hostSpeaker.out(`\n${below.length} first-party copy(ies) stay below ${release}, held there by the range of the package that carries them:`);
    for (const copy of below) hostSpeaker.out(`  ${copy.name}@${copy.version}  inside ${copy.within}`);
    hostSpeaker.out("They move when that package publishes a version for this release, or when it is removed.");
}

/** Every first-party copy the two roots hold; of a global prefix, only the CLI's own tree. */
function copiesOnDisk(pluginsRoot: string, installRoot: Root | undefined) {
    const install = installRoot === undefined
      ? []
      : installRoot.kind === "global"
        ? firstPartyCopies(installRoot.modules, "@amykit/cli")
        : firstPartyCopies(installRoot.modules);
    return [...firstPartyCopies(localRoot(pluginsRoot).modules), ...install];
}

/** Refuses an update whose registry target could not be resolved. */
function reportUnresolved(everything: readonly Held[], selected: (one: Held) => boolean): number | undefined {
    const unresolved = everything.filter(
      (one) => selected(one) && isRange(one.range) && one.want === undefined,
    );
    if (unresolved.length === 0) return undefined;
    hostSpeaker.err(`\ncould not resolve ${unresolved.length} package(s) from the registry; nothing moved:`);
    for (const one of unresolved) hostSpeaker.err(`  ${one.name} (${one.range})`);
    return 1;
}

/** `--check`'s whole answer: what would move, and nothing does. */
/** The version a package is at once this update lands: where it moves, where it stays, or the release. */
function versionAfterUpdate(moving: readonly Held[], everything: readonly Held[], release: string | undefined): (name: string) => string | undefined {
  return (name) => moving.find((one) => one.name === name)?.want
    ?? everything.find((one) => one.name === name)?.have
    ?? (release !== undefined && firstParty(name) ? release : undefined);
}

/**
 * Merges every fork before anything moves (S15). One conflict stops the whole
 * install, with each fork untouched and its marked merge beside it; otherwise
 * the merges are applied, and an update that then does not land puts every
 * fork back, so a fork is never half a version ahead of what is installed.
 */
async function withForksMerged(home: string, runner: CommandRunner, targets: readonly ForkTarget[], moving: readonly Held[], move: () => Promise<number>): Promise<number> {
  const merges = await mergeForks(runner, targets);
  const stopped = writeMarkedMerges(merges);
  if (stopped.length > 0) {
    hostSpeaker.err("amy update stopped, and nothing moved:");
    for (const line of stopped) hostSpeaker.err(`  ${line}`);
    hostSpeaker.err("Resolve the marked merge into the fork, or keep the fork as it is, then run `amy update` again.");
    return 1;
  }
  const held = merges.map((merge) => ({ fork: merge.fork, tree: readTree(merge.fork), record: readRecord(merge.fork) }));
  const putBack = keepSkills(home, (name) => harnesses().find((harness) => harness.name === name)?.skills);
  markIncompleteMutation(home, moving);
  applyForkUpdates(merges);
  for (const merge of merges) hostSpeaker.out(`fork   ${merge.name} ${merge.from} → ${merge.to}, merged into ${merge.fork}`);
  const moved = await move();
  if (moved !== 0) {
    for (const one of held) {
      writeTree(one.fork, one.tree);
      if (one.record) writeRecord(one.fork, one.record);
    }
    putBack();
  }
  if (moved !== UPDATE_INCOMPLETE) clearIncompleteMutation(home);
  return moved;
}

function reportOnly(moving: readonly Held[], pinned: boolean, forks: readonly ForkTarget[] = []): number {
    for (const fork of forks) hostSpeaker.out(`fork   ${fork.name} at ${fork.fork} would merge ${fork.version}`);
    if (moving.length === 0) {
      if (!pinned) hostSpeaker.out("nothing to move");
      return 0;
    }
    hostSpeaker.out(`\n${moving.length} package(s) would move. Run \`amy update\` to move them.`);
    return 0;
}

/**
 * The zero-move case, which still has to answer for a machine that will not
 * boot, and still writes the skills every update promises.
 */
async function nothingMoved(deps: MountProfiles & SkillsInto, pinned: boolean): Promise<number> {
    // Nothing moved, but the skills still travel: a deleted own root is
    // repaired here, before the boot check that may need it, and a rewrite
    // that cannot happen fails the update. The CLI did not move, so what is
    // written is what was there.
    const said = deps.skillsInto();
    if (said.length === 0) {
      hostSpeaker.err("\namy could not rewrite its skills; an update writes them every time.");
      return 1;
    }
    // The boot check runs even when nothing moved: an update on a machine
    // whose config already does not boot must say so, not report success
    // over a config the next tick would refuse.
    const booted = await deps.mountProfiles();
    if (!booted.ok) {
      reportUnbootable(booted.problems);
      hostSpeaker.err("\nNothing moved; the config is what needs attention.");
      return 1;
    }
    for (const line of said) hostSpeaker.out(line);
    if (!pinned) hostSpeaker.out("nothing to move");
    return 0;
}

/** What the update depends on beyond the move itself, in one named shape. */
interface UpdateDeps {
    mountProfiles: () => Promise<{ ok: true } | { ok: false; problems: string[] }>;
    skillsInto: () => string[];
}

type MountProfiles = Pick<UpdateDeps, "mountProfiles">;
type SkillsInto = Pick<UpdateDeps, "skillsInto">;

/**
 * Moves every package, probing each copy npm wrote, and counts the refusals.
 *
 * One package at a time on purpose: a later package's move must not be
 * blocked by an earlier one's refusal, because the operator reads the whole
 * list once and decides once. The command body rolls every earlier move
 * back when the list ends with a refusal, so a refusal mid-list never
 * leaves a mixed-version machine behind.
 */
async function moveEach(
    runner: CommandRunner,
    pluginsRoot: string,
    installRoot: Root | undefined,
    moving: readonly Held[],
): Promise<{ moved: Held[]; failed: number }> {
    const moved: Held[] = [];
    let failed = 0;

    for (const one of moving) {
      hostSpeaker.out(`\nupdating ${one.name}: ${one.have} -> ${one.want}`);
      const root = one.root === "plugins" ? localRoot(pluginsRoot) : installRoot!;
      // A first-party entry names the release it moved to; a third-party
      // one keeps the range the operator wrote.
      const keep = firstParty(one.name) ? `^${one.want!}` : one.spec;
      const installed = await move(runner, root, one.name, keep, one.want!);
      if (!installed.ok) {
        hostSpeaker.err(`${installed.command} failed:`);
        hostSpeaker.err(installed.output || "it said nothing");
        if (installed.installed) {
          // npm replaced the copy even though the outcome failed — a
          // manifest range that could not be put back is the shape this
          // takes — so the machine is already changed past its manifest
          // and the caller's rollback has to count this move.
          moved.push(one);
        }
        failed += 1;
        continue;
      }

      // The import probe: the copy npm just wrote has to load. The probe
      // imports through a counter query, so it reads the new files even
      // when an earlier move in this update put that URL in the ESM cache.
      //
      // A moved CLI cannot be probed by import — mounting its module here
      // would re-run this very program — so the NEW CLI answers for itself
      // as its own process, the same way the boot check's mounts answer
      // for the plugins: a CLI that will not run is a bad version, and the
      // move is rolled back.
      const probe = await probeMovedPackage(root, one);
      if (!probe.ok) {
        hostSpeaker.err(`${one.name} ${one.want} does not import:`);
        for (const problem of probe.problems) hostSpeaker.err(`  ${problem}`);
        const rolledBack = await restore(runner, root, one.name, one.have, one.spec);
        hostSpeaker.out(rolledBack.ok ? `rolled back to ${one.have}` : `rollback failed — restore by hand with ${rolledBack.command}`);
        if (!rolledBack.ok) moved.push(one);
        failed += 1;
        continue;
      }
      hostSpeaker.out(`updated ${one.name}`);
      moved.push(one);
    }

    return { moved, failed };
}

/** A moved CLI runs in a new process; only plugins need a plugin export. */
function probeMovedPackage(root: Root, one: Held): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  if (one.root === "plugins") return moduleProbeAt(root.modules, one.name, true);
  return one.name === "@amykit/cli" ? cliProbe(root.modules, one.name) : moduleProbeAt(root.modules, one.name, false);
}

/** Runs a package import out of process, so a hung top-level await can be killed. */
export async function moduleProbe(
  root: string,
  name: string,
  needsPlugin: boolean,
  timeoutMs = 10_000,
): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  return moduleProbeAt(path.join(root, "node_modules"), name, needsPlugin, timeoutMs);
}

/** The same probe, for the copy under one `node_modules` — a global root's has no root above it. */
async function moduleProbeAt(
  modules: string,
  name: string,
  needsPlugin: boolean,
  timeoutMs = 10_000,
): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  let entry: string;
  try {
    entry = packageEntrySpecifier(path.join(modules, ...name.split("/")));
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ok: false, problems: [`${name}: could not resolve its entry — ${why}`] };
  }
  const source = needsPlugin
    ? `const m = await import(${JSON.stringify(entry)}); if (!m.plugin) process.exit(2);`
    : `await import(${JSON.stringify(entry)});`;
  return spawnedProbe(name, ["--input-type=module", "--eval", source], timeoutMs);
}

/** A bounded child probe: a package that never settles is a failed update. */
async function spawnedProbe(
  name: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(process.execPath, [...args], { stdio: "ignore" });
    const finish = (result: { ok: true } | { ok: false; problems: string[] }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, problems: [`${name}: probe timed out after ${timeoutMs}ms`] });
    }, timeoutMs);
    child.once("error", (error) => finish({ ok: false, problems: [`${name}: probe could not start — ${error.message}`] }));
    child.once("exit", (status) => finish(
      status === 0 ? { ok: true } : { ok: false, problems: [`${name}: probe exited with status ${status}`] },
    ));
  });
}

/**
 * Whether the CLI npm just wrote runs, asked of the new copy itself.
 *
 * The probe spawns the moved package's own bin with `--version`: the one
 * question whose answer proves the new CLI runs, from the files npm wrote.
 * The spawn is a child of this old process — the running module is never
 * re-imported, so there is nothing to un-cache — and its nonzero exit, its
 * error, or a bin whose manifest names nothing answer "the CLI is broken",
 * which rolls the move back like any other bad version.
 */
async function cliProbe(modules: string, name: string): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  const bin = binOf(modules, name);
  if (!bin) return { ok: false, problems: [`${name}: its manifest names no bin`] };
  return spawnedProbe(name, [bin, "--version"], 10_000);
}

/** The moved package's own bin file, by its manifest, or nothing. */
function binOf(modules: string, name: string): string | undefined {
  try {
    const directory = path.join(modules, ...name.split("/"));
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf-8")) as {
      bin?: Record<string, string> | string;
    };
    // npm links a string bin under the package's own short name — the scope
    // is stripped — so the key can be the full name, the short one, or, on
    // a package with a single bin, the only entry there is.
    const short = name.split("/").pop()!;
    const map = typeof manifest.bin === "string" ? { [short]: manifest.bin } : manifest.bin;
    if (!map) return undefined;
    const relative = map[name] ?? map[short] ?? (Object.keys(map).length === 1 ? map[Object.keys(map)[0]!] : undefined);
    if (typeof relative !== "string") return undefined;
    return path.join(directory, relative);
  } catch {
    return undefined;
  }
}

/** The boot refusal's own words, with the profile named on each line. */
function reportUnbootable(problems: readonly string[]): void {
    hostSpeaker.err("\nthe machine does not boot after the update:");
    for (const problem of problems) hostSpeaker.err(`  ${problem}`);
    hostSpeaker.err("\nRolling back every move to the versions that did boot.");
}

/** Rolls every moved package back to the version that was on disk. */
async function rollBackAll(
    runner: CommandRunner,
    pluginsRoot: string,
    installRoot: Root | undefined,
    moved: readonly Held[],
): Promise<boolean> {
    if (falsifier("skip_update_rollback")) return true;
    let every = true;
    for (const one of moved) {
      const root = one.root === "plugins" ? localRoot(pluginsRoot) : installRoot!;
      const rolledBack = await restore(runner, root, one.name, one.have, one.spec);
      if (!rolledBack.ok) every = false;
      hostSpeaker.out(rolledBack.ok ? `rolled back ${one.name} to ${one.have}` : `rollback failed for ${one.name} — restore by hand with ${rolledBack.command}`);
    }
    // A rollback that failed leaves the machine in a state nobody verified,
    // so the caller must not report the update as merely failed.
    if (!every) hostSpeaker.err("\nsome package(s) did not go back; the installation is not in a verified state.");
    return every;
}

/**
 * Assembles every configured profile, and reports the mount's own refusals.
 *
 * All of them, not only the selected one, because `update` changes the
 * packages under the whole machine: a profile the operator has not driven
 * this week is still one the next tick may pick, and finding it broken three
 * commands later is the failure this check exists to prevent.
 */
async function assembleProfiles(): Promise<{ ok: true } | { ok: false; problems: string[] }> {
  const config = loadConfig(home);
  const problems: string[] = [];
  for (const profile of Object.values(profiles(config, home))) {
    const result = spawnSync(process.execPath, [process.argv[1]!, "--workflow", profile.name, "mount-check"], {
      encoding: "utf-8",
      timeout: 10 * 60 * 1000,
      env: childEnvironment(profile.name),
    });
    if (result.status === 0 && !result.error) continue;
    const lines = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join("\n").trim();
    problems.push(...(lines || `mount-check exited ${result.status ?? result.signal ?? "unknown"}`).split("\n").map((line) => `${profile.name}: ${line}`));
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true };
}

/** Repair is an explicit check of restored package versions, then of every mount. */
async function verifyRepair(state: IncompleteInstallation): Promise<boolean> {
  if (refuseWhileRunning(home) !== undefined) return false;
  const where = await roots(home, runner);
  const restored = state.moved.every((one) => {
    const dir = one.root === "plugins" ? where.plugins : where.install && path.dirname(where.install.modules);
    return dir !== undefined && versionIn(dir, one.name) === one.have;
  });
  return restored && rewriteSkillsInto().length > 0;
}

/**
 * Rolls back moves that left first-party copies past the release they claim.
 *
 * The refusal is the point: a machine holding two versions of the group is
 * not on the release, whatever the installs said, so every move is undone
 * instead of reported as a partial success.
 */
async function refuseStrays(
    runner: CommandRunner,
    pluginsRoot: string,
    installRoot: Root | undefined,
    moved: readonly Held[],
    release: { version: string; heldPast: ReadonlySet<string> },
): Promise<number | undefined> {
    const strays = aboveRelease(copiesOnDisk(pluginsRoot, installRoot), release.version, release.heldPast);
    if (strays.length === 0) return undefined;
    hostSpeaker.err(`\nthe moves left first-party copies past the release ${release.version}:`);
    for (const stray of strays) hostSpeaker.err(`  ${stray.name}@${stray.version}  ${stray.at}`);
    if (!(await rollBackAll(runner, pluginsRoot, installRoot, moved))) return UPDATE_INCOMPLETE;
    hostSpeaker.err("every move is rolled back; publish the release's dependencies at one version, or set the intent to the newest.");
    return 1;
}

/**
 * Puts back a release that does not boot, and says what the machine is now.
 *
 * The skills written were the moved CLI's: they are put back as they were, a
 * skill only it shipped taken away, and the one installed again writes its
 * own over them, so none describe a CLI that did not stay.
 */
async function settleUnbootable(
    runner: CommandRunner,
    pluginsRoot: string,
    installRoot: Root | undefined,
    moved: readonly Held[],
    deps: MountProfiles & SkillsInto,
    putBack: () => void,
    problems: readonly string[],
): Promise<number> {
    reportUnbootable(problems);
    if (!(await rollBackAll(runner, pluginsRoot, installRoot, moved))) return UPDATE_INCOMPLETE;
    putBack();
    if (deps.skillsInto().length === 0) hostSpeaker.err("\nthe rolled-back CLI could not rewrite its skills; run `amy skills --recorded`.");
    return 1;
}

/** Rewrites the skills into the harnesses and directories the record names. */
function rewriteSkillsInto(): string[] {
  // The NEW CLI writes its own skills. The old process rewriting them would
  // write the old bodies into the harnesses — the exact failure this
  // command exists to end — so the new binary is spawned to do it, reading
  // the same machine record under ~/.amy and its own shipped skills.
  const result = spawnSync(process.execPath, [process.argv[1]!, "skills", "--recorded"], {
    encoding: "utf-8",
    env: process.env,
  });
  const lines = (result.stdout ?? "").split("\n").filter(Boolean);
  if (result.status !== 0) {
    const said = (result.stderr ?? "").split("\n").filter(Boolean);
    hostSpeaker.err("the updated CLI could not rewrite its skills:");
    for (const line of said.length > 0 ? said : ["it said nothing"]) hostSpeaker.err(`  ${line}`);
    return [];
  }
  return lines;
}





/**
 * Which harnesses to write to.
 *
 * There is deliberately no silent default when something can be asked: these
 * are amy's skills, and writing them into a harness somebody did not name is
 * a decision nobody made. With nothing to ask on — a script, CI, a pipe —
 * every harness found is the useful answer, and it says so.
 */
function ask(found: readonly HarnessTarget[]): HarnessTarget[] {
  if (!process.stdin.isTTY) {
    console.log("nothing to ask on, so: every harness found.");
    return [...found];
  }

  console.log("Which harnesses?\n");
  found.forEach((harness, index) => console.log(`  ${index + 1}  ${harness.name.padEnd(8)} ${harness.skills}`));
  console.log(`  a  all of them\n`);

  const answer = (readAnswer("[a] ") || "a").toLowerCase();
  if (answer === "a") return [...found];

  return answer
    .split(/[\s,]+/)
    .map((token) => found[Number(token) - 1])
    .filter((harness): harness is HarnessTarget => Boolean(harness));
}

/**
 * Every operation the profile this workflow runs in mounts: the workflow's own
 * plugin is not the only source, so a composition is read from the whole mount.
 * A profile that cannot be read leaves the workflow's own operations to speak.
 */
async function mountedOperations(config: AmyConfig, name: string): Promise<ReadonlyMap<string, Operation>> {
  const profile = profiles(config, home)[name];
  if (!profile) return new Map();
  const loaded = await loadMountable(pluginList(config, profile), profile.name);
  return new Map<string, Operation>(loaded.plugins.flatMap((plugin) => (plugin.operations ?? []).map((operation) => [operation.id, operation as Operation] as const)));
}

/** One document as a command prints it: two spaces, and a newline a shell is glad of. */
function printed(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** What `amy workflow export` prints when it is not the composition: the diagram, marked, or its shape as data. */
async function drawnText(name: string, options: { work?: string; expand?: boolean; yaml?: boolean }): Promise<string> {
  const config = loadConfig(home);
  const profile = profiles(config, home)[name];
  const record = options.work === undefined || !profile ? undefined : new FileStore<AnyRecord>(profilePaths(home, profile).records).load(options.work);
  if (options.work !== undefined && !record) throw new Error(`${name} keeps no record for ${options.work}`);
  return exportWorkflow(home, name, config, {
    ...(record ? { record: record as WorkRecord } : {}),
    ...(options.expand ? { expand: true } : {}),
    ...(options.yaml ? { yaml: true } : {}),
    resolve: pluginResolver(home, profiles(config, home)[name] ? name : selected(config).name),
  });
}

const workflowCommand = program
  .command("workflow")
  .description("What this install can drive, and what it keeps");




workflowCommand
  .command("export")
  .description("Print a workflow's shape, which renders wherever Mermaid does; the shape itself is edited in workflow.mmd")
  .argument("<name>", "the configured workflow to export")
  .option("--work <id>", "mark the state this piece of work is in")
  .option("--expand", "draw each call as the workflow it calls, for reading; with --work, mark the work at every depth")
  .option("--yaml", "print the shape as data, read-only, beside the ports its declaration needs")
  .option("--json", "print the composition a patch reads: the diagram, the managed bindings, the opaque states and the revision")
  .action(async (name: string, options: { work?: string; expand?: boolean; yaml?: boolean; json?: boolean }) => {
    try {
      const config = loadConfig(home);
      process.stdout.write(options.json
        ? printed(await compositionOf(home, name, config, { resolve: pluginResolver(home, name), mounted: () => mountedOperations(config, name) }))
        : await drawnText(name, options));
    } catch (error) {
      hostError(error);
    }
  });

/**
 * Says what a pass could not look at, when discovery ran out of time.
 *
 * The pass went on with the work it already held; saying so keeps a deadline
 * from becoming a loop that stopped without saying why. A pass that skipped
 * its look missed nothing, and is not reported as if it had.
 */
function reportMissed(pass: Pass<unknown>, looked: boolean): void {
  // SF_FALSIFIER=report_skipped_discovery_as_missed: a skipped look said to
  // have missed a host nobody asked.
  if (falsifier("report_skipped_discovery_as_missed") && !looked) {
    console.error("discovery ran out of time: skipped did not answer within 0 ms; the work already queued still moved");
    return;
  }
  if (pass.missed === undefined) return;
  console.error(`discovery ran out of time: ${pass.missed.host} did not answer within ${pass.missed.deadlineMs} ms; the work already queued still moved`);
}

function report(result: TickResult): void {
  switch (result.kind) {
    case "idle":
      console.log("nothing due");
      break;
    case "stopped":
      console.log(`stopped: ${result.reason}`);
      break;
    case "worked": {
      const move = result.from === result.to ? result.from : `${result.from} -> ${result.to}`;
      const held = result.retryAfterMs ? ` (looking again in ${result.retryAfterMs / 1000}s)` : "";
      console.log(`${result.workId}  ${move}  ${result.why}${held}`);
      break;
    }
    case "parked":
      console.log(
        `${result.workId}  ${result.state}  parked: ${result.reason} ` +
          `(looking again in ${Math.round(result.retryAfterMs / 1000)}s)`,
      );
      break;
    case "failed":
      console.error(`${result.workId}  ${result.state}  failed: ${result.error}`);
      process.exitCode = 1;
      break;
  }
}

/**
 * The command line the configured machine brings, read before anything is
 * mounted.
 *
 * Declared here rather than compiled in, because the command a machine has is
 * the command it mounted: `amy btw` belongs to the errand it captures, `amy
 * note` to the one that writes plans, and a machine driving neither has
 * neither. Read at startup so `amy --help` is the truth about
 * this install rather than a list of everything this repository publishes.
 */
/**
 * What the profiles contribute, read once their forks are built. A process
 * keeps every module it imports, so a fork read here before its edit is built
 * would be the fork every later mount in this process sees. A fork that does
 * not build is the mount's to refuse, by name.
 */
async function gatherBuilt(config: AmyConfig, known: readonly Profile[]): Promise<Awaited<ReturnType<typeof gather>>> {
  for (const profile of known) {
    if (profileForkDirectories(home, profile.name).size > 0) await prepareForks(runner, home, paths(home).plugins, profile.name, pluginList(config, profile));
  }
  return gather(config, known, loadMountable);
}

/**
 * The contributions that do not wait for a config: amy's own services, and
 * the workflow bundled with the command line. They answer on an install that
 * does not assemble, so `doctor`, `setup` and `amy --help` still work.
 */
function bundledContributions(): Contribution[] {
  const operations = [...services.operations.values()];
  const servicesPlugin = { name: "@amykit/services", operations, register: () => {} } as unknown as Contribution["plugin"];
  const setupOperations = [...(setupWorkflowPlugin.operations ?? [])];
  const setupPlugin = setupWorkflowPlugin as unknown as Contribution["plugin"];
  const dropPatch = falsifier("stale_skill_command_names");
  const ownedByServices = new Set(operations.map((operation) => operation.id));
  return [
    {
      owner: "@amykit/services",
      spec: "@amykit/services",
      plugin: servicesPlugin,
      profiles: [],
      operations: operations.filter((operation) => !(dropPatch && operation.cli?.words.join(" ") === "workflow patch")),
      checks: [],
      files: [],
      setup: [],
      host: (json) => cliServicesRuntime(json),
    },
    {
      owner: setupWorkflowPlugin.name,
      spec: setupWorkflowPlugin.name,
      plugin: setupPlugin,
      profiles: [],
      operations: setupOperations.filter((operation) => !ownedByServices.has((operation as { id?: string }).id ?? "")) as unknown as Contribution["operations"],
      checks: (setupWorkflowPlugin.checks ?? []) as unknown as Contribution["checks"],
      files: (setupWorkflowPlugin.files ?? []) as unknown as Contribution["files"],
      setup: (setupWorkflowPlugin.setup ?? []) as unknown as Contribution["setup"],
      host: (json) => {
        hostSpeaker.mute(json);
        return setupHost();
      },
    },
  ];
}

/** The plugin packages that ship beside the command, offered before any config is read (S37). */
const BUNDLED_PLUGINS = [
  "@amykit/workflow-ticket-to-qa",
  "@amykit/workflow-errand",
  "@amykit/plugin-file-worktree",
  "@amykit/plugin-agent-relay",
] as const;

/**
 * The commands of the bundled workflows and the plugins they lean on, so an
 * install with no config yet still answers `amy --help` with what it can add.
 */
async function bundledPluginContributions(): Promise<Contribution[]> {
  const found: Contribution[] = [];
  for (const name of BUNDLED_PLUGINS) {
    const loaded = (await import(name).catch(() => undefined)) as { plugin?: Contribution["plugin"] } | undefined;
    const plugin = loaded?.plugin;
    if (!plugin) continue;
    found.push({
      owner: plugin.name,
      spec: plugin.name,
      plugin,
      profiles: [],
      operations: (plugin.operations ?? []) as unknown as Contribution["operations"],
      checks: (plugin.checks ?? []) as unknown as Contribution["checks"],
      files: (plugin.files ?? []) as unknown as Contribution["files"],
      setup: (plugin.setup ?? []) as unknown as Contribution["setup"],
    });
  }
  return found;
}

async function pluginContributions(): Promise<readonly Contribution[]> {
  const own = bundledContributions();
  let gathered;
  let extra: Contribution[] = [];
  try {
    const config = loadConfig(home);
    const known = Object.values(profiles(config, home));
    gathered = await gatherBuilt(config, known);
    // The bundled workflows and their plugins answer on an install with no
    // profile yet; a configured machine gets its commands from what it mounts.
    if (known.length === 0) extra = await bundledPluginContributions();
  } catch {
    // A config this process cannot read is `doctor`'s to report, not a reason
    // `amy --help` stops working: the command line that would say what is
    // wrong has to come up on the machine that is wrong.
    return [...own, ...await bundledPluginContributions()];
  }

  if (gathered.problems.length > 0) {
    for (const problem of gathered.problems) console.error(problem);
    process.exit(1);
  }

  const owners = new Set(gathered.contributions.map((contribution) => contribution.owner));
  return [...own, ...extra.filter((contribution) => !owners.has(contribution.owner)), ...gathered.contributions];
}

/** A plugin command runs under one profile, or says which ones may run it. */
function profileForContribution(contribution: Contribution): { ok: true; profile: Profile } | { ok: false; problem: string } {
  const config = loadConfig(home);
  const asked = program.opts<{ workflow?: string }>().workflow;

  if (asked) {
    const resolution = resolveProfile(config, asked, home);
    if (!resolution.ok) return { ok: false, problem: resolution.problem };
    if (!contribution.profiles.some((profile) => profile.name === resolution.profile.name)) {
      return {
        ok: false,
        problem: `\`${contribution.owner}\` is not mounted by ${resolution.profile.name}; it runs on: ${contribution.profiles.map((profile) => profile.name).join(", ")}`,
      };
    }
    return { ok: true, profile: resolution.profile };
  }

  if (contribution.profiles.length === 1) return { ok: true, profile: contribution.profiles[0]! };

  return {
    ok: false,
    problem: `\`${contribution.owner}\` is mounted by ${contribution.profiles.map((profile) => profile.name).join(", ")}; name one with --workflow`,
  };
}

const commandOut = {
  line: (text = "") => console.log(text),
  error: (text: string) => console.error(text),
};

/**
 * Where the host's own helpers say what they did. `--json` owns stdout and
 * answers one document, so a command invoked that way mutes them rather than
 * letting a progress line corrupt what a reader parses.
 */
const hostSpeaker = {
  out: (line = ""): void => console.log(line),
  err: (line: string): void => console.error(line),
  mute(muted: boolean): void {
    hostSpeaker.out = muted ? () => {} : (line = "") => console.log(line);
    hostSpeaker.err = muted ? () => {} : (line) => console.error(line);
  },
};


// Host calls behind amy's own operations: each command's behaviour, kept where the host's modules are.
/** Report a host call's failure and let the command finish with a non-zero code. */
function hostError(error: unknown): void {
  hostSpeaker.err(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

/** Run a host call with the named input keys ahead of the whole input, and answer its lines. */
const host_setup_start = async (input: Record<string, unknown>): Promise<{ lines: string[] }> => {
  await setTheMachineUp(
    input["plugin"] as string | undefined,
    {
      ...(input["harness"] !== undefined ? { harness: String(input["harness"]) } : {}),
      ...(input["workflow"] !== undefined ? { workflow: String(input["workflow"]) } : {}),
      ...(input["channels"] !== undefined ? { channels: Array.isArray(input["channels"]) ? (input["channels"] as string[]).join(",") : String(input["channels"]) } : {}),
      ...(input["settings"] !== undefined ? { settings: input["settings"] as Record<string, Record<string, unknown>> } : {}),
    },
  );
  return { lines: [] };
};
async function readStatusSnapshot(all = false) {
  const profile = selected();
  const place = profilePaths(home, profile);
  const queue = new FileQueue(place.queue, "id", false);
  const assembled = await assembleForInspection(profile);
  const { usage, now } = await usageThenNow(() => subscriptionUsage(assembled));
  const workflow = assembled.ok ? assembled.mounted.workflow : undefined;
  const waiting = workflow?.waitingStates;
  const terminal = workflow?.terminalStates;
  const records = new FileStore<AnyRecord>(place.records, false)
    .all()
    .sort((a, b) => a.id.localeCompare(b.id));
  const live = runningProfileDaemon(profile)?.record;
  const held = stopSwitch.isRequested() ? stopSwitch.reason() : null;
  const notes = countIn(place.notes);
  const asked = countIn(place.needsInput);

  return {
    all,
    at: now.toISOString(),
    home,
    profile: profile.name,
    workflow: profile.workflow,
    mounted: assembled.ok,
    problems: assembled.ok ? [] : assembled.problems,
    states: workflow?.states ?? [],
    waitingStates: waiting ?? [],
    terminalStates: workflow?.terminalStates ?? [],
    records: records.map((record) => ({
      id: record.id,
      state: record.state,
      waiting: waiting ? waiting.includes(record.state) : null,
      finished: terminal ? terminal.includes(record.state) : null,
      repo: record.repo ?? null,
      pullRequest: record.pullRequestNumber ?? null,
      updatedAt: record.updatedAt,
      attempts: record.attempts,
      history: record.history,
      ...standingThroughCalls(workflow as Workflow | undefined, record),
    })),
    queue: {
      due: queue.ready(now).length,
      pending: queue.pending().length,
      running: queue.running().length,
      finished: queue.completed().length,
    },
    phases: phasesOf(profile.project, workflow) as unknown as Record<string, unknown>[],
    loop: live ?? null,
    pauseReason: held,
    notes,
    needsInput: asked,
    usage: usage as unknown as Record<string, unknown>[],
  };
}


/** The engine's own move, kept whole so the domain result carries every detail. */
function workMoveOf(result: TickResult): WorkMoveOutcome {
  switch (result.kind) {
    case "idle":
      return { kind: "idle" };
    case "stopped":
      return { kind: "stopped", reason: result.reason };
    case "worked":
      return {
        kind: "worked",
        workId: result.workId,
        from: result.from,
        to: result.to,
        plan: result.plan,
        why: result.why,
        ...(result.retryAfterMs === undefined ? {} : { retryAfterMs: result.retryAfterMs }),
      };
    case "failed":
      return { kind: "failed", workId: result.workId, state: result.state, error: result.error };
    case "parked":
      return {
        kind: "parked",
        workId: result.workId,
        state: result.state,
        reason: result.reason,
        retryAfterMs: result.retryAfterMs,
      };
  }
}

/**
 * The typed infrastructure capabilities this CLI hands `@amykit/services`
 * through `OperationContext.host`. No `HOST_BY_WORDS`, no generic `call(id)`,
 * no `spoke()` suppression, and no fabricated results.
 */
/** What the doctor's checks read: the config, the mount and every schema loaded. */
function doctorInspection(
  home: string,
  profile: Profile,
  config: AmyConfig,
  problem: string | undefined,
  assembled: Awaited<ReturnType<typeof assemble>> | { readonly ok: false; readonly problems: string[] },
  loaded: LoadResult,
) {
  const mounted = assembled.ok ? assembled.mounted : undefined;
  return {
    home,
    config,
    profile: profile.name,
    ownSettings: ownSliceKeys(profile.name),
    mounts: mountsOf(config),
    envFiles: envFileList(profile.name),
    runner,
    env: process.env,
    now: new Date(),
    cwd: process.cwd(),
    schemas: Object.fromEntries([
      ...loaded.plugins.flatMap((plugin) => (plugin.configSchema ? [[plugin.name, plugin.configSchema]] : [])),
      ...(assembled.ok && assembled.workflowPlugin?.configSchema
        ? [[assembled.workflowPlugin.name, assembled.workflowPlugin.configSchema]]
        : []),
    ]),
    workflow: mounted?.workflow,
    notifyPort: mounted?.ports.get("notify"),
    gatePort: mounted?.ports.get("gate"),
    workspacePort: mounted?.ports.get(WORKSPACE_PORT),
    environments: Object.fromEntries(
      loaded.plugins.flatMap((plugin) => (plugin.environment ? [[plugin.name, plugin.environment]] : [])),
    ),
    conversationPort: mounted?.ports.get("conversation"),
    briefs: briefsFor(profile, problem, assembled, loaded),
  };
}

/** The profile the doctor inspects: the chosen one, or an empty one when the config names none. */
function doctorProfile(
  home: string,
  machineConfig: AmyConfig,
): { profile: Profile; problem?: string; config: AmyConfig } {
  const resolution = resolveProfile(machineConfig, program.opts<{ workflow?: string }>().workflow, home);
  if (resolution.ok) return { profile: resolution.profile, config: configFor(resolution.profile) };
  return {
    profile: { name: "", workflow: "", plugins: [], takesNotes: false, takesTasks: false, settings: {} },
    problem: resolution.problem,
    config: machineConfig,
  };
}

/** What the doctor found: every check's line, how many failed and which supervisor it saw. */
async function doctorReport(home: string) {
  let machineConfig: AmyConfig;
  try {
    machineConfig = loadConfig(home);
  } catch (error) {
    return { ok: false, findings: [`FAIL ${error instanceof Error ? error.message : String(error)}`] };
  }
  const { profile, problem, config } = doctorProfile(home, machineConfig);
  const assembled = problem ? { ok: false as const, problems: [problem] } : await assemble(profile);
  const loaded = problem
    ? { plugins: [], problems: [], bySpec: new Map() }
    : await loadMountable(pluginList(config, profile), profile.name);
  const checks = await diagnose(doctorInspection(home, profile, config, problem, assembled, loaded));
  if (!problem) checks.push(...await pluginChecks(home, config, profile, contributions, commandOut));
  const found = await findSupervisor(machine());
  checks.push(supervisorCheck(found));
  const findings = [
    ...checks.map((c) => `${c.ok ? "ok  " : "FAIL"} ${c.label}${c.detail ? `  ${c.detail}` : ""}`),
    ...(problem ? [`FAIL ${problem}`] : []),
    ...(!assembled.ok ? assembled.problems.map((p) => `FAIL ${p}`) : [`ok   ${assembled.mounted.plugins.length} plugin(s) assembled`]),
  ];
  const broken = checks.filter((c) => !c.ok).length + (assembled.ok ? 0 : 1);
  return {
    ok: broken === 0,
    findings,
    problems: broken,
    supervisor: found.ok
      ? { kind: "supervisor", name: found.supervisor.name, ...(found.detail ? { detail: found.detail } : {}) }
      : { kind: "none", detail: found.why },
  };
      
}

/** Refuses a start whose last update left files no verified state replaced. */
function refuseIncompleteStart(home: string): void {
  const unfinished = incompleteInstallation(home);
  if (unfinished === undefined) return;
  throw new DeclaredFailure(
    "machine.start_refused",
    `an update may have moved the installation at ${unfinished.at} and no verified state replaced the files.\nRun \`amy update --repair\`: it tests every profile and releases the machine only if they mount.`,
  );
}

function cliServicesRuntime(json: boolean): ServicesRuntime {
  hostSpeaker.mute(json);
  return {
    brief: {
      mount: async () => {
        const profile = selected();
        const assembled = await assemble(profile);
        if (!assembled.ok) return { ok: false, why: `amy could not start: ${assembled.problems.join("; ")}` };
        const store = assembled.mounted.ports.get("brief") as BriefStore | undefined;
        if (!store) return { ok: false, why: "nothing mounted the `brief` port" };
        const briefs = briefsOf(await workflowPluginOf(profile, assembled));
        return {
          ok: true,
          profile: profile.name,
          briefs: briefs.map((one) => ({
            phase: one.phase,
            workflow: one.workflow,
            ...(one.declaration !== undefined ? { declaration: one.declaration } : {}),
          })),
          store,
          offered: operationsOffered(assembled.mounted),
        };
      },
      readFile: async (from) => {
        try {
          return { body: fs.readFileSync(path.resolve(from), "utf-8") };
        } catch (error) {
          return { refused: `could not read \`${from}\`: ${(error as Error).message}` };
        }
      },
      readStdin: () => readStandardInput(),
    },
    config: {
      explain: async (input) => {
        const profile = selected();
        const config = configFor(profile);
        const report = await explainReport(config, selected(config), input.key, pluginResolver(home, profile.name), paths(home).plugins);
        const problems = [
          ...(report.refused !== undefined ? [report.refused] : []),
          ...report.problems,
        ];
        return {
          path: paths(home).config,
          profiles: Object.keys(profiles(config, home)),
          entries: [...report.lines],
          lines: [...report.lines],
          problems,
          failed: problems.length > 0,
        };
      },
    },
    contract: {
      install: async () => {
        try {
          const config = loadConfig(home);
          const gathered = await gatherBuilt(config, Object.values(profiles(config, home)));
          const unread = [...gathered.problems, ...gathered.unloaded];
          if (unread.length > 0) throw new Error(unread.join("; "));
          const asked = program.opts<{ workflow?: string }>().workflow;
          return {
            contributions: gathered.contributions,
            ...(asked === undefined ? {} : { profile: asked }),
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new DeclaredFailure("contract.unbuildable", `the contract does not build: ${message}`, { cause: message });
        }
      },
    },
    discovery: {
      discover: async () => {
        const queued = await (await engineOrExit()).discover();
        return { discovered: queued.length, items: [...queued] };
      },
    },
    install: {
      doctor: async () => await doctorReport(home),
      update: async (input) => {
        if (input.repair === true) {
          const code = await repairIncompleteInstallation(home, { mountProfiles: assembleProfiles, verifyInstallation: verifyRepair });
          return { ok: code === 0, updated: code === 0, ...(input.package ? { package: input.package } : {}), message: code === 0 ? "repair complete" : `repair exited with ${code}`, code };
        }
        const code = await updateCommand(home, runner, input.package, input.check === true, {
          mountProfiles: assembleProfiles,
          skillsInto: rewriteSkillsInto,
          scheduled: process.env.AMY_SCHEDULED_UPDATE === "1",
        });
        if (code === 0 && input.check !== true) {
          const moved = await postUpdateContributions();
          migrateRootFiles(home, moved, commandOut);
          await refreshPricesWhenStale(moved, commandEnvironment());
        }
        return { ok: code === 0, updated: code === 0 && input.check !== true, ...(input.package ? { package: input.package } : {}), message: code === 0 ? "update complete" : `update exited with ${code}`, code };
      },
    },
    machine: {
      startDaemon: async (input) => {
        const config = configFor(selected());
        const profile = selected(config);
        const every = input.every ?? "60";
        const detached = input.detached ?? input.foreground === false;
        const processType = supervisedProcessType(config, detached);
        refuseIncompleteStart(home);
        const already = runningProfileDaemon(profile);
        if (already !== undefined) {
          return {
            started: true,
            pid: already.record.pid,
            profile: profile.name,
            message: `already running: pid ${already.record.pid}, driving ${already.record.workflow}`,
          };
        }
        const problems = configuredAutoUpdateProblems(config);
        if (problems.length > 0) throw new DeclaredFailure("machine.start_refused", problems.join("; "));
        if (!detached && await startedUnderSupervisor(profile, every, processType)) {
          return { started: true, profile: profile.name, message: `started ${profile.name} under supervisor` };
        }
        await settlePendingDaemonUpdate(profile, "start", config);
        const schedule = beginAutoUpdateInvocation(home, profile.name, config);
        await runDueBeforeDaemonUpdate(schedule, profile, config);
        migrateRootFiles(home, contributions, commandOut);
        await refreshPricesWhenStale(contributions, commandEnvironment());
        const release = claimDaemonBoundary(paths(home).pid);
        if (!release) {
          throw new DeclaredFailure("machine.start_refused", "the loop is starting or amy update is running; try again when it finishes");
        }
        try {
          if (incompleteInstallation(home) !== undefined) {
            throw new DeclaredFailure("machine.start_refused", "installation is incomplete; run amy update --repair");
          }
          const shared = runningSharedDaemon();
          if (shared) {
            return { started: true, pid: shared.pid, profile: shared.workflow, message: `already running: pid ${shared.pid}, driving ${shared.workflow}` };
          }
          const current = runningProfileDaemon(profile);
          if (current) {
            return { started: true, pid: current.record.pid, profile: current.record.workflow, message: `already running: pid ${current.record.pid}, driving ${current.record.workflow}` };
          }
          const { pid, out } = spawnDetachedDaemon(profile, every);
          scheduleDetachedReaper(schedule, profile, pid, out);
          return { started: true, ...(pid !== undefined ? { pid } : {}), profile: profile.name, message: `started ${profile.name}: pid ${pid}`, log: path.join(path.dirname(profilePaths(home, profile).pid), "daemon.log") };
        } finally {
          release();
        }
      },
      stopDaemon: async (input) => {
        if (input.all === true) {
          new FileEventLog(paths(home).log, undefined, build).append({
            at: new Date().toISOString(),
            kind: "stop.requested",
            detail: { reason: "amy stop --all" },
          });
          const ended = await stopBackgroundList();
          const base = ended.length > 0 ? `stopped ${ended.join(", ")}` : "nothing was running";
          return { stopped: true, message: `${base}. Nothing starts until \`amy start\`.` };
        }
        if (program.opts<{ workflow?: string }>().workflow === undefined) {
          const ended = await stopBackgroundList();
          return { stopped: true, message: ended.length > 0 ? `stopped ${ended.join(", ")}` : "nothing was running" };
        }
        const selectedProfile = selected();
        const live = runningProfileDaemon(selectedProfile);
        const supervised = await unsupervise(selectedProfile);
        if (!live) {
          return { stopped: true, profile: selectedProfile.name, message: supervised ? `stopped ${selectedProfile.name} under ${supervised}` : "nothing running" };
        }
        const { file, record } = live;
        if (processAlive(record.pid)) {
          process.kill(record.pid, "SIGTERM");
          await waitForDaemonExit(record.pid);
        }
        if (!shouldPreserveDaemonPid(record.workflow)) clearDaemon(file);
        return { stopped: true, pid: record.pid, profile: record.workflow, message: `stopped ${record.workflow}: pid ${record.pid}` };
      },
      checkMount: async (input) => {
        const text = input.profile ? fs.readFileSync(input.profile, "utf-8") : undefined;
        const declared = text === undefined ? loadConfig(home) : loadConfigFrom(home, text, selected().name);
        const configForCheck = (profile: Profile) => (text === undefined ? loadConfig(home, profile.name) : loadConfigFrom(home, text, profile.name));
        const selectedProfiles = input.all === true ? Object.values(profiles(declared, home)) : [selected(declared)];
        const problems: string[] = [];
        for (const profile of selectedProfiles) {
          let config: AmyConfig;
          try {
            config = configForCheck(profile);
          } catch (error) {
            problems.push(`${profile.name}: ${(error as Error).message}`);
            continue;
          }
          const schedule = [...configuredAutoUpdateProblems(config), ...configuredChatProblems(config)];
          if (schedule.length > 0) {
            for (const problem of schedule) problems.push(`${profile.name}: ${problem}`);
            continue;
          }
          const assembled = await assemble(profile, config);
          if (!assembled.ok) {
            for (const problem of assembled.problems) problems.push(`${profile.name}: ${problem}`);
          }
        }
        return { ok: problems.length === 0, profile: input.profile, problems };
      },
    },
    plugins: {
      add: async (input) => {
        const config = loadConfig(home);
        if (addModeFor(config, { fork: input.fork, package: input.package }) === "fork") {
          return await forkCommand(home, config, input.spec, input.to);
        }
        return await addCommand(home, input.spec);
      },
      list: async () => {
        const config = configFor(selected());
        const profile = selected(config);
        const specs = pluginList(config, profile);
        const source = profile.plugins.length > 0 ? ".amy/config.yaml" : "what this workflow needs";
        const loaded = await loadMountable(specs, profile.name);
        const present = installedPlugins(paths(home).plugins);
        const entries = specs.map((spec) => {
          const found = loaded.bySpec.get(spec);
          const version = found ? pluginVersion(home, paths(home).plugins, spec) : undefined;
          return {
            spec,
            loaded: found !== undefined,
            installed: present.includes(spec),
            ...(version !== undefined ? { version } : {}),
          };
        });
        const outcome = await assemble(profile);
        const assembled = outcome.ok
          ? {
              ports: outcome.mounted.ports.size,
              actions: outcome.mounted.actions.size,
              contributions: [...outcome.mounted.contributions.values()].reduce((n, c) => n + c.size, 0),
              ...(outcome.mounted.workflow?.name !== undefined ? { workflow: outcome.mounted.workflow.name } : {}),
              problems: [] as string[],
            }
          : { ports: 0, actions: 0, contributions: 0, problems: [...outcome.problems] };
        return {
          plugins: [...specs],
          profile: profile.name,
          source,
          entries,
          problems: [...loaded.problems],
          installed: [...present],
          mountedCount: specs.length,
          assembled,
        };
      },
    },
    queue: {
      openQueue: async () => new FileQueue(profilePaths(home, selected()).queue),
      policy: async () => {
        const profile = selected();
        const config = configFor(profile);
        return {
          retentionDays: config.retentionDays,
          // SF_FALSIFIER=diverge_cli_from_headless: the CLI's policy is not the one a headless caller gets.
          staleClaimMs: falsifier("diverge_cli_from_headless") ? 365 * 86_400_000 : config.staleClaimMs,
          isProjectProfile: Boolean(profile.project),
        };
      },
      briefRetirement: {
        retire: async (days, now) => {
          const profile = selected();
          const assembled = await assemble(profile);
          const briefStore = assembled.ok ? (assembled.mounted.ports.get("brief") as BriefStore | undefined) : undefined;
          const records = assembled.ok ? assembled.mounted.store : undefined;
          const terminal = assembled.ok ? new Set(assembled.mounted.workflow?.terminalStates ?? []) : new Set<string>();
          if (!briefStore || !records) return 0;
          const retired = await briefStore.retired((id) => terminal.has(records.load(id)?.state ?? ""), days * 86_400_000, now);
          await Promise.all(retired.map((id) => briefStore.remove(id)));
          return retired.length;
        },
      },
    },
    skills: {
      detectHarnesses: async () => {
        const { installedHarnesses } = await import("./harnesses.js");
        return installedHarnesses().map((h) => h.name);
      },
      install: async (input) => {
        const skills = shipped();
        const own = ownSkillRoot(home);
        let written = 0;
        const targets: string[] = [];

        if (input.recorded) {
          const wrote = writeSkills(
            home,
            install,
            () => skills,
            (name) => harnesses().find((harness) => harness.name === name)?.skills,
            hostSpeaker.out,
          );
          return { written: wrote.length, targets: [own], message: `${wrote.length} file(s): amy's own root, and every harness recorded before` };
        }

        const writeInto = (where: string): number => {
          try {
            return install(where, skills).length;
          } catch (error) {
            throw new DeclaredFailure("skills.install_failed", `could not write ${where}: ${error instanceof Error ? error.message : String(error)}`);
          }
        };

        written += writeInto(own);
        targets.push(own);

        if (input.dir) {
          const directory = path.resolve(input.dir);
          written += writeInto(directory);
          targets.push(directory);
          recordWrite(home, { directory });
          return { written, targets, message: `installed ${written} skill file(s)` };
        }

        const found = installedHarnesses();
        if (found.length === 0) {
          return { written, targets, message: `no harness found: the skills are in ${own}. Pass --dir or --harness to write them into a harness too.` };
        }

        const chosen = input.all
          ? found
          : input.harness
            ? found.filter((harness) => harness.name === input.harness)
            : ask(found);

        if (chosen.length === 0) {
          const why = `no such harness here. Found: ${found.map((h) => h.name).join(", ")}`;
          // SF_FALSIFIER=plain_skills_harness_error: an expected refusal is thrown as an internal exception.
          if (process.env.SF_FALSIFIER === "plain_skills_harness_error") throw new Error(why);
          throw new DeclaredFailure("skills.install_failed", why);
        }

        for (const harness of chosen) {
          written += writeInto(harness.skills);
          targets.push(harness.name);
          recordWrite(home, { harness: harness.name });
        }
        return { written, targets, message: `installed ${written} skill file(s) into ${targets.join(", ")}` };
      },
    },
    status: {
      readSnapshot: async (input) => await readStatusSnapshot(input?.all === true),
      readBudgetSource: async () => {
        const profile = selected();
        const log = new FileEventLog(profilePaths(home, profile).log, undefined, build, false);
        return {
          rawBudget: configuredBudget(),
          events: (since) => log.read(since),
          usage: async () => (await subscriptionUsage(await assembleForInspection(profile))) as unknown as Record<string, unknown>[],
          clock: () => new Date(),
        };
      },
    },
    work: {
      lookSource: async () => {
        const profile = selected();
        const place = profilePaths(home, profile);
        const queue = new FileQueue(place.queue);
        const records = new FileStore<AnyRecord>(place.records);
        return {
          profile: profile.name,
          queue,
          store: {
            updateRecord: (workId, change) => {
              records.update(workId, (record) =>
                change(record as unknown as Record<string, unknown>) as unknown as AnyRecord | undefined,
              );
            },
          },
          now: new Date(),
        };
      },
      discoverOnTick: !falsifier("skip_manual_tick_discovery"),
      discoverOnRun: !falsifier("skip_manual_run_discovery"),
      ensureRunnable: () => {
        selected();
      },
      withSession: async (fn) => {
        const profile = selected();
        let result!: Awaited<ReturnType<typeof fn>>;
        await aroundWorkflow(profile, async () => {
          const engine = await engineOrExit(true);
          result = await fn({
            onePass: async (options) => {
              const pass = await onePass(engine, options);
              return {
                found: [...pass.found],
                moved: workMoveOf(pass.moved as TickResult),
                ...(pass.missed ? { missed: pass.missed } : {}),
              };
            },
            cancelRunning: () => runner.killAll(),
          });
        });
        return result;
      },
    },
    workflows: {
      create: async (input) => {
        try {
          const directory = writeWorkflow(home, input.name, loadConfig(home), input.dir);
          return { created: true, name: input.name, directory };
        } catch (error) {
          throw new DeclaredFailure("workflows.new_refused", error instanceof Error ? error.message : String(error));
        }
      },
      add: async (input) => {
        const into = input.profile ?? "";
        try {
          const added = await addWorkflowInto(home, input.spec, into, { runner: new NodeCommandRunner(), pluginsRoot: paths(home).plugins });
          const relative = path.relative(path.join(workflowsDirectory(home), into), added.entry).split(path.sep).join("/");
          return { added: true, spec: input.spec, ...(into ? { name: into } : {}), directory: added.directory, entry: relative };
        } catch (error) {
          throw new DeclaredFailure("workflows.add_refused", error instanceof Error ? error.message : String(error));
        }
      },
      check: async (input) => {
        const resolve = pluginResolver(home, input.name);
        if (input.mode === "compose") {
          const check = await checkComposition(home, input.name, loadConfig(home), { resolve });
          const ok = check.status === "passed";
          return {
            name: input.name,
            mode: "compose",
            ok,
            problems: check.diagnostics.map((d) => d.message),
            summary: ok ? `${input.name} composition passed` : `${input.name} composition failed`,
            status: check.status,
            diagnostics: check.diagnostics as unknown as Record<string, unknown>[],
            composition: check as unknown as Record<string, unknown>,
            ...(check.covered ? { covered: Object.fromEntries(Object.entries(check.covered).map(([state, outcomes]) => [state, [...outcomes]])) } : {}),
          };
        }
        const { problems, stubs, drawnNotWalked } = await inspectWorkflow(home, input.name, loadConfig(home), resolve);
        const ok = problems.length === 0;
        const summary = ok
          ? (stubs.length > 0 ? `${input.name} mounts: ${stubs.length} decision(s) are not written yet` : `${input.name} settles: its walkthrough is green`)
          : `${input.name} does not pass its walkthrough`;
        return { name: input.name, mode: "walk", ok, problems: [...problems], summary, stubs: [...stubs], drawnNotWalked: drawnNotWalked.map((edge) => ({ from: edge.from, to: edge.to })) };
      },
      patch: async (input) => {
        if (!input.file) throw new DeclaredFailure("workflows.patch_refused", "`workflows.patch` requires a patch file");
        let request: unknown;
        try {
          request = JSON.parse(fs.readFileSync(input.file, "utf-8"));
        } catch (error) {
          throw new DeclaredFailure("workflows.patch_refused", error instanceof Error ? error.message : String(error));
        }
        const config = loadConfig(home);
        const report = await patchComposition(home, input.name, config, {
          request,
          apply: input.apply === true || falsifier("apply_patch_without_flag"),
          ...(input.revision === undefined ? {} : { revision: input.revision }),
          resolve: pluginResolver(home, input.name),
          mounted: () => mountedOperations(config, input.name),
        });
        if (report.problems) {
          const lines = report.problems.flatMap((p) => [
            `patch refused: ${p.code} ${p.message}`,
            ...(p.repair !== "" ? [`  ${p.repair}`] : []),
          ]);
          throw new DeclaredFailure("workflows.patch_refused", lines.join("\n"));
        }
        return {
          patched: Boolean(report.writes),
          name: input.name,
          summary: report.writes ? `applied ${report.revision}` : report.diff,
        };
      },
      list: async () => {
        const config = loadConfig(home);
        const known = profiles(config, home);
        const asked = resolveProfile(config, undefined, home);
        const present = installedPlugins(paths(home).plugins);
        const items = Object.values(known).map((profile) => {
          const place = profilePaths(home, profile);
          const live = runningProfileDaemon(profile)?.record;
          const records = fs.existsSync(place.records) ? fs.readdirSync(place.records).length : 0;
          const local = localWorkflow(home, profile.workflow) !== undefined;
          const installed = present.includes(profile.workflow) || local || isFilesystemWorkflow(profile.workflow);
          const isDefault = asked.ok && asked.profile.name === profile.name;
          const running = live?.workflow === profile.name;
          const marks = [
            isDefault ? "default" : "",
            running ? "running" : "",
            local ? `local: ${workflowsDirectory(home)}` : "",
            installed ? "" : "not installed",
          ].filter(Boolean);
          return { name: profile.name, spec: profile.workflow, records, isDefault, running, local, installed, marks };
        });
        return {
          workflows: Object.keys(known),
          items,
          ...(asked.ok ? { defaultProfile: asked.profile.name } : {}),
          localDirectory: workflowsDirectory(home),
        };
      },
    },
  };
}

/** The host setup's bundled workflow reaches for its start operation. */
function setupHost(): { runSetupWalk(input: Record<string, unknown>): Promise<{ started: boolean }> } {
  return {
    runSetupWalk: async (input) => {
      try {
        await host_setup_start(input);
      } catch (error) {
        hostError(error);
      }
      return { started: process.exitCode !== 1 };
    },
  };
}

const contributions = await pluginContributions();

/** What a plugin command needs from this process, built once. */
function commandEnvironment(): CommandEnvironment {
  return {
    home,
    // Read when a command asks for it, not before the command runs: `amy
    // update` is the command that moves a config whose shape was retired, and
    // a config read at register time would refuse, before the migration, the
    // one command built to fix it. The profile is read the same way, so a
    // command runs under the settings of the profile it was told to drive.
    get config() {
      return loadConfig(home, program.opts<{ workflow?: string }>().workflow || defaultProfileOf(home));
    },
    profileFor: profileForContribution,
    mount: async (profile) => {
      const assembled = await assemble(profile);
      return assembled.ok ? { ok: true, ports: assembled.mounted.ports } : { ok: false, problems: assembled.problems };
    },
    out: commandOut,
    stopSwitch: falsifier("skip_foreground_handbrake") ? undefined : stopSwitch,
  };
}

register(program, contributions, commandEnvironment());


// So a name this machine does not provide can be answered here rather than by
// commander's bare "unknown command", which reads as if amy had never heard of
// it. Help and version still leave through the same door, with status 0.
program.exitOverride();
program.configureOutput({
  writeErr: (text) => {
    if (/^error: unknown command /.test(text)) return;
    process.stderr.write(text);
  },
});

program.parseAsync(normalizeRecordArgv(contributions, process.argv)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  // A command belongs to the workflow that provides it, so on a machine that
  // mounts none of them the command is not unknown to amy — it is absent, and
  // the fix is to mount the thing that carries it. Saying which one is the
  // config's job; saying where to look is this one's.
  const code = (error as { code?: string }).code;
  if (code === "commander.helpDisplayed" || code === "commander.version") {
    process.exitCode = 0;
    return;
  }
  const unknown = /^error: unknown command '([^']+)'/.exec(message);
  if (unknown) {
    console.error(`unknown command '${unknown[1]}': nothing on this machine provides it.`);
    console.error("`amy add <workflow>` mounts a workflow and the commands it provides; `amy setup` walks you through choosing one.");
    process.exitCode = 1;
    return;
  }
  // An operation's command has already said what it refused, in the manner
  // it was asked for; a second line would break a reader of --json.
  if (code !== ANSWERED) console.error(message);
  // An operation's command exits 2 for an argument commander refused, which
  // is an input refused; every other command keeps 1.
  const exit = (error as { exitCode?: unknown }).exitCode;
  process.exitCode = typeof exit === "number" && exit > 0 ? exit : 1;
});

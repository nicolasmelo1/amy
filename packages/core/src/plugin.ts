import { ActionSpec, PortKind } from "./actions.js";
import { Checkouts } from "./checkouts.js";
import { PluginCheck, PluginFile, PluginSetup } from "./commands.js";
import { DeclaredOperation } from "./operation.js";
import { CommandRunner } from "./ports/CommandRunner.js";
import { EventLog } from "./ports/EventLog.js";
import { ConfigOf, ConfigSchema } from "./config-schema.js";
import { Deferred } from "./deferred.js";
import { Diagram } from "./diagram.js";
import { Plan, WorkRecord } from "./work.js";
import type { StepDefinition } from "./steps.js";
import { Queue } from "./ports/Queue.js";
import { Store } from "./ports/Store.js";

/**
 * The project phases a workflow declares, every value the reason the phase
 * it names is absent.
 *
 * A phase present on disk needs no word here: the folders are the part of
 * the declaration amy derives. What a phase that is gone lacks is said in
 * the declaration — `phases: { prove: "a person reviews this work" }` — so
 * a project without it still mounts, saying at every view what it loses
 * (`amy status`, `amy doctor`). A phase neither present nor declared is
 * refused at the mount, naming it.
 */
export interface ProjectPhases {
  readonly brief?: string;
  readonly workflow?: string;
  readonly prove?: string;
}

/**
 * A workflow: the order in which actions happen.
 *
 * It does not define actions, it composes the ones the core ships. `plan` is
 * pure, which is what lets a whole lifecycle be driven in a test with no I/O.
 *
 * Generic over the observation and the policy, so a workflow keeps full type
 * safety over its own domain while the core stays ignorant of it.
 */
export interface Workflow<Observation = unknown, Policy = unknown> {
  readonly name: string;
  readonly states: readonly string[];
  readonly waitingStates: readonly string[];
  readonly initialState: string;
  readonly terminalStates: readonly string[];
  /**
   * The diagram the states were read from, when the workflow has one.
   *
   * What every view draws, and what a move is checked against: an advance to
   * a state it does not connect is still applied, and written to the event
   * log, because refusing it would leave somebody's work stuck on a drawing.
   */
  readonly diagram?: Diagram;
  /**
   * The workflow each call state calls, by state, for a view that draws a
   * call as what it calls. Each is itself composed when it calls others.
   */
  readonly calls?: Readonly<Record<string, Workflow>>;
  /**
   * The actions are not declared here. They are the keys of the runtime's
   * `actions`, where each one is declared and implemented at once — two
   * lists of one fact were how an action came to pass the mount with nothing
   * behind it.
   */

  /**
   * The tracker writes this workflow claims, by capability name.
   *
   * Written by hand and checked against the actions its runtime declares: a
   * workflow that declares no tracker-mutating action claims none and is
   * free to mount beside any tracker; one that declares a mutator without
   * claiming its capability is refused at boot, naming the action and the
   * capability, before any tracker call log records a write.
   */
  readonly trackerWrites?: readonly string[];
  /**
   * The actions this workflow and every workflow it calls catalogue, each on
   * the port as this workflow's mount names it: what the boot check reads
   * beside the actions plugins register.
   */
  readonly catalogue?: Readonly<Record<string, ActionSpec>>;
  /**
   * The steps this workflow declares, exactly as written: a composition reads
   * them to project a binding without importing the module that declared it,
   * and without a second list to keep in step.
   */
  readonly steps?: Readonly<Record<string, StepDefinition>>;
  /**
   * The port names this workflow declares it needs, in the order it declares
   * them: what a workflow reads beside its shape, whether or not an action of
   * its own runs on that port.
   *
   * Absent for a workflow registered by hand, which declares no needs.
   */
  readonly ports?: readonly string[];
  /**
   * The forge writes this workflow claims, by capability name.
   *
   * Like tracker writes, this is a hand-written permission boundary: the host
   * gives this workflow a port whose unclaimed mutations refuse at the call.
   */
  readonly codeHostWrites?: readonly string[];
  /**
   * The project phases the workflow declares, every value the reason the
   * phase it names is absent, when it declares any: what `amy status` and
   * `amy doctor` read to say what a project without that phase loses.
   */
  readonly phases?: ProjectPhases;
  plan(record: WorkRecord, observation: Observation, policy: Policy): Plan;
  /**
   * Every move a record waiting in a fork can make at once, one per lane
   * that is not waiting, for an engine that moves lanes side by side.
   * Undefined when there are not two to make; `plan` then says the one.
   */
  everyLane?(record: WorkRecord, observation: Observation, policy: Policy): readonly Plan[] | undefined;
  /**
   * What the workflow says before any state's own decision — a ticket that
   * left the working status stops where it is — asked even while a record
   * waits in a fork, where the lanes decide and its own decisions do not.
   */
  interrupt?(record: WorkRecord, observation: Observation, policy: Policy): Plan | undefined;
}

/** Advances work. Serial by default, but replaceable like everything else. */
export interface Engine {
  /** Finds work that is not on the queue yet, and returns what it added. */
  discover(): Promise<string[]>;
  /** Advances one item by one move. */
  tick(): Promise<unknown>;
}



export interface HostPaths {
  /** Where the host keeps its own state. */
  readonly state: string;
  /**
   * The directory one profile owns, when this host has profiles.
   *
   * Records and the queue already live under it; a workflow that keeps
   * something beside them — a roster, a settings file a command writes —
   * needs the same directory a command is handed, or `amy roster confirm`
   * would write beside `amy tick`'s reading of it.
   */
  readonly profile?: string;
  /**
   * A host-selected root for artifacts several independently driven workflows
   * share.  The core does not interpret the artifacts or their producers.
   */
  readonly artifacts?: string;
}

/**
 * What the host lends a plugin at mount.
 *
 * A plugin gets its own settings and the few services every plugin would
 * otherwise reimplement, and it gets a *live* view of what other plugins
 * registered. Live matters: a plugin that composes others cannot see
 * contributions made after it, so it reads them when it is used rather than
 * when it is mounted.
 */
export interface PluginContext<Config extends Record<string, unknown> = Record<string, unknown>> {
  readonly config: Config;
  readonly runner: CommandRunner;
  readonly now: () => Date;
  readonly log?: EventLog;
  readonly paths: HostPaths;
  /** This mount may inspect existing state but must not create it. */
  readonly readOnly: boolean;
  /** Everything contributed to a named collection, read when asked. */
  contributions(collection: string): ReadonlyMap<string, object>;
  /** A mounted port, read when asked. */
  port(kind: PortKind): object | undefined;
  /**
   * The checkouts this plugin works in: a `Git` and the layout behind it,
   * answered through the mounted workspace, with this plugin's own
   * `defaultBranch` and `baseBranch` for the branches.
   *
   * The `worktree` port is read whenever a path is asked for, not when this
   * is called, so a worktree plugin listed after this one is still the one
   * used. The workspace itself is read when the checkouts are: a plugin
   * asking for them before the workspace's provider has registered is
   * refused by name, and the machine's own plugin order puts the workplace
   * before everything that captures one. Nothing outside the core
   * constructs a `Git`; this is how a plugin gets one.
   *
   * `who` is what the refusal names — what asked for the checkouts when the
   * machine has no workspace to answer with. A plugin's own context needs
   * no argument; a call site passes the workflow it calls, so the refusal
   * can say whose work stopped.
   */
  checkouts(who?: string): Checkouts;
  /**
   * A mounted port as the selected workflow may use it.
   *
   * Engines use this rather than their plugin context's ordinary `port`: an
   * engine is infrastructure, but it dispatches the workflow's actions.
   */
  workflowPort?(kind: PortKind): object | undefined;
  /**
   * The mounted workflow, read when asked.
   *
   * Live for the same reason the two above are: an engine is mounted by a
   * plugin that may be listed before the workflow's, and mounting order
   * should not be something an operator has to get right.
   */
  workflow(): Workflow<never, never> | undefined;
}

/**
 * What `port`, `engine` and `contribute` accept: the implementation itself,
 * or a `deferred` one the host builds once every plugin has registered.
 */
export type Implementation<T extends object> = T | Deferred<T>;

export interface Registry {
  queue(impl: Queue): void;
  store(impl: Store): void;
  engine(impl: Implementation<Engine>): void;
  workflow(impl: Workflow<never, never>): void;
  /** Mounts a port. Mounting the same kind twice fails loudly. */
  port(kind: PortKind, impl: Implementation<object>): void;
  /**
   * Registers an action the core does not ship, together with the port that
   * runs it. The pair is inseparable on purpose: an action nobody can execute
   * is a promise the machine cannot keep.
   */
  action(name: string, spec: ActionSpec, port: object): void;

  /**
   * Adds to a named collection that some other plugin consumes.
   *
   * The core does not know what a collection means, only that several
   * plugins may add to one and something else will read it. It is how the
   * notification channels reach the fan-out without the core learning the
   * word "channel".
   */
  contribute(collection: string, name: string, impl: Implementation<object>): void;
}

export interface Plugin {
  readonly name: string;

  /**
   * What this plugin's slice of the configuration looks like.
   *
   * Declared here so the host can refuse a typo at boot without knowing what
   * any of the settings mean.
   */
  readonly configSchema?: ConfigSchema;
  /**
   * The environment variables this plugin reads, in its own words.
   *
   * The doctor asks each mounted plugin's need one variable at a time, and a
   * machine that mounted none of them is asked none of them: a checklist
   * every install carries used to be one workflow's credential list, and the
   * install without that workflow failed `amy doctor` on it for no machine's
   * sake.
   */
  readonly environment?: readonly string[];
  /**
   * The operations this plugin brings to every door: each one a command when
   * it names its `cli` words, an entry in the contract, and something an
   * action may call by id.
   *
   * Read after the module is imported and before anything is mounted, so an
   * operation that does not declare `mount: true` answers on the machine that
   * will not boot. One declaration, so installing the plugin adds the route,
   * the command and the method at once, and removing it takes all three.
   */
  readonly operations?: readonly DeclaredOperation[];
  /** The checks `amy doctor` runs after its own, under this plugin's name. */
  readonly checks?: readonly PluginCheck[];
  /** The files `amy init` and `amy add` write into the profile's state, once. */
  readonly files?: readonly PluginFile[];
  /** What `amy init` and `amy add` prepare outside amy's state, after the files. */
  readonly setup?: readonly PluginSetup[];
  register(r: Registry, ctx: PluginContext): void | Promise<void>;
  /**
   * Checked once every plugin has registered and every deferred
   * implementation is built, and only for a plugin whose settings cannot be
   * judged before then. Building something early is not what it is for: a
   * `deferred` implementation is already built, and refused, at boot.
   *
   * A plugin that composes others is the case this exists for: it cannot tell
   * whether its configuration makes sense until the plugins it composes have
   * contributed themselves. Throwing here is a refusal at boot, named, which
   * is the same promise `register` makes.
   */
  ready?(ctx: PluginContext): void | Promise<void>;
}

/** The supporting half a plugin brings, typed by the settings its schema validates. */
export interface PluginPieces<S extends ConfigSchema = ConfigSchema> {
  /** The checks `amy doctor` runs after its own, under this plugin's name. */
  readonly checks?: readonly PluginCheck<ConfigOf<S>>[];
  /** The files `amy init` and `amy add` write into the profile's state, once. */
  readonly files?: readonly PluginFile<ConfigOf<S>>[];
  /** What `amy init` and `amy add` prepare outside amy's state, after the files. */
  readonly setup?: readonly PluginSetup<ConfigOf<S>>[];
  /** The operations this plugin brings to every door, each a command, a route and a method at once. */
  readonly operations?: readonly DeclaredOperation[];
}

/**
 * Declares a plugin with the exact configuration shape its schema validates.
 *
 * `Plugin` remains available for third-party and legacy implementations that
 * intentionally receive an untyped configuration map.
 */
export function definePlugin<const S extends ConfigSchema>(plugin: PluginPieces<S> & {
  readonly name: string;
  readonly configSchema: S;
  readonly environment?: readonly string[];
  register(r: Registry, ctx: PluginContext<ConfigOf<S>>): void | Promise<void>;
  ready?(ctx: PluginContext<ConfigOf<S>>): void | Promise<void>;
}): Plugin {
  return plugin as unknown as Plugin;
}

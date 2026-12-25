import { ActionSpec, CORE_ACTIONS, PortKind } from "./actions.js";
import { ConfigSchema, validateConfig } from "./config-schema.js";
import {
  Engine,
  HostPaths,

  Plugin,
  PluginContext,
  Registry,
  Workflow,
} from "./plugin.js";
import { declaredActions, declaredBinding, unrunnable } from "./dispatch.js";
import { Builds } from "./builds.js";
import { checkoutsFromWorkspace, lentWhenRead } from "./checkouts.js";
import { isDeferred } from "./deferred.js";
import { MountedOperation, OPERATIONS_COLLECTION } from "./operation.js";
import { operationSchemaRefusals, type DeclaredSchemaSide } from "./operation-schema.js";
import { WORKFLOW_RUNTIME, WorkflowRuntime } from "./runtime.js";
import { CommandRunner } from "./ports/CommandRunner.js";
import { EventLog } from "./ports/EventLog.js";
import { Queue } from "./ports/Queue.js";
import { Store } from "./ports/Store.js";
import { Worktree } from "./ports/Worktree.js";
import { WORKSPACE_PORT, Workspace } from "./ports/Workspace.js";
import {
  CODE_HOST_WRITE_CAPABILITIES,
  CODE_HOST_WRITE_FOR_METHOD,
  codeHostWriteFor,
} from "./ports/CodeHost.js";
import {
  TRACKER_WRITE_CAPABILITIES,
  TRACKER_WRITE_FOR_METHOD,
  trackerWritesFor,
} from "./ports/Ticketing.js";

/** The few services the host lends every plugin. */
export interface HostServices {
  runner: CommandRunner;
  now: () => Date;
  log?: EventLog;
  paths: HostPaths;
  readonly readOnly?: boolean;
}

export interface Mounted {
  queue?: Queue;
  store?: Store;
  engine?: Engine;
  workflow?: Workflow<never, never>;
  ports: Map<PortKind, object>;
  /** Core actions plus whatever plugins added. */
  actions: Map<string, ActionSpec>;

  /** Named collections several plugins may add to, keyed by collection. */
  contributions: Map<string, Map<string, object>>;
  plugins: string[];
}

export type MountOutcome =
  | { ok: true; mounted: Mounted }
  | { ok: false; problems: string[] };

/** An embedding may require one workflow without changing generic plugin mounts. */
export interface MountRequirements {
  /** Label supplied by the host and repeated in the boot refusal. */
  readonly workflowLabel?: string;
  /** The configured plugin that must contribute the workflow. */
  readonly workflowPlugin?: Plugin;
}

/**
 * Assembles a set of plugins into one working host.
 *
 * Every refusal happens here, at boot, by name. The alternative is finding out
 * halfway through somebody's ticket that a setting was a typo, or that two
 * plugins both thought they were the tracker.
 */
export async function mount(
  plugins: readonly Plugin[],
  config: Readonly<Record<string, unknown>>,
  host: HostServices,
  requirements: MountRequirements = {},
): Promise<MountOutcome> {
  const problems: string[] = [];
  const mounted: Mounted = {
    ports: new Map(),
    actions: new Map(Object.entries(CORE_ACTIONS)),

    contributions: new Map(),
    plugins: [],
  };

  const registered: { plugin: Plugin; ctx: PluginContext }[] = [];
  const workflowFor = new WeakMap<PluginContext, Workflow<never, never>>();
  const workflowOwners = new Set<Plugin>();
  const mutablePortKinds = new WeakMap<object, MutablePortKind>();
  const builds = new Builds(problems);

  for (const plugin of plugins) {
    const settings = configFor(plugin.name, plugin.configSchema, config[plugin.name], problems);
    if (settings === null) continue;

    let finishRegistration!: () => void;
    const registrationComplete = new Promise<void>((resolve) => { finishRegistration = resolve; });
    const ctx = contextFor(settings, mounted, host, workflowFor, mutablePortKinds, registrationComplete, builds);

    try {
      await plugin.register(registrarFor(plugin, mounted, problems, ctx, workflowFor, workflowOwners, mutablePortKinds, builds), ctx);
    } catch (error) {
      // A plugin that cannot set itself up is a problem with a name, not an
      // unhandled throw that takes the whole boot down anonymously.
      problems.push(
        `${plugin.name}: failed to mount — ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    } finally {
      // A mutable port acquired before a workflow declares itself must not
      // decide it is a provider call merely because registration awaited.
      // Deferred wrappers decide only once this plugin's registration ends.
      finishRegistration();
    }

    mounted.plugins.push(plugin.name);
    registered.push({ plugin, ctx });
    offerOperations(plugin, settings, host, mounted, problems);
  }

  // Every deferred implementation, built once every plugin has registered and
  // before any `ready`, so a `ready` reads built things and a build that
  // throws is a refusal with a name. Skipped when something already went
  // wrong, for the same reason the pass below is.
  if (problems.length === 0) builds.buildAll();

  // A second pass, because a plugin that composes others can only judge its
  // own settings once those others have contributed themselves. Skipped when
  // something already went wrong, since a later complaint about a missing
  // contribution would just be an echo of the earlier refusal.
  if (problems.length === 0) await judgeReady(registered, problems);

  if (requiresWorkflow(requirements, mounted, workflowOwners)) {
    problems.push(`${requirements.workflowLabel}: exports no workflow`);
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, mounted };
}

/** Runs every `ready`, each refusal named by its plugin. */
async function judgeReady(registered: readonly { plugin: Plugin; ctx: PluginContext }[], problems: string[]): Promise<void> {
  for (const { plugin, ctx } of registered) {
    if (!plugin.ready) continue;

    try {
      await plugin.ready(ctx);
    } catch (error) {
      problems.push(
        `${plugin.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/**
 * What a plugin or workflow is told when the machine carries no workplace.
 *
 * The workflow a call site names comes first: a called workflow's checkouts
 * are asked for through its caller's context, and it is the callee whose
 * work stopped. Otherwise the workflow the context registered, and with
 * neither, the plugin — the mount already prefixes that with the plugin's
 * name, so the refusal names whichever thing wants a workspace.
 */
function askedWithoutAWorkspace(workflow: string | undefined, who: string | undefined): string {
  const asked = who ?? workflow;
  return asked
    ? `the ${asked} workflow asked for the machine's checkouts, and nothing mounted a workspace — add @amykit/plugin-file-worktree to the profile's plugins`
    : "this plugin asks for the machine's checkouts, and nothing mounted a workspace — add @amykit/plugin-file-worktree to the plugins that mount first";
}

function requiresWorkflow(requirements: MountRequirements, mounted: Mounted, workflowOwners: ReadonlySet<Plugin>): boolean {
  return Boolean(requirements.workflowLabel && (!mounted.workflow ||
    (requirements.workflowPlugin && !workflowOwners.has(requirements.workflowPlugin))));
}

function configFor(
  plugin: string,
  schema: ConfigSchema | undefined,
  given: unknown,
  problems: string[],
): Record<string, unknown> | null {
  if (!schema) {
    if (given !== undefined) {
      problems.push(`${plugin}: has no settings, but the config gives it some`);
      return null;
    }
    return {};
  }

  const result = validateConfig(plugin, schema, given);
  if (!result.ok) {
    problems.push(...result.problems);
    return null;
  }

  return result.config;
}

/**
 * The context one plugin sees.
 *
 * `contributions` and `port` read the mounted state when they are called, not
 * when the context is made, so a plugin that composes others is not at the
 * mercy of the order plugins were listed in.
 */
function contextFor(
  config: Record<string, unknown>,
  mounted: Mounted,
  host: HostServices,
  workflowFor: WeakMap<PluginContext, Workflow<never, never>>,
  mutablePortKinds: WeakMap<object, MutablePortKind>,
  registrationComplete: Promise<void>,
  builds: Builds,
): PluginContext {
  const ctx: PluginContext = {
    config,
    runner: host.runner,
    now: host.now,
    log: host.log,
    paths: host.paths,
    readOnly: host.readOnly === true,
    contributions: (collection) => builds.collection(mounted.contributions.get(collection)),
    // This remains deferred until a workflow registers. A workflow plugin can
    // retain this view while it registers; it must never retain the raw port.
    // Other plugins also compose independent contracts (for example the
    // feature-grooming seam); engines use `workflowPort` for selected actions.
    port: (kind) => narrowedPort(
      builds.resolve(mounted.ports.get(kind)), kind, () => workflowFor.get(ctx), mutablePortKinds, registrationComplete,
    ),
    checkouts: (who) => lentWhenRead(() => {
      const workspace = builds.resolve(mounted.ports.get(WORKSPACE_PORT)) as Workspace | undefined;
      if (!workspace) {
        throw new Error(askedWithoutAWorkspace(workflowFor.get(ctx)?.name, who));
      }
      return checkoutsFromWorkspace(host.runner, workspace, config, () => ctx.port("worktree") as Worktree | undefined);
    }),
    workflowPort: (kind) => narrowedPort(
      builds.resolve(mounted.ports.get(kind)), kind, () => mounted.workflow, mutablePortKinds, registrationComplete,
    ),
    workflow: () => mounted.workflow,
  };
  return ctx;
}

/**
 * A workflow receives a private view of its mutable external ports. The mounted
 * port remains whole for adapters. A workflow's own context and an engine's
 * workflow dispatch view are attenuated before either can invoke an action.
 */
const TRACKER_READ_METHODS = new Set(["inProgress", "get", "comments", "hasReplyAfter"]);
const CODE_HOST_READ_METHODS = new Set([
  "findPullRequest",
  "findPullRequestMentioning",
  "pullRequestAncestry",
  "authoredWithChangesRequested",
  "reviewLoad",
  "reviewsRequestedOf",
  "changesRequestedOf",
  "pullRequest",
  "commitStatuses",
]);

function narrowedPort(
  port: object | undefined,
  kind: PortKind,
  workflowFor: () => Workflow<never, never> | undefined,
  mutablePortKinds: WeakMap<object, MutablePortKind>,
  registrationComplete: Promise<void>,
): object | undefined {
  if (!port) return port;
  const scopedKind = mutablePortKind(port, kind, mutablePortKinds);
  if (!scopedKind) return port;
  // A dispatched action whose mutable contract is unknown cannot be handed
  // whole to a workflow. Boot names it; this empty view is defence in depth.
  if (scopedKind === "unknown") return new Proxy(Object.create(null), {
    getPrototypeOf: () => null,
    get: () => undefined,
  });
  const methods = scopedKind === "tracker" ? TRACKER_WRITE_FOR_METHOD : CODE_HOST_WRITE_FOR_METHOD;
  const capabilities = () => {
    const workflow = workflowFor();
    return scopedKind === "tracker"
      ? new Set(workflow?.trackerWrites ?? [])
      : new Set(workflow?.codeHostWrites ?? []);
  };

  const reads = scopedKind === "tracker" ? TRACKER_READ_METHODS : CODE_HOST_READ_METHODS;
  // Do not proxy the adapter itself: its prototype and own properties would
  // otherwise remain discoverable through reflection. The workflow gets a
  // blank object carrying only contract readers and the writers it claimed.
  const view = new Proxy(Object.create(null), {
    ownKeys() {
      return workflowFor() ? [] : Reflect.ownKeys(port);
    },
    getOwnPropertyDescriptor(_target, property) {
      if (workflowFor()) return undefined;
      const descriptor = Reflect.getOwnPropertyDescriptor(port, property);
      // Reflection is another way to retain a property before the workflow
      // declares itself. Never hand its raw value or accessor out through a
      // descriptor: a retained getter can otherwise disclose an adapter-owned
      // client after the workflow becomes attenuated.
      return deferredDescriptor(descriptor, workflowFor, port, property, registrationComplete);
    },
    getPrototypeOf() {
      // A prototype is adapter-owned state too. In particular, handing it out
      // while a workflow is registering lets that workflow retain prototype
      // helpers or accessors after its declaration closes the port.
      return null;
    },
    get(_target, property) {
      if (typeof property !== "string") return undefined;
      // Provider plugins may compose an independent seam before they register
      // a workflow. Resolve a callable when it is invoked rather than handing
      // out a bound adapter method: a workflow may cache it before registering
      // and must still become attenuated once it claims a workflow.
      if (!workflowFor()) {
        const initial = Reflect.get(port, property);
        const capability = methods[property];
        // Do not make a pre-declaration write wait for registration. An async
        // plugin may await this call before it declares its workflow; waiting
        // for the registration promise there would make boot wait on itself.
        // A provider can still compose read and non-contract seams during
        // registration, but a mutable contract call is never valid in that
        // window and fails closed immediately.
        if (capability) {
          return async (...args: unknown[]): Promise<unknown> => {
            // A callable acquired before declaration must not retain the
            // pre-declaration rejection forever. If it is invoked after this
            // context declares its workflow, resolve it through the same
            // allow-listed view as a freshly acquired callable.
            if (workflowFor()) {
              const narrowed = Reflect.get(view, property);
              return typeof narrowed === "function" ? narrowed(...args) : undefined;
            }
            throw new Error(`the workflow cannot call the ${scopedKind} write \`${capability}\` (${property}) before registration`);
          };
        }
        // Contract readers do not expand a workflow's authority, and a
        // registering plugin may need one to decide which workflow to expose.
        // Do not defer them behind registration completion: an async register
        // that awaits a reader before declaring would otherwise deadlock boot.
        const reader = registrationReader(initial, property, reads, port);
        if (reader) return reader;
        // A workflow may retain an adapter-owned client or runner before it
        // declares its surface just as easily as it may retain a method. Keep
        // objects deferred too: provider composition remains live until this
        // context registers a workflow, but a retained internal object becomes
        // opaque when that declaration takes effect.
        if (typeof initial !== "function") return deferredPortValue(initial, workflowFor, undefined, registrationComplete);
        return (...args: unknown[]) => registrationComplete.then(() => {
          // An async workflow can await before declaring itself. Decide only
          // after registration completes, when it either has a declaration or
          // is known to be an independent provider context.
          const value = workflowFor()
            ? Reflect.get(view, property)
            : initial;
          if (typeof value !== "function") return value;
          return value.apply(workflowFor() ? undefined : port, args);
        });
      }
      const capability = methods[property];
      if (!reads.has(property) && !capability) return undefined;
      const value = Reflect.get(port, property);
      if (typeof value !== "function") return undefined;
      if (!capability || capabilities().has(capability)) {
        const bound = value.bind(port);
        // `acceptsAction` is an opt-in marker on a callable. Binding changes
        // its receiver but does not copy the one public dispatch marker. Do
        // not copy arbitrary symbols: those may point back into an adapter.
        const acceptsAction = Symbol.for("amykit.acceptsAction");
        const descriptor = Object.getOwnPropertyDescriptor(value, acceptsAction);
        if (descriptor) Object.defineProperty(bound, acceptsAction, descriptor);
        return bound;
      }
      return async (): Promise<never> => {
        throw new Error(`the workflow does not claim the ${scopedKind} write \`${capability}\` (${property})`);
      };
    },
  });
  // A provider can re-export this deferred view under a consumer-facing alias
  // before it registers its workflow. Record the contract on the view itself
  // so the alias keeps the mutable kind when another workflow asks for it.
  mutablePortKinds.set(view, scopedKind);
  return view;
}

/** Invoke contract readers during registration without exposing other adapter methods. */
function registrationReader(
  value: unknown,
  property: string,
  reads: ReadonlySet<string>,
  receiver: object,
): (() => unknown) | undefined {
  if (typeof value !== "function" || !reads.has(property)) return undefined;
  return value.bind(receiver);
}

function deferredPortValue(
  value: unknown,
  workflowFor: () => Workflow<never, never> | undefined,
  receiver?: object,
  registrationComplete?: Promise<void>,
): unknown {
  if (typeof value === "function") {
    return (...args: unknown[]) => (registrationComplete ?? Promise.resolve()).then(() => {
      if (workflowFor()) return undefined;
      return value.apply(receiver, args);
    });
  }
  if (!value || typeof value !== "object") return value;
  return new Proxy(Object.create(null), {
    get(_target, property) {
      return workflowFor()
        ? undefined
        : deferredPortValue(Reflect.get(value, property), workflowFor, value, registrationComplete);
    },
    ownKeys() {
      return workflowFor() ? [] : Reflect.ownKeys(value);
    },
    getOwnPropertyDescriptor(_target, property) {
      return workflowFor()
        ? undefined
        : deferredDescriptor(
          Reflect.getOwnPropertyDescriptor(value, property), workflowFor, value, property, registrationComplete,
        );
    },
    getPrototypeOf() {
      return null;
    },
  });
}

/** Rebuild reflection descriptors so neither values nor accessors retain raw adapter state. */
function deferredDescriptor(
  descriptor: PropertyDescriptor | undefined,
  workflowFor: () => Workflow<never, never> | undefined,
  receiver: object,
  property: PropertyKey,
  registrationComplete?: Promise<void>,
): PropertyDescriptor | undefined {
  if (!descriptor) return undefined;
  // The proxy target owns no properties, so its reported descriptors must be
  // configurable regardless of the adapter's implementation detail.
  if ("value" in descriptor) {
    return {
      configurable: true,
      enumerable: descriptor.enumerable ?? false,
      writable: false,
      value: deferredPortValue(descriptor.value, workflowFor, receiver, registrationComplete),
    };
  }
  return {
    configurable: true,
    enumerable: descriptor.enumerable ?? false,
    get: () => deferredPortValue(
      Reflect.get(receiver, property, receiver), workflowFor, receiver, registrationComplete,
    ),
  };
}

/**
 * Ports are intentionally named by their consumer, so one mutable adapter may
 * also be mounted as a read seam such as `feature`. Preserve the mutable
 * contract recorded when the adapter was first mounted.
 */
function mutablePortKind(
  port: object,
  requested: PortKind,
  mutablePortKinds: WeakMap<object, MutablePortKind>,
): MutablePortKind | undefined {
  if (requested === "tracker" || requested === "code-host") return requested;
  return mutablePortKinds.get(port);
}

function registrarFor(
  plugin: Plugin,
  mounted: Mounted,
  problems: string[],
  ctx: PluginContext,
  workflowFor: WeakMap<PluginContext, Workflow<never, never>>,
  workflowOwners: Set<Plugin>,
  mutablePortKinds: WeakMap<object, MutablePortKind>,
  builds: Builds,
): Registry {
  const claim = <T>(what: string, held: T | undefined, incoming: T): T => {
    if (held !== undefined) {
      problems.push(`${plugin.name}: ${what} is already mounted by another plugin`);
      return held;
    }
    return incoming;
  };

  return {
    queue: (impl) => {
      mounted.queue = claim("the queue", mounted.queue, impl);
      mounted.ports.set("queue", impl as object);
    },
    store: (impl) => {
      mounted.store = claim("the store", mounted.store, impl);
      mounted.ports.set("store", impl as object);
    },
    engine: (impl) => {
      const held = mounted.engine;
      // A deferred engine holds the slot as its marker until it is built, so a
      // second engine is refused at registration either way. Nothing reads
      // the slot before the build pass, and a mount that skips it is refused.
      mounted.engine = claim("the engine", held, impl as Engine);
      if (held !== undefined || !isDeferred(impl)) return;
      builds.defer(impl, plugin.name, "the engine", (engine) => {
        mounted.engine = engine as Engine;
      });
    },
    workflow: (impl) => {
      const snapshot = snapshotWorkflow(impl);
      mounted.workflow = claim("a workflow", mounted.workflow, snapshot);
      if (mounted.workflow === snapshot) {
        workflowFor.set(ctx, snapshot);
        workflowOwners.add(plugin);
      }
    },
    port: (kind, impl) => {
      if (mounted.ports.has(kind)) {
        problems.push(`${plugin.name}: the \`${kind}\` port is already mounted by another plugin`);
        return;
      }
      mounted.ports.set(kind, impl);
      // A deferred port is classified by what it builds, once it has: the
      // marker has none of the methods the classification looks for.
      const classify = (port: object) => {
        const mutableKind = mutablePortKindForPort(kind, port, mutablePortKinds);
        if (mutableKind) mutablePortKinds.set(port, mutableKind);
      };
      if (!isDeferred(impl)) {
        classify(impl);
        return;
      }
      builds.defer(impl, plugin.name, `the \`${kind}\` port`, (port) => {
        mounted.ports.set(kind, port);
        classify(port);
      });
    },
    action: (name, spec, port) => {
      if (isDeferred(port)) {
        problems.push(`${plugin.name}: the action \`${name}\` needs a built port; register a deferred one with \`port\` and bind the action to it`);
        return;
      }
      if (mounted.actions.has(name) && !mounted.ports.has(spec.port)) {
        problems.push(`${plugin.name}: the action \`${name}\` is already claimed`);
        return;
      }
      mounted.actions.set(name, spec);
      if (!mounted.ports.has(spec.port)) {
        mounted.ports.set(spec.port, port);
      }
      // An action can bind a mutable method to an existing consumer-named
      // alias. Classify that already-mounted adapter as well as a new one.
      const adapter = mounted.ports.get(spec.port);
      const classify = (port: object) => {
        const kind = mutablePortKindForAction(spec, port, mutablePortKinds);
        if (kind) mutablePortKinds.set(port, kind);
      };
      if (adapter && builds.holds(adapter)) builds.afterBuilt(adapter, classify);
      else if (adapter) classify(adapter);
    },
    contribute: (collection, name, impl) => {
      const existing = mounted.contributions.get(collection) ?? new Map<string, object>();
      if (existing.has(name)) {
        problems.push(`${plugin.name}: \`${name}\` is already in the \`${collection}\` collection`);
        return;
      }
      existing.set(name, impl);
      mounted.contributions.set(collection, existing);
      if (isDeferred(impl)) {
        builds.defer(impl, plugin.name, `\`${name}\` in \`${collection}\``, (value) => existing.set(name, value));
      }
    },

  };
}

/**
 * An action may introduce its port, including an alias such as `feature`.
 * Classify a declared mutable method at that point so the engine's workflow
 * view cannot receive the newly mounted adapter whole.
 */
function mutablePortKindForAction(
  spec: ActionSpec,
  port?: object,
  mutablePortKinds?: WeakMap<object, MutablePortKind>,
): MutablePortKind | undefined {
  const known = port && mutablePortKinds?.get(port);
  // An alias mounted before its action is conservatively unknown. Its declared
  // binding may subsequently identify a concrete tracker/code-host contract;
  // retain an established concrete identity, but refine that provisional one.
  if (known && known !== "unknown") return known;
  return inferredMutablePortKind(spec, port) ?? known;
}

/** Infer a core contract only after preserving a mounted adapter's identity. */
function inferredMutablePortKind(spec: ActionSpec, port?: object): MutablePortKind | undefined {
  if (spec.port === "tracker" || TRACKER_WRITE_FOR_METHOD[spec.method]) return "tracker";
  if (spec.port === "code-host" || CODE_HOST_WRITE_FOR_METHOD[spec.method]) return "code-host";
  if (port && isCodeHostPort(port)) return "code-host";
  // A consumer-named tracker alias can bind a new mutator before the core
  // table learns its method name. The binding makes this a mutable boundary;
  // fail closed instead of returning that adapter whole to a workflow.
  if (isTrackerActionAlias(port)) return "tracker";
  if (port && isTrackerPort(port)) return "tracker";
  if (port && acceptsActionMethod(port, spec.method)) return "unknown";
  return undefined;
}

function mutablePortKindForPort(
  kind: PortKind,
  port: object,
  mutablePortKinds: WeakMap<object, MutablePortKind>,
): MutablePortKind | undefined {
  return mutablePortKind(port, kind, mutablePortKinds)
    ?? (isCodeHostPort(port) ? "code-host" : undefined)
    ?? (isTrackerPort(port) ? "tracker" : undefined)
    ?? (hasUnknownMutableMethod(port) ? "unknown" : undefined);
}

type MutablePortKind = "tracker" | "code-host" | "unknown";

/** Preserve the boot-validated writes if a plugin mutates its declaration later. */
function snapshotWorkflow(workflow: Workflow<never, never>): Workflow<never, never> {
  return Object.freeze({
    ...workflow,
    trackerWrites: Object.freeze([...(workflow.trackerWrites ?? [])]),
    codeHostWrites: Object.freeze([...(workflow.codeHostWrites ?? [])]),
  });
}

/** An opt-in dispatch method means this otherwise unknown port is a boundary. */
function acceptsActionMethod(port: object, method: string): boolean {
  const value = Reflect.get(port, method);
  return typeof value === "function" && (value as Record<symbol, unknown>)[Symbol.for("amykit.acceptsAction")] === true;
}

function isCodeHostPort(port: object): boolean {
  return [...CODE_HOST_READ_METHODS, ...Object.keys(CODE_HOST_WRITE_FOR_METHOD)]
    .some((method) => typeof Reflect.get(port, method) === "function");
}

function isTrackerPort(port: object): boolean {
  return Object.keys(TRACKER_WRITE_FOR_METHOD)
    .some((method) => typeof Reflect.get(port, method) === "function");
}

/** Detect an explicitly mutating alias method outside the two core contracts. */
function hasUnknownMutableMethod(port: object): boolean {
  for (let current: object | null = port; current && current !== Object.prototype; current = Object.getPrototypeOf(current)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(current, "mutate");
    if (typeof descriptor?.value === "function" || descriptor?.get !== undefined || descriptor?.set !== undefined) return true;
  }
  return false;
}

/** An action binding turns an otherwise ambiguous `get` alias into a mutable boundary. */
function isTrackerActionAlias(port: object | undefined): boolean {
  return Boolean(port && typeof Reflect.get(port, "get") === "function");
}

/**
 * The runtime the mounted workflow contributed, looked up by the workflow's
 * own name the way an engine looks it up.
 */
export function mountedRuntime(
  mounted: Mounted,
  workflow: Workflow<never, never>,
): WorkflowRuntime | undefined {
  return mounted.contributions.get(WORKFLOW_RUNTIME)?.get(workflow.name) as
    | WorkflowRuntime
    | undefined;
}

/**
 * The actions a mounted workflow declares: its runtime's keys, or none when
 * the runtime is missing or cannot be read.
 */
export function mountedActions(mounted: Mounted, workflow: Workflow<never, never>): string[] {
  try {
    const runtime = mountedRuntime(mounted, workflow);
    return runtime?.actions ? declaredActions(runtime) : [];
  } catch {
    return [];
  }
}

/**
 * What a mounted host cannot give the workflow it was asked to drive.
 *
 * This is where the price of an open action name gets paid: at boot, naming
 * the action, rather than halfway through a ticket.
 */
export function unmetNeeds(mounted: Mounted, workflow: Workflow<never, never>): string[] {
  const unmet: string[] = [];
  const actions = declaredOn(mounted, workflow, unmet);

  if (actions !== null) {
    const port = (kind: PortKind): object | undefined => mounted.ports.get(kind);
    for (const [action, implementation] of Object.entries(actions)) {
      const problem = unrunnable(action, implementation, port) ?? catalogued(mounted, action, implementation, workflow);
      if (problem) unmet.push(problem);
    }
    unmet.push(...unclaimedWrites(mounted, workflow, actions));
    unmet.push(...misboundWrites(mounted, actions));
    unmet.push(...unclassifiableActionBindings(mounted, actions));
  }


  return unmet;
}

/**
 * The declaration rule: a workflow's claimed tracker writes are the only
 * surface its runtime may reach. The claim is written by hand, never derived,
 * so a declared tracker-mutating action it does not claim is refused at boot,
 * naming the action and the capability, before any tracker call log records
 * a write.
 */
function unclaimedWrites(mounted: Mounted, workflow: Workflow<never, never>, actions: Readonly<Record<string, unknown>>): string[] {
  return [
    ...unclaimed(
      "tracker",
      workflow.trackerWrites ?? [],
      TRACKER_WRITE_CAPABILITIES,
      actions,
      (action, implementation) => writeFor(mounted, "tracker", action, implementation, trackerWritesFor, TRACKER_WRITE_FOR_METHOD),
      "trackerWrites",
    ),
    ...unclaimed(
      "code-host",
      workflow.codeHostWrites ?? [],
      CODE_HOST_WRITE_CAPABILITIES,
      actions,
      (action, implementation) => writeFor(mounted, "code-host", action, implementation, (name) => {
        const capability = codeHostWriteFor(name);
        return capability ? [capability] : [];
      }, CODE_HOST_WRITE_FOR_METHOD),
      "codeHostWrites",
    ),
  ];
}

function unclaimed(
  port: string,
  declarations: readonly string[],
  supported: readonly string[],
  actions: Readonly<Record<string, unknown>>,
  capabilitiesFor: (action: string, implementation: unknown) => readonly string[],
  field: string,
): string[] {
  const unmet: string[] = [];
  const claimed = new Set(declarations);
  for (const capability of claimed) {
    if (supported.includes(capability)) continue;
    unmet.push(
      `the workflow claims the ${port} write \`${capability}\`, which is not one a mounted ${port} could honour — ${describeCapabilities(supported)}`,
    );
  }
  for (const [action, implementation] of Object.entries(actions)) {
    for (const capability of capabilitiesFor(action, implementation)) {
      if (claimed.has(capability)) continue;
      unmet.push(
        `action \`${action}\` writes the ${port} (\`${capability}\`), ` +
          `but the workflow does not claim that capability — add \`${capability}\` to its \`${field}\``,
      );
    }
  }
  return unmet;
}

/** A bound action names its write by its actual port method; handlers use the core catalogue. */
function writeFor(
  mounted: Mounted,
  port: PortKind,
  action: string,
  implementation: unknown,
  coreWritesFor: (action: string) => readonly string[],
  writeForMethod: Readonly<Record<string, string>>,
): readonly string[] {
  const bound = declaredBinding(implementation);
  if (bound) {
    // A port binding is executable as written, even when its action name is a
    // core name. The method table, not that name or a consumer-facing alias,
    // identifies the declaration it needs.
    if (bindingPortKind(mounted, bound) !== port) return [];
    const capability = writeForMethod[bound.method];
    return capability ? [capability] : [];
  }
  return CORE_ACTIONS[action]?.port === port ? coreWritesFor(action) : [];
}

/** Resolve a binding by its mounted target, not by a method another port owns. */
function bindingPortKind(mounted: Mounted, binding: ActionSpec): MutablePortKind | undefined {
  if (binding.port === "tracker" || binding.port === "code-host") return binding.port;
  const adapter = mounted.ports.get(binding.port);
  if (!adapter) return undefined;
  for (const kind of ["tracker", "code-host"] as const) {
    if (mounted.ports.get(kind) === adapter) return kind;
  }
  if (TRACKER_WRITE_FOR_METHOD[binding.method]) return "tracker";
  if (CODE_HOST_WRITE_FOR_METHOD[binding.method]) return "code-host";
  return acceptsActionMethod(adapter, binding.method) ? "unknown" : undefined;
}

/** A known writer from one mutable contract may not be wired to the other. */
function misboundWrites(mounted: Mounted, actions: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = [];
  for (const [action, declared] of Object.entries(actions)) {
    const implementation = declaredBinding(declared);
    if (!implementation || !mounted.actions.has(action)) continue;
    const kind = bindingPortKind(mounted, implementation);
    const opposite = kind === "tracker"
      ? CODE_HOST_WRITE_FOR_METHOD[implementation.method]
      : kind === "code-host"
        ? TRACKER_WRITE_FOR_METHOD[implementation.method]
        : undefined;
    if (opposite) {
      problems.push(
        `action \`${action}\` binds the ${kind} port to \`${implementation.method}\`, ` +
          `a write only the ${kind === "tracker" ? "code-host" : "tracker"} contract defines`,
      );
    }
  }
  return problems;
}

/** Reject dispatched methods that cannot be represented by their core port view. */
function unclassifiableActionBindings(mounted: Mounted, actions: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = [];
  for (const [action, declared] of Object.entries(actions)) {
    const implementation = declaredBinding(declared);
    if (!implementation) continue;
    if (catalogued(mounted, action, implementation) !== null) continue;
    const kind = bindingPortKind(mounted, implementation);
    // A method belonging to the opposite contract receives the more precise
    // misboundWrites diagnostic below. Every other unknown method would be
    // hidden by the workflow's closed concrete-port view after boot.
    if (kind !== "unknown" && (kind === undefined || contractMethod(kind, implementation.method) || foreignWrite(kind, implementation.method))) continue;
    problems.push(
      `action \`${action}\` binds unrecognised mutable port \`${implementation.port}.${implementation.method}\`; ` +
      "give it a tracker or code-host contract method before a workflow may dispatch it",
    );
  }
  return problems;
}

function contractMethod(kind: Exclude<MutablePortKind, "unknown">, method: string): boolean {
  return kind === "tracker"
    ? TRACKER_READ_METHODS.has(method) || Boolean(TRACKER_WRITE_FOR_METHOD[method])
    : CODE_HOST_READ_METHODS.has(method) || Boolean(CODE_HOST_WRITE_FOR_METHOD[method]);
}

function foreignWrite(kind: Exclude<MutablePortKind, "unknown">, method: string): boolean {
  return kind === "tracker" ? Boolean(CODE_HOST_WRITE_FOR_METHOD[method]) : Boolean(TRACKER_WRITE_FOR_METHOD[method]);
}

function describeCapabilities(capabilities: readonly string[]): string {
  const names = capabilities.map((capability) => `\`${capability}\``);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/**
 * The runtime's action map, or `null` with the reason pushed when there is
 * none to read.
 *
 * A package still written against the old contract is named with its fix,
 * because a boot that refused it any other way would read as a missing port.
 */
function declaredOn(
  mounted: Mounted,
  workflow: Workflow<never, never>,
  unmet: string[],
): Readonly<Record<string, unknown>> | null {
  if (Object.hasOwn(workflow, "usesActions")) {
    unmet.push(
      `the workflow \`${workflow.name}\` still declares \`usesActions\`, which is now the keys of its runtime's \`actions\` — delete it and key each action there, beside what runs it`,
    );
  }

  const runtime = mountedRuntime(mounted, workflow);
  if (!runtime) {
    unmet.push(
      `the workflow \`${workflow.name}\` contributed no runtime to \`${WORKFLOW_RUNTIME}\`, so nothing can run its actions`,
    );
    return null;
  }

  let actions: unknown;
  try {
    actions = runtime.actions;
  } catch (error) {
    unmet.push(
      `the workflow \`${workflow.name}\`: its actions could not be read — ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }

  if (actions === null || typeof actions !== "object") {
    const legacy = typeof (runtime as { handlers?: unknown }).handlers === "function";
    unmet.push(
      legacy
        ? `the workflow \`${workflow.name}\` still has \`handlers()\`, which is now \`actions\`: one map whose keys are the actions it emits and whose values run them`
        : `the workflow \`${workflow.name}\` declares no \`actions\` on its runtime`,
    );
    return null;
  }
  return unmet.length > 0 ? null : (actions as Readonly<Record<string, unknown>>);
}

/**
 * Whether the catalogue agrees with how an action is implemented.
 *
 * A handler runs an action the catalogue names, because the catalogue is
 * what tells the budget which actions spend an agent and the tracker check
 * which ones write. A port and a method names its own port, so it may run an
 * action nobody catalogued — but not one the catalogue sends elsewhere.
 */
function catalogued(mounted: Mounted, action: string, implementation: unknown, workflow?: Workflow<never, never>): string | null {
  // A plugin's registered action first, then the workflow's own catalogue,
  // which carries every phase it calls: a called phase registers nothing.
  const spec = mounted.actions.get(action) ?? workflow?.catalogue?.[action];
  const bound = declaredBinding(implementation);
  if (bound) {
    if (!spec || spec.port === bound.port) return null;
    return `action \`${action}\` is wired to the \`${bound.port}\` port, but the catalogue runs it on \`${spec.port}\``;
  }
  if (!spec) return `action \`${action}\`: nothing defines it`;
  if (!mounted.ports.has(spec.port)) {
    return `action \`${action}\`: needs the \`${spec.port}\` port, which nothing mounted`;
  }
  return null;
}

/**
 * A mounted plugin's operations, put where an action finds them by id.
 *
 * The host does it rather than the plugin, so an operation is offered by
 * being declared: a plugin that forgot to contribute its own would have an
 * operation every door but the workflow's could reach. An id two mounted
 * plugins both declare is refused at boot, naming both.
 */
function offerOperations(plugin: Plugin, settings: Record<string, unknown>, host: HostServices, mounted: Mounted, problems: string[]): void {
  if (!plugin.operations?.length) return;
  for (const operation of plugin.operations) {
    problems.push(...operationSchemaRefusals(plugin.name, operation as unknown as DeclaredSchemaSide));
  }
  const offered = mounted.contributions.get(OPERATIONS_COLLECTION) ?? new Map<string, object>();
  mounted.contributions.set(OPERATIONS_COLLECTION, offered);
  const scope = { state: host.paths.profile ?? host.paths.state, home: host.paths.state, settings };
  for (const operation of plugin.operations) {
    const held = offered.get(operation.id) as MountedOperation | undefined;
    if (held) {
      problems.push(`the operation \`${operation.id}\` is declared by both ${held.owner} and ${plugin.name}; an id is owned once`);
      continue;
    }
    offered.set(operation.id, { owner: plugin.name, operation, scope } satisfies MountedOperation);
  }
}

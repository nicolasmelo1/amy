import { services, servicesDocument } from "@amykit/services";
import { operationFingerprint, type DeclaredOperation, type Operation } from "@amykit/core";
import type { Contribution } from "../plugin-commands.js";

/** What a contract says about one operation beside its schemas: which contract it is, and whether this profile may use it. */
export interface ContractScope {
  /** The profile whose mounted operations are usable; absent, every installed operation is. */
  readonly profile?: string;
}

/**
 * The install's whole contract as an OpenAPI document: amy's own services,
 * and every operation a plugin some profile mounts declares. A plugin's
 * operation is local-only unless it says otherwise, so installing one never
 * opens a route over TCP by surprise.
 *
 * Every operation carries the fingerprint a binding is written against, and a
 * profile's view marks what another profile mounts as present but unusable, so
 * a reader sees one projection of one contract rather than a second registry.
 *
 * Throws, naming what clashed, when the operations do not make one contract:
 * an id declared twice, or two operations taking one path and method.
 */
export function installContract(contributions: readonly Contribution[], scope: ContractScope = {}): Record<string, unknown> {
  const own: DeclaredOperation[] = [...services.operations.values()];
  const brought = contributions.flatMap((contribution) => contribution.operations as readonly Operation[]);
  return decorated(servicesDocument([...own, ...brought]), [...own, ...brought] as unknown as readonly Operation[], usableIn(contributions, scope.profile));
}

/** The operation ids the profile mounts, or undefined when the question is the whole install. */
function usableIn(contributions: readonly Contribution[], profile: string | undefined): ReadonlySet<string> | undefined {
  if (profile === undefined) return undefined;
  const mounted = contributions.filter((contribution) => contribution.profiles.some((one) => one.name === profile));
  return new Set(mounted.flatMap((contribution) => (contribution.operations as readonly Operation[]).map((operation) => operation.id)));
}

/** Adds the fingerprint and the usability mark to each operation the document already describes, in place of a second registry. */
function decorated(
  document: Record<string, unknown>,
  operations: readonly Operation[],
  usable: ReadonlySet<string> | undefined,
): Record<string, unknown> {
  const paths = (document.paths ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
  for (const operation of operations) {
    const described = paths[operation.http.path]?.[operation.http.method];
    if (!described) continue;
    if (!falsifier("omit_operation_fingerprint")) described["x-amy-fingerprint"] = operationFingerprint(operation);
    described["x-amy-usable"] = falsifier("mark_unmounted_operation_usable") || usable === undefined || usable.has(operation.id);
  }
  return document;
}

/** One named mutation, planted only when the proof gate asks for it. */
function falsifier(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
}

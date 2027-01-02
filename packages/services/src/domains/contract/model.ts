import { contractMarkFalsified, operationFingerprint, type Operation } from "@amykit/core";
import { services, servicesDocument } from "../../contract.js";
import type { ContractContribution, ContractScope } from "../../runtime.js";

/** One named mutation, planted only when the proof gate asks for it. */
function falsifier(name: string): boolean {
  return process.env.SF_FALSIFIER === name;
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
export function installContract(contributions: readonly ContractContribution[], scope: ContractScope = {}): Record<string, unknown> {
  const own = [...services.operations.values()] as unknown as readonly Operation[];
  const brought = contributions.flatMap((contribution) => contribution.operations);
  const all = [...own, ...brought];
  return decorated(
    servicesDocument([...own, ...brought] as unknown as Parameters<typeof servicesDocument>[0]),
    all,
    usableIn(own, all, contributions, scope.profile),
  );
}

/**
 * The operation ids a profile scope may use, or undefined when the question is
 * the whole install. A profile scope keeps usable:
 *
 * - amy's own built-in services: they ship with every profile and are not a
 *   plugin anyone mounts, so scoping to a profile never hides the contract's
 *   constant part;
 * - operations that declare `mount: false`: they read the install before a
 *   machine mounts (doctor, update, setup) and belong to no profile's mount;
 * - the operations of the plugins this profile mounts.
 *
 * Every other installed operation is still described in the document, with its
 * fingerprint, and marked unusable there.
 */
function usableIn(
  own: readonly Operation[],
  all: readonly Operation[],
  contributions: readonly ContractContribution[],
  profile: string | undefined,
): ReadonlySet<string> | undefined {
  if (profile === undefined) return undefined;
  const mounted = contributions
    .filter((contribution) => contribution.profiles.some((one) => one.name === profile))
    .flatMap((contribution) => contribution.operations.map((operation) => operation.id));
  // SF_FALSIFIER=hide_builtin_operations: amy's own services hidden in a profile scope.
  const builtIns = falsifier("hide_builtin_operations") ? [] : own.map((operation) => operation.id);
  // SF_FALSIFIER=hide_premount_operations: pre-mount operations hidden behind a profile's mount.
  const preMount = falsifier("hide_premount_operations")
    ? []
    : all.filter((operation) => operation.mount === false).map((operation) => operation.id);
  return new Set([...builtIns, ...preMount, ...mounted]);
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
    if (!contractMarkFalsified("omit_operation_fingerprint")) described["x-amy-fingerprint"] = operationFingerprint(operation);
    described["x-amy-usable"] = contractMarkFalsified("mark_unmounted_operation_usable") || usable === undefined || usable.has(operation.id);
  }
  return document;
}

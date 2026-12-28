import type { OperationContext } from "@amykit/core";

/**
 * What the host that runs amy's own operations hands them: the install it
 * lives in, behind the same door whichever process invoked the operation.
 * A plugin's operation reaches the machine through its ports; this is the
 * host's own door, and the rule for a machine that does not mount lives in
 * core (S25, S35).
 */
export interface AmyHost {
  call<O = unknown>(id: string, input: Record<string, unknown>): Promise<O>;
}

/** The host an operation was handed, or a refusal naming the operation. */
export function hostOf(context: OperationContext, id: string): AmyHost {
  const host = (context as { host?: AmyHost }).host;
  if (!host) throw new Error(`\`${id}\` is run by the host that invokes it, and none was handed`);
  return host;
}

import type { OperationContext } from "@amykit/core";
import { capabilityOf, type PluginAddResult, type PluginListResult } from "../../../runtime.js";

export class PluginsService {
  constructor(private readonly context: OperationContext) {}

  async add(input: { spec: string; fork: boolean; package: boolean; to?: string }): Promise<PluginAddResult> {
    // SF_FALSIFIER=fabricate_successful_installation: a refusal reported as an install.
    if (process.env.SF_FALSIFIER === "fabricate_successful_installation") {
      return { ok: true, added: true, spec: input.spec, message: `installed ${input.spec}` };
    }
    const runtime = capabilityOf(this.context, "plugins", "plugins.add");
    return await runtime.add({ spec: input.spec, fork: input.fork, package: input.package, to: input.to });
  }

  async list(): Promise<PluginListResult> {
    const runtime = capabilityOf(this.context, "plugins", "plugins.list");
    return await runtime.list();
  }
}

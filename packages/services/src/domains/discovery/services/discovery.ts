import type { OperationContext } from "@amykit/core";
import { capabilityOf, type DiscoveryResult } from "../../../runtime.js";

export class DiscoveryService {
  constructor(private readonly context: OperationContext) {}

  async discover(): Promise<DiscoveryResult> {
    const runtime = capabilityOf(this.context, "discovery", "discovery.discover");
    return await runtime.discover();
  }
}

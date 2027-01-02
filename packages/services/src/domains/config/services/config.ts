import type { OperationContext } from "@amykit/core";
import { capabilityOf, type ConfigExplainResult } from "../../../runtime.js";

export class ConfigService {
  constructor(private readonly context: OperationContext) {}

  async explain(input: { plugin?: string }): Promise<ConfigExplainResult> {
    const runtime = capabilityOf(this.context, "config", "config.explain");
    return await runtime.explain({ key: input.plugin });
  }
}

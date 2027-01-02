import type { OperationContext } from "@amykit/core";
import { capabilityOf, type DoctorResult, type UpdateResult } from "../../../runtime.js";

export class InstallService {
  constructor(private readonly context: OperationContext) {}

  async doctor(): Promise<DoctorResult> {
    const runtime = capabilityOf(this.context, "install", "install.doctor");
    return await runtime.doctor();
  }

  async update(input: { package?: string; check: boolean; repair: boolean }): Promise<UpdateResult> {
    const runtime = capabilityOf(this.context, "install", "install.update");
    return await runtime.update({ package: input.package, check: input.check, repair: input.repair });
  }
}

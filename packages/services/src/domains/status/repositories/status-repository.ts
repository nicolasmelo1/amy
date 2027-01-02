import type { OperationContext, StopSwitch } from "@amykit/core";

export class StatusRepository {
  constructor(private readonly context: OperationContext) {}

  async isPaused(): Promise<boolean> {
    const sw: StopSwitch | undefined = this.context.stopSwitch;
    if (!sw) return false;
    return await sw.isRequested();
  }
}

import type { OperationContext, StopSwitch } from "@amykit/core";

/** Reaches the injected handbrake (`StopSwitch`) without ever touching the filesystem. */
export class MachineRepository {
  constructor(private readonly context: OperationContext) {}

  private stopSwitch(): StopSwitch | undefined {
    return this.context.stopSwitch;
  }

  async isPaused(): Promise<boolean> {
    const sw = this.stopSwitch();
    if (!sw) return false;
    return await sw.isRequested();
  }

  async pause(reason: string): Promise<boolean> {
    const sw = this.stopSwitch();
    if (!sw) return false;
    await sw.request(reason);
    return true;
  }

  async resume(): Promise<boolean> {
    const sw = this.stopSwitch();
    if (!sw) return false;
    await sw.clear();
    return true;
  }
}

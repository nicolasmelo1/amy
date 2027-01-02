import type { OperationContext, StopSwitch } from "@amykit/core";

/** Reads the handbrake state for work execution without touching the filesystem. */
export class WorkRepository {
  constructor(private readonly ctx: OperationContext) {}

  async isPaused(): Promise<boolean> {
    const handbrake: StopSwitch | undefined = this.ctx.stopSwitch;
    return handbrake !== undefined ? await handbrake.isRequested() : false;
  }
}

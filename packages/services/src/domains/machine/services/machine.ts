import type { OperationContext } from "@amykit/core";
import { capabilityOf, type MachineStartResult, type MachineStopResult, type MountCheckResult } from "../../../runtime.js";
import { MachineRepository } from "../repositories/machine-repository.js";

export class MachineService {
  private readonly repository: MachineRepository;

  constructor(private readonly context: OperationContext) {
    this.repository = new MachineRepository(context);
  }

  async start(input: { every: string; detached: boolean }): Promise<MachineStartResult> {
    const runtime = capabilityOf(this.context, "machine", "machine.start");
    const started = await runtime.startDaemon({ foreground: !input.detached, every: input.every, detached: input.detached });
    const resumed = started.started ? await this.repository.resume() : false;
    return {
      started: started.started,
      resumed,
      ...(started.pid !== undefined ? { pid: started.pid } : {}),
      ...(started.profile !== undefined ? { profile: started.profile } : {}),
      ...(started.log !== undefined ? { log: started.log } : {}),
      message: started.message,
    };
  }

  async stop(input: { all: boolean }): Promise<MachineStopResult> {
    const paused = input.all ? await this.repository.pause("stopped by amy stop --all") : await this.repository.isPaused();
    const runtime = capabilityOf(this.context, "machine", "machine.stop");
    const stopped = await runtime.stopDaemon({ all: input.all });
    return {
      stopped: stopped.stopped,
      paused,
      ...(stopped.pid !== undefined ? { pid: stopped.pid } : {}),
      ...(stopped.profile !== undefined ? { profile: stopped.profile } : {}),
      message: stopped.message,
    };
  }

  async checkMount(input: { config?: string; all: boolean }): Promise<MountCheckResult> {
    const runtime = capabilityOf(this.context, "machine", "machine.mountCheck");
    return await runtime.checkMount({ profile: input.config, all: input.all });
  }
}

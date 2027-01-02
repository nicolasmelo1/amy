import type { OperationContext } from "@amykit/core";
import type { QueueListResult, QueuePruneResult, QueueRecoverResult } from "../../../runtime.js";
import { QueueRepository } from "../repositories/queue-repository.js";

export class QueueService {
  private readonly repository: QueueRepository;

  constructor(context: OperationContext) {
    this.repository = new QueueRepository(context);
  }

  async list(): Promise<QueueListResult> {
    return await this.repository.list();
  }

  async prune(input: { days?: string }): Promise<QueuePruneResult> {
    let days: number | undefined;
    if (input.days !== undefined) {
      const trimmed = input.days.trim();
      const parsed = trimmed === "" ? Number.NaN : Number(trimmed);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`invalid retention days: ${JSON.stringify(input.days)}; must be a non-negative finite number`);
      }
      days = parsed;
    }
    return await this.repository.prune(days);
  }

  async recover(): Promise<QueueRecoverResult> {
    return await this.repository.recover();
  }
}

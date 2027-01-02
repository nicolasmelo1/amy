import type { OperationContext, Queue } from "@amykit/core";
import {
  capabilityOf,
  type QueueListResult,
  type QueuePolicy,
  type QueuePruneResult,
  type QueueRecoverResult,
  type ServicesRuntime,
} from "../../../runtime.js";

const DEFAULT_RETENTION_DAYS = 30;
const DEFAULT_STALE_CLAIM_MS = 30 * 60 * 1000;

/**
 * Owns queue persistence and retention/recovery policy for both CLI and
 * headless adapters. Reaches the mounted `Queue` port or opens it through the
 * injected `queue` runtime capability — never prints and never fabricates results.
 */
export class QueueRepository {
  constructor(private readonly context: OperationContext) {}

  private async resolveQueue(operationId: string): Promise<Queue> {
    try {
      const mounted = this.context.port("Queue") as Queue | undefined;
      if (mounted) return mounted;
    } catch {
      // Not mounted on context.port("Queue"); open through typed runtime capability.
    }
    const runtime = capabilityOf(this.context, "queue", operationId);
    return await runtime.openQueue();
  }

  private async resolvePolicy(): Promise<QueuePolicy> {
    const runtime = (this.context.host as ServicesRuntime | undefined)?.queue;
    if (runtime) return await runtime.policy();
    return { retentionDays: DEFAULT_RETENTION_DAYS, staleClaimMs: DEFAULT_STALE_CLAIM_MS };
  }

  async list(): Promise<QueueListResult> {
    const queue = await this.resolveQueue("queue.list");
    const pending = await queue.pending();
    const items = pending.map((item) => `${item.id}:${item.workId}:${item.reason}`);
    return { items, count: items.length };
  }

  async prune(daysOverride?: number): Promise<QueuePruneResult> {
    const policy = await this.resolvePolicy();
    const days = daysOverride ?? policy.retentionDays;
    if (!Number.isFinite(days) || days < 0) {
      throw new Error(`invalid retention days: ${String(days)}; must be a non-negative finite number`);
    }
    const queue = await this.resolveQueue("queue.prune");
    const now = new Date();
    const pruned = await queue.prune(days, now);
    const runtime = (this.context.host as ServicesRuntime | undefined)?.queue;
    const retiredBriefs = !policy.isProjectProfile && runtime?.briefRetirement
      ? await runtime.briefRetirement.retire(days, now)
      : 0;
    return { pruned, retiredBriefs, days };
  }

  async recover(): Promise<QueueRecoverResult> {
    const queue = await this.resolveQueue("queue.recover");
    const policy = await this.resolvePolicy();
    const recovered = await queue.recover(policy.staleClaimMs, new Date());
    return { recovered: recovered.length, ids: recovered.map((item) => item.id) };
  }
}

import type { UsageReader, UsageResult, UsageWindow } from "@amykit/agent-kit";
import type { CommandRunner } from "@amykit/core";

export interface AntigravityUsageOptions {
  quotaGroup?: string;
  timeoutMs?: number;
}

interface AgyUsageBucket {
  id?: string;
  name?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
  disabled?: boolean;
}

interface AgyUsageGroup {
  name?: string;
  buckets?: AgyUsageBucket[];
}

interface AgyUsageEnvelope {
  command?: {
    data?: {
      groups?: AgyUsageGroup[];
    };
  };
}

const DEFAULT_USAGE_TIMEOUT_MS = 30_000;
const FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;

/** Reads account quota windows via `agy usage --json` without starting a turn. */
export class AntigravityUsageReader implements UsageReader {
  readonly label = "Antigravity";
  readonly #runner: CommandRunner;
  readonly #quotaGroup: string;
  readonly #timeoutMs: number;

  constructor(runner: CommandRunner, options: AntigravityUsageOptions = {}) {
    this.#runner = runner;
    this.#quotaGroup = options.quotaGroup ?? "Gemini Models";
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_USAGE_TIMEOUT_MS;
  }

  async read(): Promise<UsageResult> {
    try {
      const result = await this.#runner.run("agy", ["usage", "--json"], {
        timeoutMs: this.#timeoutMs,
      });
      if (!result.ok) {
        const message = result.stderr.trim() || result.stdout.trim() || "agy usage failed";
        return { unavailable: message };
      }
      const parsed = JSON.parse(result.stdout) as AgyUsageEnvelope;
      const groups = parsed.command?.data?.groups ?? [];
      const group =
        groups.find((g) => g.name?.toLowerCase() === this.#quotaGroup.toLowerCase()) ??
        groups[0];
      const windows = (group?.buckets ?? [])
        .map(normalizeBucket)
        .filter((w): w is UsageWindow => w !== undefined);
      return windows.length > 0
        ? { windows }
        : { unavailable: "Antigravity returned no account rate limits" };
    } catch (error) {
      return { unavailable: error instanceof Error ? error.message : String(error) };
    }
  }
}

function normalizeBucket(bucket: AgyUsageBucket): UsageWindow | undefined {
  if (bucket.disabled) return undefined;
  const remaining = bucket.remaining_fraction;
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return undefined;

  const usedPercent = Math.max(0, Math.min(100, (1 - remaining) * 100));
  const label = labelOf(bucket.window, bucket.id);
  const resetsAt = parseDate(bucket.reset_time);
  const durationMs = durationOf(label);
  const startsAt =
    resetsAt && durationMs ? new Date(resetsAt.valueOf() - durationMs) : undefined;

  return {
    label,
    usedPercent,
    ...(startsAt ? { startsAt: startsAt.toISOString() } : {}),
    ...(resetsAt ? { resetsAt: resetsAt.toISOString() } : {}),
  };
}

function labelOf(windowName: string | undefined, id: string | undefined): string {
  const key = (windowName ?? id ?? "").toLowerCase();
  if (key.includes("5h")) return "five-hour";
  if (key.includes("week")) return "weekly";
  return windowName ?? id ?? "quota";
}

function durationOf(label: string): number | undefined {
  if (label === "five-hour") return FIVE_HOUR_MS;
  if (label === "weekly") return WEEKLY_MS;
  return undefined;
}

function parseDate(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  return Number.isNaN(date.valueOf()) ? undefined : date;
}

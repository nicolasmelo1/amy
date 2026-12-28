#!/usr/bin/env npx tsx
/**
 * Runs a deterministic shard of the `e2e` script defined in package.json.
 *
 * Usage:
 *   npx tsx scripts/run-e2e-shard.ts --shard 1/6
 *
 * package.json's `scripts.e2e` remains the single source of truth so any new
 * scenario added there is automatically picked up by CI shards.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function parseShardArg(argv: string[]): { shard: number; total: number } {
  const idx = argv.indexOf("--shard");
  const raw = idx >= 0 ? argv[idx + 1] : undefined;
  if (!raw || !/^\d+\/\d+$/.test(raw)) {
    throw new Error("Expected --shard <index>/<total> (e.g. --shard 1/6)");
  }
  const [shardStr, totalStr] = raw.split("/");
  const shard = Number(shardStr);
  const total = Number(totalStr);
  if (!Number.isInteger(shard) || !Number.isInteger(total) || total < 1 || shard < 1 || shard > total) {
    throw new Error(`Invalid shard specification: ${raw}`);
  }
  return { shard, total };
}

function main(): void {
  const { shard, total } = parseShardArg(process.argv.slice(2));
  const pkgPath = resolve(process.cwd(), "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: { e2e?: string } };
  const e2eScript = pkg.scripts?.e2e;
  if (!e2eScript) {
    throw new Error("package.json has no scripts.e2e entry");
  }

  const scenarios = e2eScript
    .split("&&")
    .map((s) => s.trim())
    .filter(Boolean);

  const selected = scenarios.filter((_, index) => index % total === shard - 1);
  console.log(
    `[e2e shard ${shard}/${total}] Running ${selected.length} of ${scenarios.length} scenarios`,
  );

  for (let i = 0; i < selected.length; i++) {
    const cmd = selected[i]!;
    const start = Date.now();
    console.log(`\n[e2e shard ${shard}/${total}] (${i + 1}/${selected.length}) ${cmd}`);
    const res = spawnSync("sh", ["-c", cmd], { stdio: "inherit" });
    const elapsedSec = ((Date.now() - start) / 1000).toFixed(1);
    if (res.status !== 0) {
      console.error(
        `[e2e shard ${shard}/${total}] FAILED (${elapsedSec}s): ${cmd} (exit ${res.status ?? "signal"})`,
      );
      process.exit(res.status ?? 1);
    }
    console.log(`[e2e shard ${shard}/${total}] PASSED (${elapsedSec}s): ${cmd}`);
  }
}

main();

#!/usr/bin/env npx tsx
/**
 * Runs the end-to-end evidence scenarios, optionally sharded across CI runners.
 *
 * Usage:
 *   npm run e2e                    # run all scenarios (shard 1/1)
 *   npm run e2e -- --shard 1/6     # run shard 1 of 6
 */
import { spawnSync } from "node:child_process";

const SCENARIOS = [
  "./.software-factory/evidence/plugin-file-queue-scenario.sh",
  "./.software-factory/evidence/the-event-log-can-be-watched-scenario.sh",
  "./.software-factory/evidence/plugin-agent-relay-scenario.sh",
  "./.software-factory/evidence/plugin-serial-engine-scenario.sh",
  "./.software-factory/evidence/installed-binary-scenario.sh",
  "./.software-factory/evidence/installed-plugins-scenario.sh",
  "./.software-factory/evidence/ticket-to-qa-scenario.sh",
  "./.software-factory/evidence/plugin-next-steps-scenario.sh",
  "./.software-factory/evidence/plugin-telegram-scenario.sh",
  "./.software-factory/evidence/note-to-plan-scenario.sh",
  "./.software-factory/evidence/errand-scenario.sh",
  "./.software-factory/evidence/feature-grooming-scenario.sh",
  "./.software-factory/evidence/workflow-new-scenario.sh",
  "./.software-factory/evidence/bare-install-scenario.sh",
  "./.software-factory/evidence/amy-add-remove-scenario.sh",
  "./.software-factory/evidence/amy-update-scenario.sh",
  "./.software-factory/evidence/a-plugin-of-your-own-scenario.sh",
  "./.software-factory/evidence/project-phases-scenario.sh",
  "./.software-factory/evidence/ui-frame-scenario.sh",
  "./.software-factory/evidence/a-brief-is-groomed-through-amy-scenario.sh",
  "./.software-factory/evidence/amy-answers-in-the-chat-scenario.sh",
] as const;

function parseShardArg(argv: string[]): { shard: number; total: number } {
  const idx = argv.indexOf("--shard");
  if (idx < 0) {
    return { shard: 1, total: 1 };
  }
  const raw = argv[idx + 1];
  if (!raw || !/^\d+\/\d+$/.test(raw)) {
    throw new Error("Expected --shard <index>/<total> (e.g. --shard 1/6)");
  }
  const [shardStr, totalStr] = raw.split("/");
  const shard = Number(shardStr);
  const total = Number(totalStr);
  if (
    !Number.isInteger(shard) ||
    !Number.isInteger(total) ||
    total < 1 ||
    shard < 1 ||
    shard > total
  ) {
    throw new Error(`Invalid shard specification: ${raw}`);
  }
  return { shard, total };
}

function main(): void {
  const { shard, total } = parseShardArg(process.argv.slice(2));
  const selected = SCENARIOS.filter((_, index) => index % total === shard - 1);
  console.log(
    `[e2e shard ${shard}/${total}] Running ${selected.length} of ${SCENARIOS.length} scenarios`,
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

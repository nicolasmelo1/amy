import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { invoke, operationContext } from "@amykit/core";
import { FileQueue } from "@amykit/plugin-file-queue";
import { services, type ServicesRuntime } from "@amykit/services";
import { describe, expect, it } from "vitest";

const CLI = path.resolve(import.meta.dirname, "../dist/index.js");

function makeHome(): { home: string; queueDir: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-queue-parity-"));
  const queueDir = path.join(home, "errand", "queue");
  fs.mkdirSync(queueDir, { recursive: true });
  fs.writeFileSync(
    path.join(home, "config.yaml"),
    [
      "retentionDays: 30",
      "staleClaimMs: 1000",
      "workflows:",
      "  errand:",
      '    workflow: "@amykit/workflow-errand"',
      "",
    ].join("\n"),
    "utf8",
  );
  return { home, queueDir };
}

function seedQueue(queueDir: string): void {
  const q = new FileQueue(queueDir);
  const now = new Date();
  const old = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  // 1 pending item
  q.enqueue({ workId: "PROJ-1", reason: "discovered" }, now);
  // 2 stale claimed items
  q.enqueue({ workId: "PROJ-2", reason: "retry" }, old);
  q.enqueue({ workId: "PROJ-3", reason: "retry" }, old);
  const c1 = q.claim(old);
  const c2 = q.claim(old);
  if (c1 && c2) {
    // Backdate claimed files so recover(1000, now) picks up both
    for (const sub of ["running", "processing", "in-progress", "active", "claimed"]) {
      const dir = path.join(queueDir, sub);
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        const full = path.join(dir, file);
        fs.utimesSync(full, old, old);
      }
    }
  }
}

function runCli(home: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, AMY_HOME: home },
    encoding: "utf8",
  });
  return { status: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

describe("queue vertical slice parity (CLI executable vs headless invoke)", () => {
  it("produces identical non-empty results for list, recover, and prune", async () => {
    const cliEnv = makeHome();
    const headlessEnv = makeHome();
    try {
      seedQueue(cliEnv.queueDir);
      seedQueue(headlessEnv.queueDir);

      const runtime: ServicesRuntime = {
        queue: {
          openQueue: async () => new FileQueue(headlessEnv.queueDir),
          policy: async () => ({ retentionDays: 30, staleClaimMs: 1000 }),
        },
      };

      // 1. queue.list
      const cliList = runCli(cliEnv.home, ["queue", "--json"]);
      expect({ status: cliList.status, stderr: cliList.stderr }).toEqual({ status: 0, stderr: "" });
      const cliListOut = JSON.parse(cliList.stdout) as { count: number; items: string[] };

      const listOp = services.operations.get("queue.list")!;
      const headlessList = await invoke(services, "queue.list", {}, operationContext(listOp, {}, undefined, { host: runtime }));
      expect(headlessList.kind).toBe("output");
      const headlessListOut = headlessList.kind === "output" ? (headlessList.output as { count: number; items: string[] }) : undefined;

      expect(cliListOut.count).toBe(1);
      expect(headlessListOut?.count).toBe(1);
      expect(cliListOut.items[0]).toContain("PROJ-1");
      expect(headlessListOut?.items[0]).toContain("PROJ-1");

      // 2. queue.recover — recovers 2 stale claimed items, never fabricated 0
      const cliRecover = runCli(cliEnv.home, ["queue", "recover", "--json"]);
      expect(cliRecover.status).toBe(0);
      const cliRecoverOut = JSON.parse(cliRecover.stdout) as { recovered: number; ids: string[] };

      const recoverOp = services.operations.get("queue.recover")!;
      const headlessRecover = await invoke(services, "queue.recover", {}, operationContext(recoverOp, {}, undefined, { host: runtime }));
      expect(headlessRecover.kind).toBe("output");
      const headlessRecoverOut = headlessRecover.kind === "output" ? (headlessRecover.output as { recovered: number; ids: string[] }) : undefined;

      expect(cliRecoverOut.recovered).toBe(2);
      expect(cliRecoverOut.ids).toHaveLength(2);
      expect(headlessRecoverOut?.recovered).toBe(2);
      expect(headlessRecoverOut?.ids).toHaveLength(2);

      // 3. queue.prune — real policy and structured result
      const cliPrune = runCli(cliEnv.home, ["queue", "prune", "--days", "7", "--json"]);
      expect(cliPrune.status).toBe(0);
      const cliPruneOut = JSON.parse(cliPrune.stdout) as { pruned: number; retiredBriefs: number; days: number };

      const pruneOp = services.operations.get("queue.prune")!;
      const headlessPrune = await invoke(services, "queue.prune", { days: "7" }, operationContext(pruneOp, {}, undefined, { host: runtime }));
      expect(headlessPrune.kind).toBe("output");
      const headlessPruneOut = headlessPrune.kind === "output" ? (headlessPrune.output as { pruned: number; retiredBriefs: number; days: number }) : undefined;

      expect(cliPruneOut).toEqual({ pruned: 0, retiredBriefs: 0, days: 7 });
      expect(headlessPruneOut).toEqual({ pruned: 0, retiredBriefs: 0, days: 7 });
    } finally {
      fs.rmSync(cliEnv.home, { recursive: true, force: true });
      fs.rmSync(headlessEnv.home, { recursive: true, force: true });
    }
  });

  it("prunes expired completed items, protects non-expired items and briefs, and refuses invalid/negative retention before any mutation", async () => {
    const cliEnv = makeHome();
    const headlessEnv = makeHome();
    try {
      const now = new Date();
      const old = new Date(now.getTime() - 10 * 86_400_000);
      const recent = new Date(now.getTime() - 1 * 86_400_000);

      for (const queueDir of [cliEnv.queueDir, headlessEnv.queueDir]) {
        const q = new FileQueue(queueDir);
        const a = q.enqueue({ workId: "OLD-1", reason: "done" }, old);
        const b = q.enqueue({ workId: "NEW-1", reason: "done" }, recent);
        const claimedA = q.claim(old);
        if (claimedA) q.complete(claimedA);
        const claimedB = q.claim(recent);
        if (claimedB) q.complete(claimedB);
        expect(a.id).toBeTruthy();
        expect(b.id).toBeTruthy();
        const completedDir = path.join(queueDir, "done");
        for (const file of fs.readdirSync(completedDir)) {
          const full = path.join(completedDir, file);
          const text = fs.readFileSync(full, "utf8");
          if (text.includes("OLD-1")) fs.utimesSync(full, old, old);
          else fs.utimesSync(full, recent, recent);
        }
      }

      let retiredCalls = 0;
      const runtime: ServicesRuntime = {
        queue: {
          openQueue: async () => new FileQueue(headlessEnv.queueDir),
          policy: async () => ({ retentionDays: 30, staleClaimMs: 1000 }),
          briefRetirement: {
            retire: async () => {
              retiredCalls += 1;
              // 1 retired terminal brief; active briefs remain protected
              return 1;
            },
          },
        },
      };

      const pruneOp = services.operations.get("queue.prune")!;

      // Invalid & negative retention values must be refused before any mutation
      for (const bad of ["-5", "abc", ""]) {
        const cliBad = runCli(cliEnv.home, ["queue", "prune", "--days", bad, "--json"]);
        expect(cliBad.status).not.toBe(0);
        const headlessBad = await invoke(services, "queue.prune", { days: bad }, operationContext(pruneOp, {}, undefined, { host: runtime }));
        expect(headlessBad.kind).toBe("refused");
      }
      expect(retiredCalls).toBe(0);
      expect(fs.readdirSync(path.join(cliEnv.queueDir, "done"))).toHaveLength(2);
      expect(fs.readdirSync(path.join(headlessEnv.queueDir, "done"))).toHaveLength(2);

      // Valid retention=5 deletes only OLD-1, keeps NEW-1 on disk
      const cliPrune = runCli(cliEnv.home, ["queue", "prune", "--days", "5", "--json"]);
      expect({ status: cliPrune.status, stderr: cliPrune.stderr }).toEqual({ status: 0, stderr: "" });
      const cliPruneOut = JSON.parse(cliPrune.stdout) as { pruned: number; retiredBriefs: number; days: number };
      expect(cliPruneOut).toEqual({ pruned: 1, retiredBriefs: 0, days: 5 });
      expect(fs.readdirSync(path.join(cliEnv.queueDir, "done"))).toHaveLength(1);

      const headlessPrune = await invoke(services, "queue.prune", { days: "5" }, operationContext(pruneOp, {}, undefined, { host: runtime }));
      expect(headlessPrune.kind).toBe("output");
      expect(headlessPrune.kind === "output" ? headlessPrune.output : undefined).toEqual({ pruned: 1, retiredBriefs: 1, days: 5 });
      expect(retiredCalls).toBe(1);
      expect(fs.readdirSync(path.join(headlessEnv.queueDir, "done"))).toHaveLength(1);
    } finally {
      fs.rmSync(cliEnv.home, { recursive: true, force: true });
      fs.rmSync(headlessEnv.home, { recursive: true, force: true });
    }
  });
});

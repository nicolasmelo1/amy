import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineContract, defineOperation, invoke, operationContext } from "@amykit/core";
import { services, type ServicesRuntime } from "@amykit/services";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.setConfig({ testTimeout: 30_000 });

const CLI = path.resolve(import.meta.dirname, "../dist/index.js");

function makeHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-domains-parity-"));
  fs.writeFileSync(
    path.join(home, "config.yaml"),
    [
      "retentionDays: 30",
      "workflows:",
      "  errand:",
      '    workflow: "@amykit/workflow-errand"',
      "",
    ].join("\n"),
    "utf8",
  );
  return home;
}

function runCli(home: string, args: string[]): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, AMY_HOME: home, AMY_SUPERVISOR: "none", AMY_PROJECT_ENV: "" },
    encoding: "utf8",
  });
  return { status: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

describe("domain vertical slice parity (CLI executable vs headless invoke)", () => {
  it("status --json emits exactly one valid JSON document with real snapshot fields", () => {
    const home = makeHome();
    try {
      const res = runCli(home, ["status", "--json"]);
      expect({ status: res.status, stderr: res.stderr }).toEqual({ status: 0, stderr: "" });
      // One document and nothing after it: a second would parse neither.
      let parsed: Record<string, unknown> | undefined;
      try {
        parsed = JSON.parse(res.stdout) as Record<string, unknown>;
      } catch {
        parsed = undefined;
      }
      expect(parsed).toBeDefined();
      expect(parsed!.profile).toBe("errand");
      expect(parsed!.home).toBe(home);
      expect(parsed!.active).toBe(0);
      expect(parsed!.queued).toBe(0);
      expect(typeof parsed!.summary).toBe("string");
      expect(parsed!.summary).not.toBe("status");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("budget --json emits one valid JSON document with real budget calculation", () => {
    const home = makeHome();
    try {
      const res = runCli(home, ["budget", "--json"]);
      expect({ status: res.status, stderr: res.stderr }).toEqual({ status: 0, stderr: "" });
      let parsed: { spent: number; records: number; allowed: boolean; report: string } | undefined;
      try {
        parsed = JSON.parse(res.stdout) as { spent: number; records: number; allowed: boolean; report: string };
      } catch {
        parsed = undefined;
      }
      expect(parsed).toBeDefined();
      expect(parsed!.spent).toBe(0);
      expect(parsed!.records).toBe(0);
      expect(parsed!.allowed).toBe(true);
      expect(typeof parsed!.report).toBe("string");
      expect(parsed!.report).toContain("new work: allowed");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("workflows.list and plugins.list return real non-empty collections", async () => {
    const home = makeHome();
    try {
      const wfRes = runCli(home, ["workflow", "list", "--json"]);
      expect({ status: wfRes.status, stderr: wfRes.stderr }).toEqual({ status: 0, stderr: "" });
      const wfOut = JSON.parse(wfRes.stdout) as { workflows: string[] };
      expect(wfOut.workflows).toEqual(["errand"]);

      const plRes = runCli(home, ["plugin", "list", "--json"]);
      expect({ status: plRes.status, stderr: plRes.stderr }).toEqual({ status: 0, stderr: "" });
      const plOut = JSON.parse(plRes.stdout) as { plugins: string[] };
      expect(plOut.plugins).toContain("@amykit/workflow-errand");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("skills.install writes real files to --dir and reports actual written count and targets", () => {
    const home = makeHome();
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), "amy-skills-target-"));
    try {
      const res = runCli(home, ["skills", "--dir", targetDir, "--json"]);
      expect({ status: res.status, stderr: res.stderr }).toEqual({ status: 0, stderr: "" });
      const parsed = JSON.parse(res.stdout) as { written: number; targets: string[] };
      expect(parsed.written).toBeGreaterThan(0);
      expect(parsed.targets).toContain(targetDir);
      expect(fs.readdirSync(targetDir).length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  });

  it("preserves error details through invoke() when an operation throws", async () => {
    const op = defineOperation({
      id: "test.boom",
      domain: "test",
      summary: "throws with details",
      description: "throws an error with code and cause",
      input: z.object({}),
      output: z.object({ ok: z.boolean().describe("ok") }),
      errors: {},
      writes: [],
      mount: false,
      localOnly: false,
      http: { method: "post", path: "/v1/test/boom" },
      examples: [{ summary: "ok", input: {}, output: { ok: true } }],
      async handler() {
        const err = new Error("something broke", { cause: new Error("root cause") }) as Error & { code?: string };
        err.code = "E_BROKEN";
        throw err;
      },
    });
    const res = await invoke(defineContract([op]), "test.boom", {}, operationContext(op, {}));
    expect(res.kind).toBe("internal");
    if (res.kind === "internal") {
      expect(res.error.details).toMatchObject({ code: "E_BROKEN", cause: "root cause" });
    }
  });

  it("headless StatusService computes real status from readSnapshot without CLI and preserves full schema fields", async () => {
    const runtime: ServicesRuntime = {
      status: {
        readSnapshot: async () => ({
          at: "2026-01-01T00:00:00.000Z",
          home: "/tmp/amy",
          profile: "errand",
          workflow: "@amykit/workflow-errand",
          mounted: true,
          problems: [],
          states: ["OPEN", "DONE"],
          waitingStates: [],
          terminalStates: ["DONE"],
          records: [{ id: "T-1", state: "OPEN", finished: false }],
          queue: { due: 1, pending: 2, running: 1, finished: 3 },
          phases: [{ name: "build", count: 1 }],
          loop: { pid: 4242, workflow: "errand", startedAt: "2026-01-01T00:00:00.000Z" },
          pauseReason: null,
          notes: 2,
          needsInput: 1,
          usage: [{ subscription: "claude", result: { windows: [{ label: "5h", usedPercent: 12 }] } }],
        }),
      },
    };
    const op = services.operations.get("status.read")!;
    const res = await invoke(services, "status.read", { all: false }, operationContext(op, {}, undefined, { host: runtime }));
    expect(res.kind).toBe("output");
    if (res.kind === "output") {
      expect(res.output).toMatchObject({
        running: true,
        paused: false,
        pid: 4242,
        profile: "errand",
        active: 1,
        queued: 3,
        records: [{ id: "T-1", state: "OPEN", finished: false }],
        queue: { due: 1, pending: 2, running: 1, finished: 3 },
        phases: [{ name: "build", count: 1 }],
        loop: { pid: 4242, workflow: "errand", startedAt: "2026-01-01T00:00:00.000Z" },
        usage: [{ subscription: "claude", result: { windows: [{ label: "5h", usedPercent: 12 }] } }],
      });
    }
  });

  it("headless budget.read computes ceiling, spent, and remaining within the same window and preserves windows and usage", async () => {
    const now = new Date("2026-01-15T12:00:00.000Z");
    const runtime: ServicesRuntime = {
      status: {
        readBudgetSource: async () => ({
          rawBudget: { perFiveHours: { costUsd: 10 }, perWeek: { costUsd: 50 } },
          clock: () => now,
          events: () => [
            // Inside 5-hour window: $3
            { at: "2026-01-15T11:30:00.000Z", kind: "agent.run", detail: { tokens: { input: 600, output: 400 }, costUsd: 3, costSource: "reported" } },
            // Outside 5-hour window, inside 7-day window: $20
            { at: "2026-01-14T02:00:00.000Z", kind: "agent.run", detail: { tokens: { input: 3000, output: 2000 }, costUsd: 20, costSource: "reported" } },
          ],
          usage: async () => [{ subscription: "codex", result: { windows: [{ label: "daily", usedPercent: 25 }] } }],
        }),
      },
    };
    const op = services.operations.get("budget.read")!;
    const res = await invoke(services, "budget.read", {}, operationContext(op, {}, undefined, { host: runtime }));
    expect(res.kind).toBe("output");
    if (res.kind === "output") {
      const out = res.output as Record<string, unknown>;
      // Ceiling ($10), spent ($3), and remaining ($7) must all come from the same (hourly) window,
      // not mixing hourly ceiling ($10) with daily/monthly spend ($23).
      expect(out.ceiling).toBe(10);
      expect(out.spent).toBe(3);
      expect(out.remaining).toBe(7);
      expect(Array.isArray(out.windows)).toBe(true);
      expect((out.windows as unknown[]).length).toBeGreaterThan(0);
      expect(out.usage).toEqual([{ subscription: "codex", result: { windows: [{ label: "daily", usedPercent: 25 }] } }]);
    }
  });

  it("workflows.check preserves diagnostics and composition on pass and returns declared error on failure", async () => {
    const op = services.operations.get("workflows.check")!;
    const passRuntime: ServicesRuntime = {
      workflows: {
        create: async () => { throw new Error("unused"); },
        add: async () => { throw new Error("unused"); },
        patch: async () => { throw new Error("unused"); },
        list: async () => ({ workflows: [] }),
        check: async () => ({
          name: "errand",
          mode: "compose",
          ok: true,
          problems: [],
          summary: "errand composition passed",
          status: "passed",
          diagnostics: [{ code: "INFO", message: "all bindings matched" }],
          composition: { status: "passed", bindings: 2 },
        }),
      },
    };
    const passed = await invoke(services, "workflows.check", { name: "errand", mode: "compose" }, operationContext(op, {}, undefined, { host: passRuntime }));
    expect(passed.kind).toBe("output");
    if (passed.kind === "output") {
      expect(passed.output).toMatchObject({
        ok: true,
        status: "passed",
        diagnostics: [{ code: "INFO", message: "all bindings matched" }],
        composition: { status: "passed", bindings: 2 },
      });
    }

    const failRuntime: ServicesRuntime = {
      workflows: {
        ...passRuntime.workflows!,
        check: async () => ({
          name: "errand",
          mode: "compose",
          ok: false,
          problems: ["missing port binding"],
          summary: "errand composition failed",
          status: "failed",
          diagnostics: [{ code: "E_BIND", message: "missing port binding" }],
          composition: { status: "failed" },
        }),
      },
    };
    const failed = await invoke(services, "workflows.check", { name: "errand", mode: "compose" }, operationContext(op, {}, undefined, { host: failRuntime }));
    expect(failed.kind).toBe("error");
    if (failed.kind === "error") {
      expect(failed.error.code).toBe("workflows.check_failed");
      expect(failed.error.message).toContain("missing port binding");
      expect(failed.error.details).toMatchObject({ ok: false, status: "failed" });
    }
  });

  it("machine.mountCheck, install.update, and plugins.add return declared errors on failure and exit non-zero via CLI", async () => {
    const mountOp = services.operations.get("machine.mountCheck")!;
    const mountRes = await invoke(
      services,
      "machine.mountCheck",
      { all: false },
      operationContext(mountOp, {}, undefined, {
        host: {
          machine: {
            startDaemon: async () => { throw new Error("unused"); },
            stopDaemon: async () => { throw new Error("unused"); },
            checkMount: async () => ({ ok: false, problems: ["errand: missing plugin"] }),
          },
        } satisfies ServicesRuntime,
      }),
    );
    expect(mountRes.kind).toBe("error");
    if (mountRes.kind === "error") {
      expect(mountRes.error.code).toBe("machine.mount_failed");
    }

    const updateOp = services.operations.get("install.update")!;
    const updateRes = await invoke(
      services,
      "install.update",
      { check: false, repair: false },
      operationContext(updateOp, {}, undefined, {
        host: {
          install: {
            doctor: async () => ({ ok: true, findings: [] }),
            update: async () => ({ ok: false, updated: false, message: "update exited with 1" }),
          },
        } satisfies ServicesRuntime,
      }),
    );
    expect(updateRes.kind).toBe("error");
    if (updateRes.kind === "error") {
      expect(updateRes.error.code).toBe("install.update_failed");
    }

    const pluginOp = services.operations.get("plugins.add")!;
    const pluginRes = await invoke(
      services,
      "plugins.add",
      { spec: "bad-plugin", fork: false, package: false },
      operationContext(pluginOp, {}, undefined, {
        host: {
          plugins: {
            list: async () => ({ plugins: [] }),
            add: async () => ({ ok: false, added: false, spec: "bad-plugin", message: "refused: invalid package" }),
          },
        } satisfies ServicesRuntime,
      }),
    );
    expect(pluginRes.kind).toBe("error");
    if (pluginRes.kind === "error") {
      expect(pluginRes.error.code).toBe("plugins.add_failed");
      expect(pluginRes.error.details).toMatchObject({ added: false });
    }

    // Verify CLI executable exits non-zero when mount-check fails
    const badHome = fs.mkdtempSync(path.join(os.tmpdir(), "amy-mount-fail-"));
    try {
      fs.writeFileSync(
        path.join(badHome, "config.yaml"),
        "workflows:\n  broken:\n    workflow: \"@amykit/nonexistent-workflow-xyz\"\n",
        "utf8",
      );
      const cliRes = runCli(badHome, ["mount-check"]);
      expect(cliRes.status).not.toBe(0);
    } finally {
      fs.rmSync(badHome, { recursive: true, force: true });
    }
  });

  it("setup --json emits exactly one JSON document on stdout for a successful walk, with no human text before it", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-setup-json-"));
    try {
      const res = runCli(home, ["setup", "--harness", "claude", "--workflow", "none", "--channels", "", "--json"]);
      expect({ status: res.status, stderr: res.stderr }).toEqual({ status: 0, stderr: "" });
      let parsed: unknown;
      try {
        parsed = JSON.parse(res.stdout);
      } catch {
        parsed = undefined;
      }
      expect(parsed).toEqual({ started: true });
      expect(res.stdout.trim().startsWith("{")).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("setup --json document stays the only stdout on stopped and failed walks", () => {
    const stoppedHome = fs.mkdtempSync(path.join(os.tmpdir(), "amy-setup-json-"));
    try {
      const stopped = runCli(stoppedHome, ["setup", "--harness", "nope", "--json"]);
      expect({ status: stopped.status, stderr: stopped.stderr }).toEqual({ status: 1, stderr: "" });
      let parsed: unknown;
      try {
        parsed = JSON.parse(stopped.stdout);
      } catch {
        parsed = undefined;
      }
      expect(parsed).toEqual({ started: false });
      expect(stopped.stdout.trim().startsWith("{")).toBe(true);
    } finally {
      fs.rmSync(stoppedHome, { recursive: true, force: true });
    }

    const failedHome = fs.mkdtempSync(path.join(os.tmpdir(), "amy-setup-json-"));
    try {
      // A file where the walk needs its log directory: runSetupWalk throws, the host answers failed start.
      fs.writeFileSync(path.join(failedHome, "log"), "not a directory", "utf8");
      const failed = runCli(failedHome, ["setup", "--harness", "claude", "--workflow", "none", "--channels", "", "--json"]);
      expect({ status: failed.status, stderr: failed.stderr }).toEqual({ status: 1, stderr: "" });
      let parsed: unknown;
      try {
        parsed = JSON.parse(failed.stdout);
      } catch {
        parsed = undefined;
      }
      expect(parsed).toEqual({ started: false });
      expect(failed.stdout.trim().startsWith("{")).toBe(true);
    } finally {
      fs.rmSync(failedHome, { recursive: true, force: true });
    }
  });

  it("document: setup keeps human-readable output when --json is absent", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "amy-setup-human-"));
    try {
      const ok = runCli(home, ["setup", "--harness", "claude", "--workflow", "none", "--channels", ""]);
      expect({ status: ok.status, stderr: ok.stderr }).toEqual({ status: 0, stderr: "" });
      expect(ok.stdout).toContain("amy is set up.");
      expect(ok.stdout).not.toContain('"started"');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
    const stoppedHome = fs.mkdtempSync(path.join(os.tmpdir(), "amy-setup-human-"));
    try {
      const stopped = runCli(stoppedHome, ["setup", "--harness", "nope"]);
      expect(stopped.status).toBe(1);
      expect(stopped.stdout).toContain("amy setup stopped");
    } finally {
      fs.rmSync(stoppedHome, { recursive: true, force: true });
    }
  });
});

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineOperation, mount, operationFingerprint } from "@amykit/core";
import { plugin as browser } from "@amykit/plugin-agent-browser";
import { bindings, steps } from "../src/index.js";

const HOST = {
  runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
  now: () => new Date("2026-12-04T12:00:00.000Z"),
  paths: { state: "/state" },
};

/** The operation as it is today, replaced by one whose output schema changed. */
const changed = defineOperation({
  id: "browser.diff-screenshot",
  domain: "browser",
  summary: "Compare the page's pixels with a baseline image",
  description: "A changed output: the mismatch is now text, not a number. Changes nothing.",
  input: z.object({
    baseline: z.string().describe("the baseline image"),
    threshold: z.number().describe("the colour distance two pixels may differ by"),
  }),
  output: z.object({
    sizeMismatch: z.boolean().describe("sizes differ"),
    mismatch: z.string().describe("the mismatch, as text"),
  }),
  writes: [],
  http: { method: "post", path: "/browser/diff-screenshot" },
  examples: [],
  async handler() {
    return { sizeMismatch: false, mismatch: "0.00%" };
  },
});

describe("the binding names the contract it was written against", () => {
  it("keeps its authored fingerprint when the imported operation changes schema, and the mount refuses the change", async () => {
    vi.resetModules();
    vi.doMock("@amykit/plugin-agent-browser", async () => {
      const real = await vi.importActual<typeof import("@amykit/plugin-agent-browser")>("@amykit/plugin-agent-browser");
      return {
        ...real,
        plugin: { ...real.plugin, operations: [changed] },
        browserOperations: () => [changed],
      };
    });

    try {
      const { steps } = await import("../src/steps.js");
      expect(steps.MEASURED.contract).toMatch(/^op1:[0-9a-f]{16}$/);
      expect(steps.MEASURED.contract).toBe("op1:32d6cb0dadd0bd2e");

      const { plugin: workflow } = await import("./drawn.js");
      const outcome = await mount([{
        name: "@amykit/plugin-agent-browser",
        configSchema: {},
        operations: [changed],
        register() {},
      }, workflow], {}, HOST);

      expect(outcome.ok).toBe(false);
      expect(outcome.ok ? "it mounted" : outcome.problems.join("; ")).toContain("the binding and the operation disagree");
    } finally {
      vi.doUnmock("@amykit/plugin-agent-browser");
      vi.resetModules();
    }
  });
});


describe("the bindings a UI reads", () => {
  it("writes the operation, the mapped input, the predicates and the outcomes, and no destination", () => {
    const round = JSON.parse(JSON.stringify(bindings)) as Record<string, Record<string, unknown>>;
    const measured = round.MEASURED!;

    expect(Object.keys(measured).sort()).toEqual(["classify", "contract", "input", "operation", "outcomes"]);
    expect(measured.operation).toBe("browser.diff-screenshot");
    expect(measured.outcomes).toEqual(["identical", "tolerated", "regression", "browser.failed"]);
    expect(measured.input).toEqual({
      baseline: { from: "record", pointer: "/baseline" },
      threshold: { from: "record", pointer: "/threshold" },
    });
    expect(measured.classify).toEqual(steps.MEASURED.classify);
    expect(JSON.stringify(round)).not.toContain("-->");
  });

  it("pins the fingerprint of the operation this binding was written against", () => {
    const shipped = (browser.operations ?? []).find((one) => one.id === "browser.diff-screenshot");
    expect(shipped).toBeDefined();
    const current = operationFingerprint(shipped!);
    expect(steps.MEASURED.contract, `the binding names another contract: paste \`${current}\` into src/steps.ts as CONTRACT`).toBe(current);
  });
});

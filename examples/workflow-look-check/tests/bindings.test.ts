import { describe, expect, it } from "vitest";
import { operationFingerprint } from "@amykit/core";
import { plugin as browser } from "@amykit/plugin-agent-browser";
import { bindings, steps } from "../src/index.js";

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
    expect(steps.MEASURED.contract).toBe(operationFingerprint(shipped!));
  });
});

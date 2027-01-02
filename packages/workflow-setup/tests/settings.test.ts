import { defineContract, invoke, operationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { plugin } from "../src/index.js";

interface StartOperation {
  readonly id: string;
  readonly cli?: { readonly words?: readonly string[] };
}

describe("the setup settings record", () => {
  it("normalizes flat_settings: plugin.field keys become plugin then field", async () => {
    const operations = ((plugin as unknown as { operations?: readonly StartOperation[] }).operations ?? []) as readonly StartOperation[];
    const start = operations.find((one) => (one.cli?.words ?? [])[0] === "setup");
    expect(start).toBeDefined();

    let captured: Record<string, unknown> | undefined;
    const host = {
      runSetupWalk: async (input: Record<string, unknown>) => {
        captured = input;
        return { started: true };
      },
    };
    const result = await invoke(
      defineContract([start! as never]),
      start!.id,
      { settings: { "slack.token": "x", "slack.team": "T-1", "relay.policy": "ask" } },
      operationContext(start! as never, {}, undefined, { host } as never),
    );
    expect(result.kind).toBe("output");
    expect(captured?.settings).toEqual({
      slack: { token: "x", team: "T-1" },
      relay: { policy: "ask" },
    });
  });

  it("keeps every plugin's fields when one record carries several plugins", async () => {
    const operations = ((plugin as unknown as { operations?: readonly StartOperation[] }).operations ?? []) as readonly StartOperation[];
    const start = operations.find((one) => (one.cli?.words ?? [])[0] === "setup");
    expect(start).toBeDefined();
    let captured: Record<string, unknown> | undefined;
    const host = {
      runSetupWalk: async (input: Record<string, unknown>) => {
        captured = input;
        return { started: true };
      },
    };
    const result = await invoke(
      defineContract([start! as never]),
      start!.id,
      { settings: { "slack.token": "x", "slack.team": "T-1", "relay.policy": "ask", "relay.retries": "2" } },
      operationContext(start! as never, {}, undefined, { host } as never),
    );
    expect(result.kind).toBe("output");
    expect(captured?.settings).toEqual({
      slack: { token: "x", team: "T-1" },
      relay: { policy: "ask", retries: "2" },
    });
  });
});

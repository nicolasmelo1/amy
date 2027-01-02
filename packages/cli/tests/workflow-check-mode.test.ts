import { Command } from "commander";
import { operationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { services, type ServicesRuntime } from "../../services/src/index.js";
import { invoke } from "../../services/tests/support/invoke.js";
import { assembleInput, declareInput } from "../src/operations/argv.js";

const op = services.operations.get("workflows.check")!;

function runtime(seen: unknown[]): ServicesRuntime {
  return {
    workflows: {
      create: async ({ name }) => ({ created: true, name, directory: `/tmp/${name}` }),
      add: async ({ spec }) => ({ added: true, spec }),
      check: async (input) => {
        seen.push(input);
        return { name: input.name, mode: input.mode, ok: true, problems: [], summary: `${input.name} ${input.mode} ok` };
      },
      patch: async ({ name }) => ({ patched: true, name, summary: "patched" }),
      list: async () => ({ workflows: [] }),
    },
  } as ServicesRuntime;
}

describe("workflow check takes the mode S23 declares, and the CLI keeps --compose", () => {
  it("hands the runtime walk by default and compose only when the mode says so", async () => {
    const seen: unknown[] = [];
    const context = operationContext(op, {}, undefined, { host: runtime(seen) });
    await invoke(services, "workflows.check", { name: "errand" }, context);
    await invoke(services, "workflows.check", { name: "errand", mode: "compose" }, context);
    expect(seen).toEqual([
      { name: "errand", mode: "walk" },
      { name: "errand", mode: "compose" },
    ]);
  });

  it("draws --compose as the switch that selects mode, not a --mode value option", () => {
    const withSwitch = new Command().name("amy workflow check");
    declareInput(withSwitch, op);
    withSwitch.parse(["--compose", "errand"], { from: "user" });
    expect(assembleInput(op, withSwitch.args, withSwitch.opts(), ["workflow", "check", "--compose", "errand"])).toEqual({
      ok: true,
      input: { name: "errand", mode: "compose" },
    });
    const help = withSwitch.helpInformation();
    expect(help).toContain("--compose");
    expect(help).not.toContain("--mode");

    const without = new Command().name("amy workflow check");
    declareInput(without, op);
    without.parse(["errand"], { from: "user" });
    expect(assembleInput(op, without.args, without.opts(), ["workflow", "check", "errand"])).toEqual({
      ok: true,
      input: { name: "errand" },
    });
  });
});

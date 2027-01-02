import type { OperationContext } from "@amykit/core";
import { describe, expect, it } from "vitest";
import { services } from "../src/index.js";
import { invoke } from "./support/invoke.js";

describe("the skills question", () => {
  it("answers the declared error when no harness flag is given", async () => {
    const context: OperationContext = { port: () => undefined };
    const outcome = await invoke(services, "skills.install", {}, context);
    expect(outcome).toMatchObject({ kind: "error", error: { code: "skills.harness_question" } });
  });
});

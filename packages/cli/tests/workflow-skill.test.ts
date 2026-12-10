import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const skill = fs.readFileSync(path.join(import.meta.dirname, "..", "skills", "amy-workflow", "SKILL.md"), "utf-8");

describe("/amy-workflow", () => {
  it("starts a workflow as a directory, and names publishing as a later choice", () => {
    const directory = skill.indexOf("directory under `~/.amy/workflows`");
    const publishing = skill.search(/publish/i);

    expect(directory).toBeGreaterThan(-1);
    expect(publishing).toBeGreaterThan(directory);
    expect(skill).toMatch(/Publishing it as a package is a later choice/);
  });

  it("prefers an operation binding, then an action step, then handwritten decisions", () => {
    const operation = skill.indexOf("**`operationStep` first.**");
    const action = skill.indexOf("**`step` with a custom action.**");
    const decide = skill.indexOf("**`decide` and `actions` by hand.**");

    expect(operation).toBeGreaterThan(-1);
    expect(action).toBeGreaterThan(operation);
    expect(decide).toBeGreaterThan(action);
    expect(skill).toContain("class BUILD step");
    expect(skill).toContain("decide: {}");
    expect(skill).toContain("everyEdge: true");
  });
});

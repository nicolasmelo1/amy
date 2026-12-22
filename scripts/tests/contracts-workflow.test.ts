import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => fs.readFileSync(path.join(repo, file), "utf8");
const [refresh, harnesses] = read(".github/workflows/contracts.yml").split("\n  harnesses:") as [string, string];

describe("the contracts workflow", () => {
  it("installs the pinned harnesses before it downloads the contracts they write", () => {
    const install = refresh.indexOf("run: ./scripts/install-harnesses.sh");

    expect(install).toBeGreaterThan(-1);
    expect(install).toBeLessThan(refresh.indexOf("run: npm run contracts:update"));
  });

  it("commits every file a harness refresh rewrites", () => {
    const rewritten = [...read("scripts/refresh-harnesses.ts").matchAll(/"([\w./-]+\.(?:ts|sh))"/g)].map((match) => match[1]!);
    const added = /git add (.+)/.exec(harnesses)![1]!.trim().split(" ");

    expect(rewritten).toContain("plugins/codex/src/plugin.ts");
    expect(rewritten.filter((file) => !added.some((root) => file === root || file.startsWith(`${root}/`)))).toEqual([]);
  });
});

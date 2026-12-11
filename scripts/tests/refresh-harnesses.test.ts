import { describe, expect, it } from "vitest";
import { bumpCodexPluginPin, bumpCodexTestPin, majorMinorOf, parseAntigravityCliVersion } from "../refresh-harnesses.js";

describe("refresh-harnesses", () => {
  it("extracts major.minor from semver and v-prefixed tags", () => {
    expect(majorMinorOf("0.177.1")).toBe("0.177");
    expect(majorMinorOf("v1.0.2")).toBe("1.0");
  });

  it("bumps the Codex plugin version pin and regex", () => {
    const before = `
      throw new Error(\`codex app-server protocol \${reported} is incompatible; expected codex-cli 0.166.x\`);
      function isCompatibleVersion(reported: string): boolean {
        return /^codex-cli 0\\.166\\.\\d+(?:\\s|$)/.test(reported);
      }
    `;
    const after = bumpCodexPluginPin(before, "0.177.1");
    expect(after).toContain("expected codex-cli 0.177.x");
    expect(after).toContain("/^codex-cli 0\\.177\\.\\d+(?:\\s|$)/");
  });

  it("bumps only the current Codex test fixture version and leaves incompatible versions intact", () => {
    const before = `it("accepts Codex CLI 0.166.x", () => { host("codex-cli 0.166.0"); host("codex-cli 0.167.0"); });`;
    const after = bumpCodexTestPin(before, "0.166", "0.177.1");
    expect(after).toContain("Codex CLI 0.177.x");
    expect(after).toContain("codex-cli 0.177.0");
    expect(after).toContain("codex-cli 0.167.0");
  });

  it("parses the latest Antigravity CLI version from changelog HTML", () => {
    const html = `<article id="rel-hub-2.39.0"></article><article id="rel-cli-1.5.16"></article><article id="rel-cli-1.5.15"></article>`;
    expect(parseAntigravityCliVersion(html)).toBe("1.5.16");
  });
});

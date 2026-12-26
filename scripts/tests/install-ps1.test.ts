import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const installPs1Path = path.join(root, "scripts/install.ps1");
const installationDocPath = path.join(root, "docs/start/installation.md");

describe("scripts/install.ps1", () => {
  it("has no UTF-8 BOM so PowerShell 5.1 irm | iex can parse it", () => {
    expect(fs.existsSync(installPs1Path)).toBe(true);
    const raw = fs.readFileSync(installPs1Path);
    expect(raw.length).toBeGreaterThan(0);
    expect(raw[0]).not.toBe(0xef);
  });

  it("uses .cmd shims to install @amykit/cli", () => {
    expect(fs.existsSync(installPs1Path)).toBe(true);
    const script = fs.readFileSync(installPs1Path, "utf-8");
    expect(script).toContain("npm.cmd");
    expect(script).toContain("npm.cmd install -g @amykit/cli");
    expect(script).toContain("amy.cmd");
  });

  it("sets CurrentUser ExecutionPolicy to RemoteSigned when Restricted or Undefined and warns with amy.cmd fallback", () => {
    expect(fs.existsSync(installPs1Path)).toBe(true);
    const script = fs.readFileSync(installPs1Path, "utf-8");
    expect(script).toContain("Get-ExecutionPolicy -Scope CurrentUser");
    expect(script).toContain("Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force");
    expect(script).toContain("Group Policy");
    expect(script).toContain("amy.cmd");
  });
});

describe("docs/start/installation.md", () => {
  it("documents the Windows PowerShell one-liner and amy.cmd fallback", () => {
    const doc = fs.readFileSync(installationDocPath, "utf-8");
    expect(doc).toContain("irm https://raw.githubusercontent.com/nicolasmelo1/amy/main/scripts/install.ps1 | iex");
    expect(doc).toContain("amy.cmd");
  });
});

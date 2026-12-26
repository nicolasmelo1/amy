import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const installPs1Path = path.join(root, "scripts/install.ps1");
const installationDocPath = path.join(root, "docs/start/installation.md");

function findPowerShell(): string | undefined {
  for (const bin of ["pwsh", "powershell"]) {
    const res = spawnSync(bin, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], {
      encoding: "utf-8",
    });
    if (res.status === 0) return bin;
  }
  return undefined;
}

const psBin = findPowerShell();

describe("scripts/install.ps1", () => {
  it("has no UTF-8 BOM so PowerShell 5.1 irm | iex can parse it", () => {
    expect(fs.existsSync(installPs1Path)).toBe(true);
    const raw = fs.readFileSync(installPs1Path);
    expect(raw.length).toBeGreaterThan(0);
    expect(raw[0]).not.toBe(0xef);
  });

  it("wraps its body in a scriptblock so strict mode and ErrorActionPreference do not leak", () => {
    const script = fs.readFileSync(installPs1Path, "utf-8");
    expect(script).toMatch(/&\s*\{/);
    expect(script.trimEnd().endsWith("}")).toBe(true);
    expect(script).toContain("Set-StrictMode -Version Latest");
    expect(script).toContain("$ErrorActionPreference = 'Stop'");
  });

  it("uses .cmd shims and checks LASTEXITCODE for both npm.cmd and amy.cmd", () => {
    const script = fs.readFileSync(installPs1Path, "utf-8");
    expect(script).toContain("npm.cmd install -g @amykit/cli");
    expect(script).toContain("amy.cmd --version");
    const exitCodeChecks = script.match(/\$LASTEXITCODE\s*-ne\s*0/g) ?? [];
    expect(exitCodeChecks.length).toBeGreaterThanOrEqual(2);
  });

  it("does not silently mutate ExecutionPolicy and checks the effective policy", () => {
    const script = fs.readFileSync(installPs1Path, "utf-8");
    expect(script).not.toMatch(/Set-ExecutionPolicy[^\r\n]*-Force/);
    expect(script).toContain("Get-ExecutionPolicy");
    expect(script).not.toContain("Get-ExecutionPolicy -Scope CurrentUser");
    expect(script).toContain("Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned");
  });

  it("parses cleanly with the PowerShell AST parser and preserves caller session state under iex", () => {
    if (!psBin) return;
      const escapedPath = installPs1Path.replace(/'/g, "''");
      const harness = `
$errors = $null
$tokens = $null
[void][System.Management.Automation.Language.Parser]::ParseFile('${escapedPath}', [ref]$tokens, [ref]$errors)
if ($errors.Count -gt 0) {
  $errors | ForEach-Object { Write-Error $_.Message }
  exit 1
}

$ErrorActionPreference = 'Continue'
$script:calls = @()

function Get-Command {
  param([string]$Name, [string]$ErrorAction)
  if ($Name -eq 'npm.cmd' -or $Name -eq 'amy.cmd') { return [pscustomobject]@{ Name = $Name } }
  return $null
}
function npm.cmd {
  $script:calls += "npm.cmd $($args -join ' ')"
  $global:LASTEXITCODE = 0
}
function amy.cmd {
  $script:calls += "amy.cmd $($args -join ' ')"
  $global:LASTEXITCODE = 0
  Write-Output '0.0.0-test'
}
function Get-ExecutionPolicy { return 'Restricted' }

$body = Get-Content -Raw -Path '${escapedPath}'
Invoke-Expression $body

if ($ErrorActionPreference -ne 'Continue') {
  Write-Error "ErrorActionPreference leaked: $ErrorActionPreference"
  exit 2
}
# Strict mode would throw on reading an unset variable in caller scope
$leakedStrict = $false
try { [void]$__amy_unset_caller_var } catch { $leakedStrict = $true }
if ($leakedStrict) {
  Write-Error 'Set-StrictMode leaked into caller scope'
  exit 3
}

Write-Output ("CALLS=" + ($script:calls -join ';'))
`;
      const res = spawnSync(psBin!, ["-NoProfile", "-Command", harness], {
        encoding: "utf-8",
      });
      expect(res.status, res.stderr).toBe(0);
      expect(res.stdout).toContain("CALLS=npm.cmd install -g @amykit/cli;amy.cmd --version");
      expect(res.stdout).toContain("Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned");
    },
  );

  it("fails when npm.cmd exits with a non-zero exit code", () => {
    if (!psBin) return;
    const escapedPath = installPs1Path.replace(/'/g, "''");
    const harness = `
function Get-Command {
  param([string]$Name, [string]$ErrorAction)
  if ($Name -eq 'npm.cmd') { return [pscustomobject]@{ Name = $Name } }
  return $null
}
function npm.cmd { $global:LASTEXITCODE = 42 }
$body = Get-Content -Raw -Path '${escapedPath}'
Invoke-Expression $body
`;
    const res = spawnSync(psBin!, ["-NoProfile", "-Command", harness], {
      encoding: "utf-8",
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("42");
  });
});

describe("docs/start/installation.md", () => {
  it("documents the Windows PowerShell one-liner, amy.cmd default, and opt-in ExecutionPolicy", () => {
    const doc = fs.readFileSync(installationDocPath, "utf-8");
    expect(doc).toContain("irm https://raw.githubusercontent.com/nicolasmelo1/amy/main/scripts/install.ps1 | iex");
    expect(doc).toContain("amy.cmd");
    expect(doc).toContain("Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned");
  });
});

---
base: e237eeb23a69fc88bb6a7663341d5258922fe667
sources:
  - { id: S1, kind: decision, by: nicolas, said: "Fix Amy's Windows installation so running `amy` in PowerShell does not fail with PSSecurityException on default Restricted ExecutionPolicy, via a new PR following Amy's plan-first workflow." }
  - { id: O1, kind: observation, said: "On Windows PowerShell with default Restricted ExecutionPolicy, `npm install -g @amykit/cli` creates `amy.ps1` and `amy.cmd`, and PowerShell prefers `amy.ps1` and blocks it with UnauthorizedAccess." }
  - { id: O2, kind: code, ref: "scripts/install.sh", said: "Amy ships `scripts/install.sh` for macOS/Linux but has no Windows PowerShell installer (`scripts/install.ps1`)." }
touches:
  - scripts/install.ps1
  - scripts/tests/install-ps1.test.ts
  - docs/start/installation.md
  - plans/windows-powershell-install.md
criteria:
  - { id: A1, statement: "scripts/install.ps1 installs @amykit/cli on Windows using .cmd shims (npm.cmd) without a UTF-8 BOM, and sets CurrentUser ExecutionPolicy to RemoteSigned when Restricted/Undefined so `amy` runs directly in PowerShell.", proof: "test:scripts/tests/install-ps1.test.ts", sources: [S1, O1, O2] }
  - { id: A2, statement: "docs/start/installation.md documents the Windows PowerShell one-liner alongside macOS/Linux and explains the `amy.cmd` fallback for locked-down machines.", proof: "test:scripts/tests/install-ps1.test.ts", sources: [S1, O1] }
crosses:
  - { mechanism: install-and-update, answer: n/a, why: "scripts/install.ps1 installs @amykit/cli globally via npm.cmd and adjusts PowerShell ExecutionPolicy; it does not touch plugin install/update/remove or daemon code under packages/cli/src." }
guarantee:
  - { holds: "Running `irm https://raw.githubusercontent.com/nicolasmelo1/amy/main/scripts/install.ps1 | iex` on a default Windows PowerShell machine leaves `amy` runnable without PSSecurityException.", not_against: "Enterprise Group Policy (MachinePolicy/UserPolicy) hard-locking ExecutionPolicy." }
cut:
  - "Native Windows .exe bundling for @amykit/cli: out of scope for this PR; PowerShell installer + RemoteSigned solves immediate UX."
exit: "A clean PR in nicolasmelo1/amy adds scripts/install.ps1, its regression test, and installation docs, with all amy gates and CI green."
---
# Windows PowerShell install for `amy`

Add `scripts/install.ps1` so Windows users can install `@amykit/cli` with a single PowerShell command and immediately run `amy` without hitting `PSSecurityException` on `amy.ps1`.

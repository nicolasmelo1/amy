#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Install @amykit/cli on Windows via npm.cmd and ensure PowerShell can run the amy shim.
$npmCmd = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
if (-not $npmCmd) {
    Write-Error 'npm.cmd was not found on PATH. Install Node.js 22.18+ (https://nodejs.org/) and re-run this installer.'
    exit 1
}

Write-Host 'Installing @amykit/cli...'
& npm.cmd install -g @amykit/cli
if ($LASTEXITCODE -ne 0) {
    Write-Error "npm.cmd install -g @amykit/cli failed with exit code $LASTEXITCODE."
    exit $LASTEXITCODE
}

$policy = Get-ExecutionPolicy -Scope CurrentUser
if ($policy -eq 'Restricted' -or $policy -eq 'Undefined') {
    try {
        Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force
        Write-Host 'Set CurrentUser ExecutionPolicy to RemoteSigned so `amy` runs directly in PowerShell.'
    }
    catch {
        Write-Warning 'Could not update CurrentUser ExecutionPolicy (it may be locked by Group Policy).'
        Write-Warning 'Run `amy.cmd` instead of `amy` in PowerShell, or ask your administrator to allow RemoteSigned scripts.'
    }
}

$amyCmd = Get-Command 'amy.cmd' -ErrorAction SilentlyContinue
if ($amyCmd) {
    Write-Host 'Installed amy:'
    & amy.cmd --version
}
else {
    Write-Warning 'Installation finished, but `amy.cmd` was not found on PATH. Open a new terminal and run `amy --version` (or `amy.cmd --version`).'
}

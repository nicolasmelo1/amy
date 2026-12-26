#Requires -Version 5.1
& {
    Set-StrictMode -Version Latest
    $ErrorActionPreference = 'Stop'

    # Install @amykit/cli on Windows via npm.cmd and verify via amy.cmd.
    $npmCmd = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        Write-Error 'npm.cmd was not found on PATH. Install Node.js 22.18+ (https://nodejs.org/) and re-run this installer.'
    }

    Write-Host 'Installing @amykit/cli...'
    & npm.cmd install -g @amykit/cli
    if ($LASTEXITCODE -ne 0) {
        Write-Error "npm.cmd install -g @amykit/cli failed with exit code $LASTEXITCODE."
    }

    $amyCmd = Get-Command 'amy.cmd' -ErrorAction SilentlyContinue
    if (-not $amyCmd) {
        Write-Warning 'Installation finished, but `amy.cmd` was not found on PATH. Open a new terminal and run `amy.cmd --version`.'
    }
    else {
        Write-Host 'Installed amy:'
        & amy.cmd --version
        if ($LASTEXITCODE -ne 0) {
            Write-Error "amy.cmd --version failed with exit code $LASTEXITCODE."
        }
    }

    $effectivePolicy = (Get-ExecutionPolicy).ToString()
    if ($effectivePolicy -in @('Restricted', 'AllSigned', 'Default')) {
        Write-Host ''
        Write-Warning "Your effective PowerShell ExecutionPolicy is '$effectivePolicy', which blocks npm's amy.ps1 shim."
        Write-Host 'You can run `amy.cmd` directly, or opt in to running `amy` by updating your execution policy:'
        Write-Host '  Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned'
    }
}

# Temporary foreground reader for a running Windows host during an upgrade.
# No task registration. The installed server takes over at its next start.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Node,
    [Parameter(Mandatory)][string]$Config,
    [Parameter(Mandatory)][ValidateRange(1,2147483647)][int]$ServerProcessId
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$reader = Join-Path $root 'server\cloud-backup.js'
foreach ($file in @($Node, $Config, $reader)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Missing backup component' }
}
$hostProcess = Get-Process -Id $ServerProcessId -ErrorAction SilentlyContinue
if (-not $hostProcess -or $hostProcess.ProcessName -ne 'node') { return }
while ($true) {
    $running = Get-Process -Id $ServerProcessId -ErrorAction SilentlyContinue
    if (-not $running -or $running.ProcessName -ne 'node') { break }
    & $Node --disable-warning=ExperimentalWarning $reader due $Config
    # A missing connection is recorded in status.json. Retry after 5 minutes.
    for ($i=0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 10
        if (-not (Get-Process -Id $ServerProcessId -ErrorAction SilentlyContinue)) { return }
    }
}

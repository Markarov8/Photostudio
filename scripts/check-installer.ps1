[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Installer)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Installer).Path
$sha = (Get-Content -LiteralPath "$exe.sha256" -Raw).Split(' ')[0]
if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -ne $sha) { throw 'Incorrect checksum' }
$dir = [IO.Path]::GetDirectoryName($exe)
$id = [Guid]::NewGuid().ToString('N')
$name = 'Smoke ' + [char]0x0424 + [char]0x043e + [char]0x0442 + [char]0x043e + ' ' + $id
$target = Join-Path $dir $name
if (Test-Path -LiteralPath $target) { throw 'Unexpected existing test directory' }
function Invoke-InstallerTest {
    $process = Start-Process -FilePath $exe -ArgumentList @('--verify',('"' + $target + '"')) -WindowStyle Hidden -PassThru -Wait
    return $process.ExitCode
}
if ((Invoke-InstallerTest) -ne 0) { throw 'Setup or launcher failed' }
try {
    $data = Join-Path $target 'data\live\studio.sqlite'
    $before = (Get-FileHash -LiteralPath $data -Algorithm SHA256).Hash
    if ((Invoke-InstallerTest) -ne 1) { throw 'Setup did not reject an existing installation' }
    if ($before -ne (Get-FileHash -LiteralPath $data -Algorithm SHA256).Hash) { throw 'Existing database changed' }
    $copies = @(Get-ChildItem -LiteralPath (Join-Path $target 'backups\live') -Filter 'studio-*.sqlite' -File)
    if ($copies.Count -ne 1) { throw 'Missing first snapshot' }
    $oldData = $env:DATA_DIR
    $oldBackups = $env:BACKUP_DIR
    Push-Location -LiteralPath $target
    try {
        $env:DATA_DIR = Join-Path $target 'data'
        $env:BACKUP_DIR = Join-Path $target 'backups'
        & '.\runtime\node.exe' --disable-warning=ExperimentalWarning --input-type=module -e "import './server/cloud-backup.js'"
        if ($LASTEXITCODE) { throw 'Cloud archive recovery module is incomplete' }
        $result = & '.\runtime\node.exe' server/cli.js backup | ConvertFrom-Json
        if ($LASTEXITCODE -or $result.integrity -ne 'ok' -or $result.restore -ne 'ok') { throw 'Restore error' }
    } finally {
        $env:DATA_DIR = $oldData
        $env:BACKUP_DIR = $oldBackups
        Pop-Location
    }
    Write-Output 'OK - private install, credentials, tray launch without browser, duplicate guard, online snapshot and restore'
} finally {
    $resolved = (Resolve-Path -LiteralPath $target).Path
    if ([IO.Path]::GetDirectoryName($resolved) -eq $dir -and [IO.Path]::GetFileName($resolved) -eq $name -and
        (Test-Path -LiteralPath (Join-Path $resolved '.studio-id')) -and
        !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

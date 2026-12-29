[CmdletBinding()]
param(
    [string]$RuntimeZip = '',
    [string]$Output = '',
    [switch]$Offline,
    [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (!$Output) { $Output = Join-Path $root 'artifacts\Photostudio-Setup.exe' }
$Output = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $Output) { throw 'Output exists. Choose a new name.' }
if ([IO.Path]::GetExtension($Output) -ne '.exe') { throw 'Expected an EXE output.' }
$artifacts = Join-Path $root 'artifacts'
$stage = Join-Path $artifacts ('stage-' + [Guid]::NewGuid().ToString('N'))
$deps = Join-Path $stage 'dependencies'
$payload = Join-Path $stage 'payload'
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
$node = 'node-v24.24.0-win-x64'
$nodeSha = '97CDE0E6F2BFC44422CDB37EA507CA06F257B8BD70852EE532D44684E46561FC'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw 'Windows x64 with .NET Framework 4.8 is required.' }
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
[void][IO.Directory]::CreateDirectory($deps)
Push-Location -LiteralPath $root
try {
    $env:TEMP = $stage
    $env:TMP = $stage
    if (!$RuntimeZip) {
        $RuntimeZip = Join-Path $artifacts "$node.zip"
        if (!(Test-Path -LiteralPath $RuntimeZip)) {
            if ($Offline) { throw 'Provide the official runtime ZIP with -RuntimeZip.' }
            Invoke-WebRequest "https://nodejs.org/dist/v24.24.0/$node.zip" -UseBasicParsing -OutFile $RuntimeZip
        }
    }
    if ((Get-FileHash -LiteralPath $RuntimeZip -Algorithm SHA256).Hash -ne $nodeSha) { throw 'Bad Node.js ZIP checksum.' }
    if (!$SkipBuild) {
        & npm.cmd run build
        if ($LASTEXITCODE) { throw 'Application build failed.' }
    }
    Copy-Item -LiteralPath (Join-Path $root 'package-lock.json'),(Join-Path $root 'package.json') -Destination $deps
    $options = @('ci','--prefix',$deps,'--omit=dev','--ignore-scripts','--no-audit','--no-fund')
    if ($Offline) { $options += '--offline' }
    & npm.cmd @options
    if ($LASTEXITCODE) { throw 'Dependency installation failed.' }
    & node.exe scripts/stage-windows.mjs $stage
    if ($LASTEXITCODE) { throw 'Payload assembly failed.' }

    $runtime = Join-Path $payload 'runtime'
    [void][IO.Directory]::CreateDirectory($runtime)
    $archive = [IO.Compression.ZipFile]::OpenRead($RuntimeZip)
    try {
        foreach ($name in @('node.exe','LICENSE')) {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry("$node/$name"), (Join-Path $runtime $name))
        }
    } finally { $archive.Dispose() }

    $iconFile = Join-Path $stage 'studio.ico'
    $source = [Drawing.Image]::FromFile((Join-Path $root 'public\icon-192.png'))
    $bitmap = [Drawing.Bitmap]::new($source, 64, 64)
    $icon = [Drawing.Icon]::FromHandle($bitmap.GetHicon())
    $target = [IO.File]::Create($iconFile)
    try { $icon.Save($target) }
    finally { $target.Dispose(); $icon.Dispose(); $bitmap.Dispose(); $source.Dispose() }
    $options = @('/nologo','/noconfig','/target:winexe','/optimize+','/platform:x64','/codepage:65001',
      '/reference:System.dll','/reference:System.Core.dll','/reference:Microsoft.CSharp.dll',
      '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
      '/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',
      "/win32icon:$iconFile",'/win32manifest:installer\studio.manifest')
    & $csc @options "/out:$payload\Photostudio.exe" installer\Studio.cs installer\Launch.cs
    if ($LASTEXITCODE) { throw 'Tray launcher compilation failed.' }
    $resource = Join-Path $stage 'payload.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($payload, $resource, [IO.Compression.CompressionLevel]::Optimal, $false)
    $exe = Join-Path $stage 'Photostudio-Setup.exe'
    & $csc @options "/out:$exe" "/resource:$resource,Studio.Payload" installer\Studio.cs installer\Ollama.cs installer\Install.cs installer\Setup.cs
    if ($LASTEXITCODE) { throw 'Installer compilation failed.' }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Output))
    [IO.File]::Copy($exe, $Output, $false)
    $sha = (Get-FileHash -LiteralPath $Output -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$Output.sha256", "$sha  " + [IO.Path]::GetFileName($Output) + [Environment]::NewLine, [Text.Encoding]::ASCII)
    Write-Output "$Output  $sha"
} finally {
    Pop-Location
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ([IO.Path]::GetDirectoryName($resolved) -eq $artifacts -and [IO.Path]::GetFileName($resolved) -match '^stage-[0-9a-f]{32}$' -and
        !((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

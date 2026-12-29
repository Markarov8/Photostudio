# Run once as the Windows user who will open the director's initial password.
# The directory must already be private. Never stage it with source code.
param([Parameter(Mandatory=$true)][string]$PrivateDirectory)
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $PrivateDirectory).FullName
if (-not [IO.Directory]::Exists($root)) { throw 'Private directory required.' }
$path = Join-Path $root 'SiteDirector.xml'
$backup = Join-Path $root 'SiteSecret.xml'
if ((Test-Path -LiteralPath $path) -or (Test-Path -LiteralPath $backup)) { throw 'Already provisioned.' }
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
function New-StudioSecret([int]$Size) {
    $value = New-Object byte[] $Size
    $rng.GetBytes($value)
    $text = [Convert]::ToBase64String($value).TrimEnd('=').Replace('+','-').Replace('/','_')
    return ConvertTo-SecureString -String $text -AsPlainText -Force
}
try {
    [PSCredential]::new('director',(New-StudioSecret 18)) | Export-Clixml -LiteralPath $path -NoClobber
    [PSCredential]::new('studio-key',(New-StudioSecret 32)) | Export-Clixml -LiteralPath $backup -NoClobber
} finally { $rng.Dispose() }

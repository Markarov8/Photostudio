# Windows operator utility for the signed first login and the production smoke test.
param(
    [Parameter(Mandatory=$true)][ValidateSet('key','init','check')][string]$Operation,
    [Parameter(Mandatory=$true)][string]$PrivateDirectory,
    [Parameter(Mandatory=$true)][ValidatePattern('^https://[a-z0-9-]+\.[a-z0-9-]+\.chatgpt\.site$')][string]$Site,
    [switch]$PrivateSite
)
$ErrorActionPreference='Stop'
$root = (Get-Item -LiteralPath $PrivateDirectory).FullName
if ($root.Contains('"') -or $PSScriptRoot.Contains('"')) { throw 'Invalid path' }
$values = @{}
if ($Operation -ne 'check') {
    $values.secret = (Import-Clixml -LiteralPath (Join-Path $root 'SiteSecret.xml')).GetNetworkCredential().Password
}
if ($Operation -ne 'key') {
    $credentials = Import-Clixml -LiteralPath (Join-Path $root 'SiteDirector.xml')
    $values.login = $credentials.UserName
    $values.password = $credentials.GetNetworkCredential().Password
    if ($PrivateSite) {
        Write-Host 'Waiting for protected Site header'
        $protected = Read-Host -AsSecureString
        $values.gateway = [PSCredential]::new('site',$protected).GetNetworkCredential().Password
        if (!$values.gateway) { throw 'Missing Site authorization' }
    }
}
$child = New-Object Diagnostics.Process
$child.StartInfo.FileName = (Get-Command -Name node.exe -CommandType Application | Select-Object -First 1).Source
$child.StartInfo.Arguments = ('"{0}" {1} "{2}" "{3}"' -f (Join-Path $PSScriptRoot 'site-access.mjs'),$Operation,$root,$Site)
$child.StartInfo.CreateNoWindow = $true
$child.StartInfo.UseShellExecute = $false
$child.StartInfo.RedirectStandardInput = $true
$child.StartInfo.RedirectStandardOutput = $true
$child.StartInfo.RedirectStandardError = $true
try {
    [void]$child.Start()
    $child.StandardInput.WriteLine((ConvertTo-Json -InputObject $values -Compress))
    $child.StandardInput.Close()
    $values.Clear()
    $progress = $child.StandardOutput.ReadToEnd()
    $errors = $child.StandardError.ReadToEnd()
    $child.WaitForExit()
    Write-Output $progress.Trim()
    if ($child.ExitCode -ne 0) { throw $errors.Trim() }
} finally { $child.Dispose() }

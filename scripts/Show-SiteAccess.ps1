param([switch]$SelfTest)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$creds = Import-Clixml -LiteralPath (Join-Path $PSScriptRoot 'SiteDirector.xml')
$form = New-Object Windows.Forms.Form
$form.Text = 'Фотостудия · Вход на сайт'
$form.Font = New-Object Drawing.Font('Segoe UI',11)
$form.AutoScaleMode = 'Dpi'
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ClientSize = [Drawing.Size]::new(495,247)
function Add-StudioControl($Control, $Left, $Top, $Width, $Height, $Text) {
    $Control.SetBounds($Left,$Top,$Width,$Height)
    $Control.Text = $Text
    $form.Controls.Add($Control)
}
Add-StudioControl (New-Object Windows.Forms.Label) 22 17 450 28 ('Логин для сайта     ' + $creds.UserName)
Add-StudioControl (New-Object Windows.Forms.Label) 22 53 450 26 'Начальный пароль директора'
$box = New-Object Windows.Forms.TextBox
$box.ReadOnly = $true
$box.UseSystemPasswordChar = $true
$box.Font = New-Object Drawing.Font('Consolas',12)
Add-StudioControl $box 25 81 445 33 ($creds.GetNetworkCredential().Password)
$reveal = New-Object Windows.Forms.Button
Add-StudioControl $reveal 24 122 210 36 'Показать пароль'
$copy = New-Object Windows.Forms.Button
Add-StudioControl $copy 247 122 224 36 'Скопировать пароль'
$reveal.Add_Click({
    $box.UseSystemPasswordChar = -not $box.UseSystemPasswordChar
    if ($box.UseSystemPasswordChar) { $reveal.Text = 'Показать пароль' } else { $reveal.Text = 'Скрыть пароль' }
})
$copy.Add_Click({
    try {
        [Windows.Forms.Clipboard]::SetText($box.Text)
        $copy.Text = 'Скопировано'
    } catch { $copy.Text = 'Попробуйте ещё раз' }
})
Add-StudioControl (New-Object Windows.Forms.Label) 22 176 456 63 'После входа откройте «Профиль» и смените пароль. Здесь останется только начальный пароль. У сервера Legion свои учётные данные.'
try {
    if ($SelfTest) {
        if (!$box.UseSystemPasswordChar -or $box.TextLength -lt 12 -or $creds.UserName -ne 'director') {
            throw 'Site password control could not be initialized.'
        }
        Write-Output 'Director window and protected credential are ready'
    } else {
        [void]$form.ShowDialog()
    }
} finally { $box.Clear(); $form.Dispose() }

@echo off
setlocal
set "TEMP=%~dp0tmp"
set "TMP=%TEMP%"
powershell.exe -NoProfile -STA -File "%~dp0access\Show-SiteAccess.ps1"
if errorlevel 1 pause
endlocal

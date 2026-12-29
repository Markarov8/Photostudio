@echo off
setlocal
set "TEMP=D:\Photostudio\.work\tmp"
set "TMP=%TEMP%"
set "NODE_OPTIONS="
set "NODE_COMPILE_CACHE="
set "NODE_PATH="
"D:\PhotostudioHost\node.exe" --disable-warning=ExperimentalWarning "%~dp0check-cloud.mjs" "D:\PhotostudioHost\system\site-backup\settings.json"
set "result=%ERRORLEVEL%"
if /i not "%~1"=="--no-pause" pause
exit /b %result%

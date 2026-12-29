@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title Photostudio
cd /d "%~dp0" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
if not exist "runtime\node.exe" (
  echo Распакуйте весь архив Photostudio-Windows-x64.zip и откройте Start.cmd из папки Photostudio.
  pause
  exit /b 1
)
"runtime\node.exe" "server\windows.js"
if errorlevel 1 pause

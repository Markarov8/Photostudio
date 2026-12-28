@echo off
setlocal
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=3000"
echo Demo only. Open http://127.0.0.1:3000 after startup.
node server/demo.js
pause

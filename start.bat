@echo off
REM Starts the Receiving Control Tower. Leave this window open while you use it.
cd /d "%~dp0"
REM If it is already running in the background (install-autostart.bat), just open it.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:3000/api/me | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (start http://localhost:3000/ & exit /b 0)
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:3000/"
node server.js
pause

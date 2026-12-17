@echo off
REM Starts the Receiving Control Tower. Leave this window open while you use it.
cd /d "%~dp0"
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:3000/"
node server.js
pause

@echo off
REM Stops the app (for example before restoring a backup or updating). Run restart-app.bat to bring it back.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\autostart.ps1" -Action stop -Folder "%~dp0."
pause

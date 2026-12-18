@echo off
REM Undoes install-autostart.bat: the app no longer starts with Windows.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\autostart.ps1" -Action uninstall -Folder "%~dp0."
pause

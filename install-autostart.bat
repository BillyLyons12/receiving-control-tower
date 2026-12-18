@echo off
REM Run once on the ThinkCentre. Makes the app start by itself whenever the PC turns on,
REM even before anyone logs in, and restarts it if it ever stops. Also keeps the PC awake
REM and opens the firewall for the iPad. It asks for administrator permission.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
cd /d "%~dp0"
if not exist node_modules (echo Run setup.bat first. & pause & exit /b 1)
set NODE=
for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"
if not defined NODE (echo Node.js is not installed. Get the LTS version from https://nodejs.org first. & pause & exit /b 1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\autostart.ps1" -Action install -Folder "%~dp0." -Node "%NODE%"
echo.
echo Done. From now on you do not need start.bat on this PC.
pause

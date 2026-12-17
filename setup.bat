@echo off
REM First-time setup: downloads the parts the app needs. Run once (needs internet).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
call npm install --omit=dev
echo.
echo Setup finished. Double-click start.bat to run the app.
pause

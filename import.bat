@echo off
REM Drag the old SCHEDULE FOR OPA LOCKA.xlsx onto this file to load it into the app.
cd /d "%~dp0"
if "%~1"=="" (echo Drag the Excel file onto import.bat to import it. & pause & exit /b 1)
node tools\import-excel.js "%~1"
pause

@echo off
REM Restore a backup: stop the app first (stop-app.bat), then drag a backup file
REM (backups\receiving-YYYY-MM-DD.db) onto this file.
cd /d "%~dp0"
if "%~1"=="" (echo Drag a backup .db file onto restore.bat to restore it. & pause & exit /b 1)
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:3000/api/me | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (echo The app is still running. Run stop-app.bat or close its black window, then try again. & pause & exit /b 1)
set STAMP=%DATE:~-4%%DATE:~4,2%%DATE:~7,2%-%TIME:~0,2%%TIME:~3,2%
set STAMP=%STAMP: =0%
if exist data\receiving.db copy /y data\receiving.db "data\receiving-before-restore-%STAMP%.db" >nul
copy /y "%~1" data\receiving.db >nul || (echo Could not copy the backup. & pause & exit /b 1)
if exist data\receiving.db-wal del data\receiving.db-wal
if exist data\receiving.db-shm del data\receiving.db-shm
echo.
echo Restored from %~nx1. The old database was kept as data\receiving-before-restore-%STAMP%.db
echo Now run restart-app.bat (or start.bat if you do not use autostart).
pause

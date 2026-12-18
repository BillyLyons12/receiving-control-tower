@echo off
REM Opens the TV dashboard full screen in Edge (kiosk mode).
REM Put a shortcut to this file in the Startup folder (Win+R, type shell:startup)
REM so the TV comes back by itself after a reboot.
REM To get out of kiosk mode: press Alt+F4.

REM Wait until the server answers (it may still be starting after a reboot).
:wait
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 http://localhost:3000/api/board | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  timeout /t 5 /nobreak >nul
  goto wait
)

start "" msedge --kiosk http://localhost:3000/tv --edge-kiosk-type=fullscreen --no-first-run --disable-features=Translate

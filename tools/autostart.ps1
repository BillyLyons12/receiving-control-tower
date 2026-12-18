# Runs the app in the background whenever this PC is on, even before anyone logs in.
# Called by install-autostart.bat, stop-app.bat, restart-app.bat and remove-autostart.bat.
#
# How it works: a Windows scheduled task named "Receiving Control Tower" runs
# "node server.js --log" as the SYSTEM account. It starts when the PC boots, and it
# checks every 5 minutes; if the app isn't running (it crashed or was closed) it starts
# it again. Messages go to logs\app.log because there is no window.
param(
  [Parameter(Mandatory)][ValidateSet('install', 'uninstall', 'stop', 'restart')] [string]$Action,
  [Parameter(Mandatory)] [string]$Folder,
  [string]$Node
)
$ErrorActionPreference = 'Stop'
$Name = 'Receiving Control Tower'
$Folder = (Resolve-Path $Folder).Path
$port = (Get-Content (Join-Path $Folder 'config.json') -Raw | ConvertFrom-Json).port

function Stop-App {
  if (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $Name | Out-Null   # so the 5-minute check doesn't bring it back
    Stop-ScheduledTask -TaskName $Name
  }
  # Also stop a copy started by start.bat from this folder.
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*server.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
}

function Wait-Up {
  for ($i = 0; $i -lt 30; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://localhost:$port/api/me" | Out-Null; return $true } catch { Start-Sleep -Seconds 1 }
  }
  return $false
}

function Start-App {
  Enable-ScheduledTask -TaskName $Name | Out-Null
  Start-ScheduledTask -TaskName $Name
  if (Wait-Up) { Write-Host "The app is running at http://localhost:$port/" -ForegroundColor Green }
  else { Write-Host "The app did not answer. Look in $Folder\logs\app.log for the reason." -ForegroundColor Red }
}

switch ($Action) {
  'install' {
    if (-not $Node) { throw 'Node.js was not found.' }
    Stop-App
    $act = New-ScheduledTaskAction -Execute $Node -Argument 'server.js --log' -WorkingDirectory $Folder
    $boot = New-ScheduledTaskTrigger -AtStartup
    $check = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5) `
      -RepetitionDuration (New-TimeSpan -Days 3650)
    $set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
      -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable `
      -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $who = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $Name -Description 'FL Receiving Control Tower web app' `
      -Action $act -Trigger $boot, $check -Settings $set -Principal $who -Force | Out-Null
    Write-Host 'Start with Windows: on'

    # Let the iPad and the scheduler's laptop reach the app.
    Get-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $Name -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Any | Out-Null
    Write-Host "Firewall: port $port open for the iPad and other computers"

    # Never sleep or turn off the screen while plugged in (the TV hangs off this PC).
    powercfg /change standby-timeout-ac 0
    powercfg /change hibernate-timeout-ac 0
    powercfg /change monitor-timeout-ac 0
    Write-Host 'Power: never sleep, screen always on'

    Start-App
  }
  'stop' {
    Stop-App
    Write-Host 'The app is stopped. It stays off until you run restart-app.bat.' -ForegroundColor Yellow
  }
  'restart' {
    if (-not (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue)) { throw 'Run install-autostart.bat first.' }
    Stop-App
    Start-App
  }
  'uninstall' {
    Stop-App
    if (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $Name -Confirm:$false }
    Get-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Host 'Start with Windows: off. Use start.bat to run the app by hand.'
  }
}

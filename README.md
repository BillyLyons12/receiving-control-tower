# FL Receiving Control Tower

The live receiving system for the Opa-locka dock. It replaces the scheduler's Excel sheet and the old receiving board.

| Page | Address | Who |
|---|---|---|
| Schedule | `http://<this-pc>:3000/` | Scheduler (PIN) |
| Settings | `http://<this-pc>:3000/settings` | Scheduler / manager (PIN) |
| TV dashboard | `http://localhost:3000/tv` | Office TV (any browser can open it too) |
| Driver check-in | `http://<this-pc>:3000/checkin` | iPad at the gate (coming in Phase 3) |

The starting PIN is **1234**. Change it on the Settings page.

## Try it on a Windows PC

1. Install **Node.js LTS** from <https://nodejs.org> (the big green "LTS" button, all default options).
2. Unzip this folder somewhere, like `C:\ReceivingControlTower`.
3. Double-click **setup.bat** once. It downloads what the app needs (takes a minute, needs internet).
4. Optional: drag `SCHEDULE FOR OPA LOCKA.xlsx` onto **import.bat** to load the current schedule. It's safe to do twice; rows already loaded are skipped. It lists anything that looks off, like a day name that doesn't match its date.
5. Double-click **start.bat**. A black window opens (leave it open) and the browser opens the schedule.

To stop it, close the black window. To start again, double-click start.bat.

## The TV

On the ThinkCentre, double-click **tv-kiosk.bat**. It waits for the app to be running, then opens the dashboard full screen in Edge. To have the TV come back by itself after a reboot, press Win+R, type `shell:startup`, and put a shortcut to `tv-kiosk.bat` in the folder that opens. Press Alt+F4 to get out of full screen.

The TV never shows an error page. If it loses the server it keeps the last picture and shows a small "Reconnecting…" in the corner, then catches up by itself. When the app is updated and restarted, the TV reloads itself to pick up the new version.

Other computers on the same network can open it at `http://<this-pc's-IP>:3000/`. Windows may ask whether to allow Node.js through the firewall the first time: allow it on **private** networks.

## Where things live

```
server.js        The web server: pages, the API and live updates
db.js            The database: tables, rules (door checks, undo) and every query
config.json      Port, time zone, the doors (20-33, dry 30-33) and first-run defaults
public/          The pages (scheduler, settings, tv) plus shared styles, font and helpers
tools/           import-excel.js for the one-time Excel import
data/            receiving.db, the live database (one file)
backups/         Nightly copies (Phase 4)
tests/           Automatic checks: run "npm test"
```

## Backing up and restoring

Everything is in `data\receiving.db`. To back up by hand, stop the app and copy that file. To restore, stop the app, put the copy back as `data\receiving.db`, and start it again. Nightly automatic backups come in Phase 4.

## How it fits together

- **Server.** One small Node.js program. Every page talks to it over the local network.
- **Database.** SQLite, a single file. Every time is stored with its full date (never just a time), so the dwell timer can't count back to 1899 like the old board did.
- **Live updates.** Each open page keeps a connection to `/events`. When anything changes, the server sends a short "changed" note and every page reloads its data, usually in under a second. Pages also refresh every 30 seconds as a safety net.
- **Undo.** Every change is written to an audit log with the before and after, which is how Undo works and how you can tell who changed what.
- **PIN.** The schedule and settings ask for the PIN once per computer. Changing the PIN signs everyone out.

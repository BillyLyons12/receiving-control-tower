# FL Receiving Control Tower

The live receiving system for the Opa-locka dock. It replaces the scheduler's Excel sheet and the old receiving board.

| Page | Address | Who |
|---|---|---|
| Schedule | `http://<this-pc>:3000/` | Scheduler (PIN) |
| Settings | `http://<this-pc>:3000/settings` | Scheduler / manager (PIN) |
| TV dashboard | `http://localhost:3000/tv` | Office TV (any browser can open it too) |
| Driver check-in | `http://<this-pc>:3000/checkin` | iPad at the gate (no PIN) |

The starting PIN is **1234**. Change it on the Settings page.

## Try it on a Windows PC

1. Install **Node.js LTS** from <https://nodejs.org> (the big green "LTS" button, all default options).
2. Unzip this folder somewhere, like `C:\ReceivingControlTower`.
3. Double-click **setup.bat** once. It downloads what the app needs (takes a minute, needs internet).
4. Optional: load the current Excel schedule. On the schedule page click **Load Excel** (or just drag the file onto the page), check the preview, then click Add. Or drag `SCHEDULE FOR OPA LOCKA.xlsx` onto **import.bat** to load the current schedule. It's safe to do twice; rows already loaded are skipped. It lists anything that looks off, like a day name that doesn't match its date.
5. Double-click **start.bat**. A black window opens (leave it open) and the browser opens the schedule.

To stop it, close the black window. To start again, double-click start.bat.

**For the real setup on the ThinkCentre** (starts by itself with Windows, TV, iPad, power and backups), follow [docs/GO-LIVE.md](docs/GO-LIVE.md).

## Emailing the schedule

On the schedule, click **Email schedule**. Pick the days (the day you're looking at, today, or the rest of the week / next week), tick who gets it, and click **Create email**. An email file (`Schedule Opa-locka Fri 12-18.eml`) saves to Downloads. Open it (click it in the browser's downloads list) and Outlook shows a new message with the people, subject, a short note and the Excel schedule already attached. Check it and click Send. The Excel file is laid out like the old sheet (same columns, green day rows, yellow "fully booked" rows, pick-ups shaded blue).

If Outlook won't open the email file (some versions of the "new" Outlook), use **Attach it myself instead**: it saves the Excel file to Downloads and opens a blank email to drag it into.

"+ Add someone" saves new people for next time; the list is also on the Settings page. Outlook needs to be the default email app on that computer (Windows Settings → Apps → Default apps → Outlook), and `.eml` files should open with Outlook.

## The TV

On the ThinkCentre, double-click **tv-kiosk.bat**. It waits for the app to be running, then opens the dashboard full screen in Edge. To have the TV come back by itself after a reboot, press Win+R, type `shell:startup`, and put a shortcut to `tv-kiosk.bat` in the folder that opens. Press Alt+F4 to get out of full screen.

The TV never shows an error page. If it loses the server it keeps the last picture and shows a small "Reconnecting…" in the corner, then catches up by itself. When the app is updated and restarted, the TV reloads itself to pick up the new version.

## The iPad at the gate

1. Start the app on the ThinkCentre. The black window lists this PC's address, like `iPad: http://192.168.1.50:3000/checkin`.
2. On the iPad (same Wi-Fi network), open **Safari** and go to that address.
3. Tap the **Share** button → **Add to Home Screen** → **Add**. Open it from the new Home Screen icon so it runs full screen.
4. **Settings → Display & Brightness → Auto-Lock → Never** (keep it on its charger).
5. Lock it to the check-in page: **Settings → Accessibility → Guided Access → On**, set a passcode. Then open the check-in page and triple-click the top (or home) button → **Start**. Triple-click and enter the passcode to get out.

How check-in works: the driver types a PO, and the iPad shows today's matching truck(s) to tap. With **auto-assign** on (Settings page), they get a door right away: dry loads to 31–32, big loads (15+ pallets, adjustable) to 20–22, smaller ones to 23–27, spread out so neighbors stay empty when possible. Otherwise they're told to wait in the yard. A PO that isn't on today's schedule still checks in, flagged "Not on schedule" on the scheduler, and always waits in the yard. The form clears itself after each driver and after 2 minutes of no use.

## Logo

Settings → **Logo** → Upload logo (PNG, JPG, SVG or WebP). It shows on the schedule, History, Settings, the TV and the iPad. It's saved in the `data` folder, so updates don't remove it.

## Doors

Doors are listed in `config.json` (`doors.numbers`), with which ones are dry and which are the big-load doors. Change that list and restart to add or remove doors. Taking a door out of service for a while is done on the Settings page instead.

Other computers on the same network can open it at `http://<this-pc's-IP>:3000/`. Windows may ask whether to allow Node.js through the firewall the first time: allow it on **private** networks.

## Where things live

```
server.js        The web server: pages, the API and live updates
export.js        Builds the Excel file for Email schedule
db.js            The database: tables, rules (door checks, undo) and every query
config.json      Port, time zone, the doors (20-33, dry 30-33) and first-run defaults
public/          The pages (scheduler, settings, tv, checkin) plus shared styles, font and helpers
tools/           import-excel.js for the one-time Excel import
data/            receiving.db, the live database (one file)
backups/         Nightly copies of the database
tests/           Automatic checks: run "npm test"
```

## History

The History page (top menu, needs the PIN) searches past days by date range and by vendor, carrier, PO or driver. The tiles at the top show trucks, done, average time on site, trucks over the overdue limit, on-time arrivals and no-shows. **Export to Excel** downloads exactly what is on screen.

## Backing up and restoring

The app copies its database every night after 2 AM into the `backups` folder and keeps 30 days. If the PC was off at 2 AM, it makes the copy as soon as it starts. Settings has a **Back up now** button and shows when the last copy was made.

To also keep a copy off the PC, put a folder path in `config.json` under `backup` → `extraFolder`, for example a OneDrive folder: `"extraFolder": "C:\\Users\\you\\OneDrive\\Receiving backups"`. The hour and the days to keep are there too.

To restore: close the app's black window, drag a file from `backups` (named `receiving-YYYY-MM-DD.db`) onto `restore.bat`, then double-click `start.bat`. The database you replaced is kept in `data` as `receiving-before-restore-<date>.db` in case you change your mind.

## How it fits together

- **Server.** One small Node.js program. Every page talks to it over the local network.
- **Database.** SQLite, a single file. Every time is stored with its full date (never just a time), so the dwell timer can't count back to 1899 like the old board did.
- **Live updates.** Each open page keeps a connection to `/events`. When anything changes, the server sends a short "changed" note and every page reloads its data, usually in under a second. Pages also refresh every 30 seconds as a safety net.
- **Undo.** Every change is written to an audit log with the before and after, which is how Undo works and how you can tell who changed what.
- **PIN.** The schedule and settings ask for the PIN once per computer. Changing the PIN signs everyone out.

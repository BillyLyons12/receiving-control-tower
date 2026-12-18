# Go-live setup

Do these once, in order. Plan on about an hour. Steps marked **(IT)** may need whoever manages the network or the PC if you don't have the access.

## 0. For IT (application allowlisting, firewall)

Share this section with IT before setup.

- **The only program that runs is Node.js** (`node.exe`, the current LTS version from nodejs.org, signed by the OpenJS Foundation). The app itself is JavaScript, HTML and CSS files in its folder (for example `C:\ReceivingControlTower`), which Node reads. There are no other executables or compiled add-ons. The database uses SQLite built into Node.
- **Network:** it listens on TCP port **3000** so the dock iPad and the scheduler's laptop can reach it on the local network. It makes no outbound connections. `setup.bat` downloads the JavaScript packages from the npm registry once, at install.
- **Runs as:** a scheduled task named "Receiving Control Tower" under the SYSTEM account, started at boot (`install-autostart.bat` creates it, `remove-autostart.bat` removes it).
- **Data:** one SQLite file, `data\receiving.db`, with nightly copies in `backups\`. It holds the receiving schedule, driver names, companies and phone numbers. No passwords except the scheduler PIN, which is stored hashed.
- **Source code:** a private GitHub repository, available to IT on request.

## 1. The ThinkCentre

1. Install **Node.js LTS** from <https://nodejs.org> (all default options).
2. Put the app folder somewhere permanent, like `C:\ReceivingControlTower`. Not Downloads or the Desktop.
3. Double-click **setup.bat**.
4. If you've been testing with `start.bat`, close its black window.
5. Double-click **install-autostart.bat** and click **Yes** when Windows asks for permission. It:
   - makes the app start whenever the PC turns on, before anyone logs in, and restart within 5 minutes if it ever stops,
   - opens the firewall so the iPad and the scheduler's laptop can reach it,
   - sets the PC to never sleep and never turn off the screen.
   
   It ends with "The app is running" in green. From now on there's no black window; messages go to `logs\app.log`.
6. Open <http://localhost:3000/settings>. The **Addresses** box lists the addresses to type on the iPad and the scheduler's laptop.
7. **(IT)** Ask for the ThinkCentre to always get the same network address (a "DHCP reservation" on the router or network). Without it, the number-style address can change after a power outage and the iPad loses the app. The `name.local` address in Settings usually keeps working either way, but the fixed number is the safe choice.
8. **Power back on after an outage (BIOS).** Restart the PC and tap **F1** while the Lenovo logo shows. Look under **Power** for **After Power Loss** and set it to **Power On**. Press **F10** to save and exit. Now a power cut doesn't leave the dock without its system.
9. **Windows Update.** Settings → Windows Update → Advanced options → **Active hours**: set them to cover your receiving hours (for example 4 AM to 8 PM) so it never restarts mid-shift.

## 2. The TV

The TV shows the ThinkCentre's screen, so someone has to be signed in to Windows for it to show the dashboard. Best is a Windows account used only for the TV that signs in by itself.

1. **(IT)** Make the PC sign in by itself. On Windows 11: Settings → Accounts → Sign-in options → turn off "For improved security, only allow Windows Hello sign-in". Then press Win+R, type `netplwiz`, uncheck "Users must enter a user name and password", click OK and type the password. If that checkbox isn't there (company-managed PCs), IT can do it with Microsoft's free **Autologon** tool.
2. Settings → Accounts → Sign-in options → "If you've been away, when should Windows require you to sign in again?" → **Never**.
3. Press Win+R, type `shell:startup`, and put a shortcut to **tv-kiosk.bat** in the folder that opens.
4. On the TV itself: turn off its own "auto power off" or "eco" sleep timer, and set it to come on to the HDMI input the PC uses.
5. Restart the PC to test. It should sign in and bring up the dashboard full screen with no one touching it. Alt+F4 gets out of full screen.

## 3. The iPad at the gate

1. Connect it to the same Wi-Fi as the ThinkCentre.
2. In **Safari**, type the iPad address from Settings (like `http://192.168.1.50:3000/checkin`).
3. **Share** → **Add to Home Screen** → **Add**. From now on, open it from that icon.
4. Settings → Display & Brightness → **Auto-Lock → Never**. Keep it on its charger.
5. Lock it to the check-in page: Settings → Accessibility → **Guided Access → On**, and set a passcode only the office knows. Open the check-in icon, triple-click the top (or home) button, and tap **Start**. Triple-click and enter the passcode to get out.
6. Test it: check in as a pick-up with no PO, then delete that row on the schedule.

## 4. The scheduler's laptop

Open the schedule address from Settings (like `http://192.168.1.50:3000/`) in Edge or Chrome, enter the PIN once, and bookmark it. It stays signed in.

## 5. Before the first real day: test it

- [ ] Restart the ThinkCentre. Within 2 minutes the TV shows the dashboard and the iPad page works, with no one touching anything.
- [ ] Pull the ThinkCentre's power cord, plug it back in. It turns on by itself and comes back like above.
- [ ] Settings → **Back up now** works and shows today's date.
- [ ] Change the PIN from 1234 to your own.
- [ ] Add receivers and email recipients in Settings.

## Everyday tasks

| To do this | Do this |
|---|---|
| Stop the app | Double-click **stop-app.bat**. It stays off until the next step. |
| Start it again, or after an update | Double-click **restart-app.bat**. |
| Install an update | stop-app.bat → copy the files from the new zip into the app folder, replacing the old ones (your data and backups are kept) → setup.bat → restart-app.bat |
| Restore a backup | stop-app.bat → drag a file from `backups` onto **restore.bat** → restart-app.bat |
| See what went wrong | Open `logs\app.log` in Notepad. |
| Stop it starting with Windows | Double-click **remove-autostart.bat**. Then use start.bat by hand. |

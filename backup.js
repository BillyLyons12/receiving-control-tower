// Nightly backups of the database.
//
// Once a day (after the hour set in config.json, 2 AM to start) the server
// copies data/receiving.db to the backups folder as receiving-YYYY-MM-DD.db,
// and also to "extraFolder" if one is set (point that at a OneDrive or
// SharePoint-synced folder so a copy lives off this PC). Copies older than
// keepDays are deleted. If the PC was off at 2 AM, the backup runs as soon
// as the app is back up.
const fs = require('fs');
const path = require('path');
const T = require('./public/shared/time');

function start(db, config, log = console.log) {
  const cfg = { folder: 'backups', extraFolder: '', keepDays: 30, hour: 2, ...(config.backup || {}) };
  const folders = [path.resolve(__dirname, cfg.folder), cfg.extraFolder ? path.resolve(cfg.extraFolder) : null].filter(Boolean);
  const status = { last: null, lastFile: null, error: null, folders };

  // Find the newest backup already on disk, so "last backup" survives restarts.
  try {
    const files = fs.readdirSync(folders[0]).filter((f) => /^receiving-\d{4}-\d\d-\d\d\.db$/.test(f)).sort();
    if (files.length) {
      const f = files[files.length - 1];
      status.lastFile = f;
      status.last = T.stamp(fs.statSync(path.join(folders[0], f)).mtime);
    }
  } catch { /* folder not made yet */ }

  async function runBackup(reason = 'nightly') {
    const name = `receiving-${T.dateKey()}.db`;
    const saved = [];
    try {
      for (const dir of folders) {
        fs.mkdirSync(dir, { recursive: true });
        const tmp = path.join(dir, name + '.part');
        await db.backup(tmp);                       // safe copy while the app is running
        fs.renameSync(tmp, path.join(dir, name));
        saved.push(dir);
        prune(dir);
      }
      status.last = T.stamp(); status.lastFile = name; status.error = null;
      log(`Backup (${reason}) saved: ${name} in ${saved.join(' and ')}`);
    } catch (e) {
      status.error = `Backup failed: ${e.message}`;
      log(status.error);
    }
    return { ...status };
  }

  function prune(dir) {
    const cutoff = T.addDays(T.dateKey(), -cfg.keepDays);
    for (const f of fs.readdirSync(dir)) {
      const m = /^receiving-(\d{4}-\d\d-\d\d)\.db$/.exec(f);
      if (m && m[1] < cutoff) fs.unlinkSync(path.join(dir, f));
    }
  }

  // Check every 10 minutes: past the backup hour and no backup yet today? Make one.
  function tick() {
    const now = T.now();
    const doneToday = status.lastFile === `receiving-${T.dateKey()}.db`;
    if (!doneToday && now.getHours() >= cfg.hour) runBackup('nightly');
  }
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 10 * 60 * 1000).unref();

  return { runBackup, status: () => ({ ...status, keepDays: cfg.keepDays }) };
}

module.exports = { start };

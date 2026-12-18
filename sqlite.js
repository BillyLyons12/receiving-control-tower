// Opens the database with the SQLite engine built into Node (node:sqlite), so the
// app needs no extra compiled programs: only node.exe itself has to be allowed to run.
// It adds the three helpers the rest of the app uses: transaction(), pragma() and backup().

// Node labels its built-in SQLite "experimental" and prints a warning on every start.
// It works fine for this app, so keep that one message out of the window and the log.
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  if (String(warning && warning.message || warning).includes('SQLite')) return;
  return emitWarning.call(process, warning, ...rest);
};
const sqlite = require('node:sqlite');
process.emitWarning = emitWarning;

function openDatabase(file, options = {}) {
  const db = new sqlite.DatabaseSync(file, options);
  let depth = 0;

  // Runs fn as one all-or-nothing change. Works when nested, too.
  db.transaction = (fn) => (...args) => {
    const sp = `sp${depth}`;
    db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    depth++;
    try {
      const result = fn(...args);
      depth--;
      db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return result;
    } catch (e) {
      depth--;
      db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    }
  };

  // db.pragma('user_version', { simple: true }) returns the plain value.
  db.pragma = (text, { simple } = {}) => {
    const rows = db.prepare(`PRAGMA ${text}`).all();
    return simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows;
  };

  // Safe copy of the whole database while the app keeps running.
  db.backup = (dest) => sqlite.backup(db, dest);

  return db;
}

module.exports = { openDatabase };

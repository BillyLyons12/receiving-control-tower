// FL Receiving Control Tower: the web server.
// Start it with "npm start" (or the Windows service). Pages:
//   /           Scheduler (PIN)        /checkin   Driver check-in (iPad)
//   /tv         TV dashboard           /settings  Settings (PIN)
const path = require('path');
const fs = require('fs');
const config = require('./config.json');

// When the PC starts the app by itself (install-autostart.bat) there is no window,
// so "--log" sends messages to logs\app.log instead. The file is kept under 5 MB.
if (process.argv.includes('--log')) {
  const dir = path.join(__dirname, 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'app.log');
  try { if (fs.statSync(file).size > 5e6) fs.renameSync(file, file + '.old'); } catch { /* no log yet */ }
  const out = fs.createWriteStream(file, { flags: 'a' });
  const write = (...a) => out.write(`${new Date().toLocaleString('en-US', { timeZone: config.timezone })}  ${a.join(' ')}\n`);
  console.log = write; console.error = write;
  process.on('uncaughtException', (e) => { write('CRASH', e.stack || e); process.exit(1); });
}
process.env.TZ = config.timezone; // all times are local dock time

const express = require('express');
const T = require('./public/shared/time');
const store = require('./db').open(config);

const app = express();
app.use(express.json({ limit: '1mb' }));

// ---------- Live updates (Server-Sent Events) ----------
// Every open page keeps /events open. When anything changes we send a small
// "changed" note and the pages fetch fresh data.
const clients = new Set();
app.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  clients.add(res);
  req.on('close', () => clients.delete(res));
});
function broadcast(what, extra = {}) {
  const msg = `event: changed\ndata: ${JSON.stringify({ what, ...extra, at: T.stamp() })}\n\n`;
  for (const c of clients) c.write(msg);
}
// A comment every 20 s keeps the connection from being closed by the network.
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000).unref();

// ---------- PIN sign-in ----------
function readToken(req) {
  const m = /(?:^|;\s*)rct_session=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return m && m[1];
}
function needPin(req, res, next) {
  if (store.validSession(readToken(req))) return next();
  res.status(401).json({ error: 'Please enter the PIN.' });
}
app.post('/api/login', (req, res) => {
  const token = store.login(String(req.body.pin || ''));
  if (!token) return res.status(401).json({ error: 'Wrong PIN. Try again.' });
  // Remembered on this device for 5 years (until the PIN changes).
  res.set('Set-Cookie', `rct_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${5 * 365 * 86400}`);
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => res.json({ signedIn: store.validSession(readToken(req)) }));

// Small wrapper: run the handler, send its result as JSON, and turn errors
// into a plain message the page can show.
const handle = (fn) => (req, res) => {
  try {
    const out = fn(req, res);
    res.json(out === undefined ? { ok: true } : out);
  } catch (e) {
    if (!/^[A-Z]/.test(e.message)) console.error(e);
    res.status(400).json({ error: e.message });
  }
};
const page = (req) => req.get('X-Page') || 'api';
const id = (req) => Number(req.params.id);

// ---------- Load an Excel schedule (drop box on the schedule page) ----------
// ?dry=1 only reports what would be added; without it the trucks are saved.
const importer = require('./tools/import-excel');
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
app.post('/api/import', needPin, express.raw({ type: [XLSX_TYPE, 'application/octet-stream'], limit: '15mb' }), async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length < 4 || req.body.toString('latin1', 0, 2) !== 'PK') {
      return res.status(400).json({ error: 'That isn\'t an Excel .xlsx file. If it\'s an old .xls, open it in Excel and Save As .xlsx.' });
    }
    const sheet = await importer.readSheet(req.body);
    const r = importer.importSheet(store, sheet, { dry: req.query.dry === '1' });
    if (!r.dry && (r.added || r.fullDays.length)) broadcast('loads', {});
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: 'Could not read that file: ' + e.message });
  }
});

// ---------- Company logo (uploaded on the Settings page, kept in data/) ----------
const LOGO_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/webp': 'webp' };
const dataDir = path.dirname(path.resolve(__dirname, config.database === ':memory:' ? 'data/x' : config.database));
function logoFile() {
  for (const ext of Object.values(LOGO_TYPES)) {
    const f = path.join(dataDir, 'logo.' + ext);
    if (fs.existsSync(f)) return f;
  }
  // Nothing uploaded: use the Chef's Warehouse logo that ships with the app.
  const built = path.join(__dirname, 'public', 'shared', 'logo-default.png');
  return fs.existsSync(built) ? built : null;
}
const uploadedLogo = () => logoFile() && !logoFile().endsWith('logo-default.png');
const logoVersion = () => { const f = logoFile(); return f ? Math.round(fs.statSync(f).mtimeMs).toString(36) : null; };
app.get('/logo', (req, res) => {
  const f = logoFile();
  if (!f) return res.status(404).end();
  res.set('Cache-Control', 'no-cache');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'"); // an SVG can't run scripts
  res.sendFile(f);
});
app.post('/api/logo', needPin, express.raw({ type: Object.keys(LOGO_TYPES), limit: '3mb' }), (req, res) => {
  const ext = LOGO_TYPES[String(req.headers['content-type'] || '').split(';')[0]];
  if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Pick a PNG, JPG, SVG or WebP image under 3 MB.' });
  fs.mkdirSync(dataDir, { recursive: true });
  for (const e of Object.values(LOGO_TYPES)) fs.rmSync(path.join(dataDir, 'logo.' + e), { force: true });
  fs.writeFileSync(path.join(dataDir, 'logo.' + ext), req.body);
  broadcast('settings', {});
  res.json({ ok: true, logo: logoVersion(), custom: true });
});
app.delete('/api/logo', needPin, (req, res) => {
  for (const e of Object.values(LOGO_TYPES)) fs.rmSync(path.join(dataDir, 'logo.' + e), { force: true });
  broadcast('settings', {});
  res.json({ ok: true, logo: logoVersion(), custom: false });
});

// ---------- Read-only data (used by every page, including the TV) ----------
// Changes each time the server starts, so the TV reloads itself after an update.
const VERSION = T.stamp();
app.get('/api/board', handle(() => ({
  version: VERSION,
  doorLabel: config.doors.label,
  now: T.stamp(),
  today: T.dateKey(),
  settings: store.getSettings(),
  doors: store.doors(),
  onSite: store.onSite(),
  recentOut: store.recentOut(3),
  doneToday: store.doneToday(),
  receivers: store.receiverStats(),
  logo: logoVersion(),
  logoCustom: !!uploadedLogo(),
})));

// ---------- Driver check-in (iPad, no PIN) ----------
app.get('/api/checkin/lookup', handle((req) => store.lookup(req.query.q)));
app.post('/api/checkin', (req, res) => {
  try {
    const r = store.driverCheckIn(req.body || {});
    if (r.result !== 'already') broadcast('loads', { date: r.load.sched_date });
    // Only what the confirmation screen needs goes back to the iPad.
    res.json({ result: r.result, door: r.load.status === 'door' ? r.load.door : null, vendor: r.load.vendor });
  } catch (e) {
    if (!e.code) console.error(e);
    res.status(400).json({ error: e.message, field: e.code || null });
  }
});

// ---------- Scheduler data ----------
app.get('/api/day/:date', needPin, handle((req) => {
  const date = req.params.date;
  const strip = T.businessDays(T.dateKey(), 5);
  const from = [strip[0], date].sort()[0], to = [strip[strip.length - 1], date].sort()[1];
  return {
    now: T.stamp(),
    today: T.dateKey(),
    day: store.getDay(date),
    loads: store.loadsForDate(date),
    strip: store.dayStrip(from, to),
    doors: store.doors(),
    onSite: store.onSite(),
    settings: store.getSettings(),
  };
}));
app.get('/api/strip', needPin, handle((req) => store.dayStrip(String(req.query.from), String(req.query.to))));

app.post('/api/loads', needPin, handle((req) => {
  const load = store.createLoad(req.body, page(req));
  broadcast('loads', { date: load.sched_date });
  return { load, duplicates: store.duplicatePos(load.sched_date, load.pos, load.id) };
}));
app.patch('/api/loads/:id', needPin, handle((req) => {
  const before = store.getLoad(id(req));
  const load = store.updateLoad(id(req), req.body, page(req));
  broadcast('loads', { date: load.sched_date, from: before && before.sched_date });
  return { load, duplicates: store.duplicatePos(load.sched_date, load.pos, load.id) };
}));
app.delete('/api/loads/:id', needPin, handle((req) => {
  const load = store.deleteLoad(id(req), page(req));
  broadcast('loads', { date: load.sched_date });
  return { ok: true };
}));
app.post('/api/loads/:id/checkin', needPin, handle((req) => {
  const load = store.checkIn(id(req), {}, page(req));
  broadcast('loads', { date: load.sched_date });
  return { load };
}));
app.post('/api/loads/:id/assign', needPin, handle((req) => {
  const load = store.assignDoor(id(req), Number(req.body.door), page(req));
  broadcast('loads', { date: load.sched_date });
  return { load };
}));
app.post('/api/loads/:id/checkout', needPin, handle((req) => {
  const load = store.checkOut(id(req), page(req));
  broadcast('loads', { date: load.sched_date });
  return { load };
}));
app.post('/api/loads/:id/copy', needPin, handle((req) => {
  const src = store.getLoad(id(req));
  if (!src) throw new Error('That load no longer exists.');
  const keep = ['appt_time', 'pos', 'vendor', 'carrier', 'pallets', 'temp', 'cases', 'load_type', 'source', 'notes'];
  const fields = Object.fromEntries(keep.map((k) => [k, src[k]]));
  if (fields.appt_time === null) fields.appt_time = 'no appt';
  const load = store.createLoad({ ...fields, sched_date: req.body.date }, page(req));
  broadcast('loads', { date: load.sched_date });
  return { load };
}));
app.post('/api/undo', needPin, handle((req) => {
  const out = store.undoLast(page(req));
  broadcast('loads', out);
  return out;
}));
app.put('/api/days/:date', needPin, handle((req) => {
  const day = store.setDay(req.params.date, req.body, page(req));
  broadcast('days', { date: day.date });
  return day;
}));

// ---------- Email schedule: the Excel file ----------
// GET /api/export/schedule?days=2026-12-18,2026-12-21
const exporter = require('./export');
app.get('/api/export/schedule', needPin, async (req, res) => {
  try {
    const days = String(req.query.days || '').split(',').filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)).sort();
    if (!days.length || days.length > 31) return res.status(400).json({ error: 'Pick at least one day.' });
    const buf = await exporter.buildSchedule(days.map((date) => ({ date, day: store.getDay(date), loads: store.loadsForDate(date) })));
    const name = exporter.fileName(days);
    // ?as=email: a ready-to-send Outlook email with the Excel file attached.
    if (req.query.as === 'email') {
      const eml = require('./email').buildEml({
        to: String(req.query.to || '').split(','), subject: req.query.subject, body: req.query.body,
        attachment: { name, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: Buffer.from(buf) },
      });
      const emlName = name.replace(/\.xlsx$/, '.eml');
      res.set({ 'Content-Type': 'message/rfc822',
        'Content-Disposition': `attachment; filename="${emlName}"; filename*=UTF-8''${encodeURIComponent(emlName)}` });
      return res.send(eml);
    }
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    });
    res.send(Buffer.from(buf));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Couldn't build the Excel file. Please try again." });
  }
});

// ---------- History ----------
app.get('/api/history', needPin, handle((req) => store.history({ from: String(req.query.from), to: String(req.query.to), q: req.query.q })));
app.get('/api/history/export', needPin, async (req, res) => {
  try {
    const from = String(req.query.from), to = String(req.query.to);
    const h = store.history({ from, to, q: req.query.q, limit: 100000 });
    const buf = await exporter.buildHistory(h.rows);
    const name = `Receiving history ${from} to ${to}.xlsx`;
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"` });
    res.send(Buffer.from(buf));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------- Backups ----------
const backups = require('./backup').start(store.db, config);
app.get('/api/backup', needPin, handle(() => backups.status()));
app.post('/api/backup', needPin, async (req, res) => {
  const s = await backups.runBackup('by hand');
  if (s.error) return res.status(500).json({ error: s.error });
  res.json(s);
});

// ---------- Settings ----------
app.get('/api/settings', needPin, handle(() => ({ settings: store.getSettings(), doors: store.doors(), recipients: store.recipients() })));
app.put('/api/settings', needPin, handle((req) => { const s = store.updateSettings(req.body, page(req)); broadcast('settings'); return s; }));
app.put('/api/doors/:number', needPin, handle((req) => { const d = store.setDoor(Number(req.params.number), req.body); broadcast('doors'); return d; }));
app.get('/api/recipients', needPin, handle(() => store.recipients()));
app.post('/api/recipients', needPin, handle((req) => store.addRecipient(req.body)));
app.delete('/api/recipients/:id', needPin, handle((req) => store.removeRecipient(id(req))));

// ---------- Pages ----------
const pub = path.join(__dirname, 'public');
app.use('/shared', express.static(path.join(pub, 'shared')));
app.get('/', (req, res) => res.sendFile(path.join(pub, 'scheduler', 'index.html')));
app.use('/scheduler', express.static(path.join(pub, 'scheduler')));
app.use('/settings', express.static(path.join(pub, 'settings')));
app.get('/tv', (req, res) => res.sendFile(path.join(pub, 'tv', 'index.html')));
app.use('/tv', express.static(path.join(pub, 'tv')));

// Pages still to come show a friendly note instead of an error.
app.get('/checkin', (req, res) => res.sendFile(path.join(pub, 'checkin', 'index.html')));
app.use('/checkin', express.static(path.join(pub, 'checkin')));
app.get('/history', (req, res) => res.sendFile(path.join(pub, 'history', 'index.html')));
app.use('/history', express.static(path.join(pub, 'history')));

// This PC's network addresses, so the laptop and iPad know where to go.
function addresses() {
  const os = require('os');
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  return { port: config.port, name: os.hostname(), ips };
}
app.get('/api/addresses', needPin, (req, res) => res.json(addresses()));

const server = app.listen(config.port, () => {
  console.log(`Receiving Control Tower running at http://localhost:${config.port}/`);
  const { ips } = addresses();
  for (const ip of ips) {
    console.log(`  Scheduler: http://${ip}:${config.port}/    iPad: http://${ip}:${config.port}/checkin`);
  }
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\nThe app is already running (something is using port ${config.port}).`);
    console.error('If you ran install-autostart.bat, it is already running in the background: just open http://localhost:' + config.port + '/');
    console.error('Otherwise close the other black window, then start again.\n');
  } else console.error(e);
  process.exit(1);
});

module.exports = { app, store };

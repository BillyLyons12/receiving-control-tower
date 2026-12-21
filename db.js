// Database setup and every query the app runs.
// The database is one SQLite file (data/receiving.db). Back it up by copying it.
const path = require('path');
const crypto = require('crypto');
const { openDatabase } = require('./sqlite');
const T = require('./public/shared/time');
const Doors = require('./public/shared/doors');

const STATUSES = ['expected', 'yard', 'door', 'out', 'cancelled', 'noshow'];
const TEMPS = ['REF', 'DRY', 'FRZ'];

// Fields the scheduler (or the API) may change on a load.
const EDITABLE = ['sched_date', 'appt_time', 'pos', 'vendor', 'carrier', 'pallets', 'temp', 'cases',
  'load_type', 'source', 'status', 'unscheduled', 'driver_name', 'driver_company', 'driver_phone',
  'trailer', 'checkin_at', 'door', 'door_at', 'checkout_at', 'receiver', 'breakdown', 'notes'];

function open(config) {
  const file = config.database === ':memory:' ? ':memory:' : path.resolve(__dirname, config.database);
  const db = openDatabase(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db, config);
  return makeApi(db, config);
}

// ---------- Schema ----------
// Each migration runs once, in order. To change the schema later, add a new
// entry at the end; never edit one that has already shipped.
const MIGRATIONS = [
  `CREATE TABLE loads (
     id INTEGER PRIMARY KEY,
     sched_date TEXT NOT NULL,            -- 2026-12-18
     appt_time TEXT,                      -- 14:00, or NULL for "No appt"
     pos TEXT NOT NULL DEFAULT '',        -- 1272033/1264377 as typed
     vendor TEXT NOT NULL DEFAULT '',
     carrier TEXT NOT NULL DEFAULT '',    -- blank = same as vendor
     pallets INTEGER,
     temp TEXT,                           -- REF / DRY / FRZ
     cases INTEGER,
     load_type TEXT NOT NULL DEFAULT 'delivery',  -- delivery / pickup
     source TEXT,                         -- email / phone / dockvue / walk-in
     status TEXT NOT NULL DEFAULT 'expected',
     unscheduled INTEGER NOT NULL DEFAULT 0,
     driver_name TEXT, driver_company TEXT, driver_phone TEXT, trailer TEXT,
     checkin_at TEXT,                     -- full stamp: 2026-12-18T10:31:00
     door INTEGER,
     door_at TEXT,
     checkout_at TEXT,
     receiver TEXT,
     breakdown INTEGER NOT NULL DEFAULT 0,
     notes TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX loads_date ON loads(sched_date);
   CREATE INDEX loads_status ON loads(status);
   CREATE TABLE days (date TEXT PRIMARY KEY, is_full INTEGER NOT NULL DEFAULT 0, note TEXT);
   CREATE TABLE doors (number INTEGER PRIMARY KEY, in_service INTEGER NOT NULL DEFAULT 1,
     label TEXT, zone TEXT NOT NULL DEFAULT 'cold');   -- zone: cold (REF/FRZ) or dry
   CREATE TABLE recipients (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
     default_on INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE audit_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, page TEXT, action TEXT NOT NULL,
     load_id INTEGER, before TEXT, after TEXT, undone INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX audit_load ON audit_log(load_id);
   CREATE TABLE sessions (token TEXT PRIMARY KEY, created_at TEXT NOT NULL);`,
  // 2: big doors (20-22) vs small doors for auto-assign.
  `ALTER TABLE doors ADD COLUMN size TEXT NOT NULL DEFAULT 'small';`,
];

function migrate(db, config) {
  const version = db.pragma('user_version', { simple: true });
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  // Doors come from config.json. Doors no longer listed there are removed
  // (unless a truck is at one right now); new ones are added.
  const d = config.doors;
  const addDoor = db.prepare('INSERT OR IGNORE INTO doors (number, zone) VALUES (?, ?)');
  for (const n of d.numbers) addDoor.run(n, d.dry.includes(n) ? 'dry' : 'cold');
  db.prepare(`UPDATE doors SET zone = CASE WHEN number IN (${d.dry.map(Number).join(',') || 'NULL'}) THEN 'dry' ELSE 'cold' END,
    size = CASE WHEN number IN (${(d.big || []).map(Number).join(',') || 'NULL'}) THEN 'big' ELSE 'small' END`).run();
  const keep = d.numbers.map(Number).join(',');
  db.prepare(`DELETE FROM doors WHERE number NOT IN (${keep})
    AND number NOT IN (SELECT door FROM loads WHERE status = 'door' AND door IS NOT NULL)`).run();
  const addSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(config.defaults)) {
    if (k === 'scheduler_pin') addSetting.run('pin_hash', hashPin(String(v)));
    else addSetting.run(k, JSON.stringify(v));
  }
}

function hashPin(pin) {
  const salt = crypto.randomBytes(8).toString('hex');
  return salt + ':' + crypto.scryptSync(pin, salt, 32).toString('hex');
}
function checkPin(pin, stored) {
  const [salt, hash] = String(stored).split(':');
  const test = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(test), Buffer.from(hash));
}

// ---------- Cleaning input ----------
// Shapes whatever comes in (typed, imported, or from the iPad) into what we store.
// Throws an Error with a plain-English message if something can't be used.
function clean(fields) {
  const out = {};
  for (const k of EDITABLE) if (k in fields) out[k] = fields[k];
  const upper = (v) => (v == null ? '' : String(v).trim().replace(/\s+/g, ' ').toUpperCase());
  const int = (v, name) => {
    if (v === '' || v == null) return null;
    const n = Number(String(v).replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} has to be a number.`);
    return Math.round(n);
  };
  if ('sched_date' in out && !/^\d{4}-\d\d-\d\d$/.test(out.sched_date)) throw new Error('That date is not valid.');
  if ('appt_time' in out) {
    const t = T.parseApptTime(out.appt_time);
    if (t === undefined) throw new Error(`Can't read the time "${out.appt_time}". Try 7, 7:30, 2pm or no appt.`);
    out.appt_time = t;
  }
  if ('pos' in out) out.pos = String(out.pos ?? '').replace(/\s+/g, '').replace(/[,;\\]+/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
  if ('vendor' in out) out.vendor = upper(out.vendor);
  if ('carrier' in out) out.carrier = upper(out.carrier);
  if ('pallets' in out) out.pallets = int(out.pallets, 'Pallets');
  if ('cases' in out) out.cases = int(out.cases, 'Cases');
  if ('temp' in out) {
    let t = upper(out.temp);
    if (t.startsWith('RE')) t = 'REF';          // catches "REDF", "REEF"
    else if (t.startsWith('FR') || t.startsWith('FZ')) t = 'FRZ';
    else if (t.startsWith('DR')) t = 'DRY';
    if (t && !TEMPS.includes(t)) throw new Error('Temp has to be REF, DRY or FRZ.');
    out.temp = t || null;
  }
  if ('load_type' in out) out.load_type = /pick/i.test(out.load_type) ? 'pickup' : 'delivery';
  if ('status' in out && !STATUSES.includes(out.status)) throw new Error('Unknown status.');
  if ('door' in out) out.door = out.door === '' || out.door == null ? null : int(out.door, 'Door');
  if ('receiver' in out) out.receiver = upper(out.receiver) || null;
  for (const b of ['breakdown', 'unscheduled']) if (b in out) out[b] = out[b] === true || out[b] === 1 || /^(y|yes|true|1)$/i.test(String(out[b])) ? 1 : 0;
  for (const s of ['driver_name', 'driver_company', 'driver_phone', 'trailer', 'notes', 'source']) {
    if (s in out) out[s] = out[s] == null ? null : String(out[s]).trim() || null;
  }
  return out;
}

// ---------- Queries ----------
function makeApi(db, config) {
  const q = {
    load: db.prepare('SELECT * FROM loads WHERE id = ?'),
    loadsForDate: db.prepare(`SELECT * FROM loads WHERE sched_date = ?
      ORDER BY appt_time IS NULL, appt_time, id`),
    onSite: db.prepare(`SELECT * FROM loads WHERE status IN ('yard','door') ORDER BY checkin_at`),
    recentOut: db.prepare(`SELECT * FROM loads WHERE status = 'out' ORDER BY checkout_at DESC LIMIT ?`),
    receiverLoads: db.prepare(`SELECT receiver, status, cases, checkin_at, door_at, checkout_at FROM loads
      WHERE receiver IS NOT NULL AND receiver != '' AND ((status = 'out' AND checkout_at >= ?) OR status = 'door')`),
    doneSince: db.prepare(`SELECT COUNT(*) AS n FROM loads WHERE status = 'out' AND checkout_at >= ?`),
    dayCounts: db.prepare(`SELECT sched_date AS date, COUNT(*) AS trucks, COALESCE(SUM(pallets),0) AS pallets
      FROM loads WHERE sched_date BETWEEN ? AND ? AND status NOT IN ('cancelled','noshow') GROUP BY sched_date`),
    days: db.prepare('SELECT * FROM days WHERE date BETWEEN ? AND ?'),
    day: db.prepare('SELECT * FROM days WHERE date = ?'),
    upsertDay: db.prepare(`INSERT INTO days (date, is_full, note) VALUES (@date, @is_full, @note)
      ON CONFLICT(date) DO UPDATE SET is_full = excluded.is_full, note = excluded.note`),
    doors: db.prepare('SELECT * FROM doors ORDER BY number'),
    settings: db.prepare('SELECT key, value FROM settings'),
    setSetting: db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`),
    recipients: db.prepare('SELECT * FROM recipients ORDER BY name'),
    audit: db.prepare(`INSERT INTO audit_log (at, page, action, load_id, before, after)
      VALUES (?, ?, ?, ?, ?, ?)`),
  };

  function audit(page, action, loadId, before, after) {
    q.audit.run(T.stamp(), page || null, action, loadId ?? null,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);
  }

  function getSettings() {
    const s = {};
    for (const r of q.settings.all()) if (r.key !== 'pin_hash') s[r.key] = JSON.parse(r.value);
    return s;
  }

  function duplicatePos(date, pos, exceptId) {
    const wanted = String(pos || '').split('/').filter(Boolean);
    if (!wanted.length) return [];
    const hits = [];
    for (const l of q.loadsForDate.all(date)) {
      if (l.id === exceptId || l.status === 'cancelled') continue;
      for (const p of l.pos.split('/')) if (wanted.includes(p)) hits.push(p);
    }
    return [...new Set(hits)];
  }

  // Door rules: must be a real, in-service door that nobody is at right now.
  function checkDoor(door, loadId) {
    const d = db.prepare('SELECT * FROM doors WHERE number = ?').get(door);
    if (!d) throw new Error(`There is no door ${door}.`);
    if (!d.in_service) throw new Error(`Door ${door} is out of service.`);
    const busy = db.prepare(`SELECT id, vendor FROM loads WHERE door = ? AND status = 'door' AND id != ?`).get(door, loadId);
    if (busy) throw new Error(`Door ${door} is taken by ${busy.vendor || 'another truck'}.`);
  }

  // Today's numbers for each receiver, for the TV.
  //   trucks = trucks they checked out today, cases = cases on those trucks,
  //   hours  = from their first truck at a door today to their last check-out
  //            (or to now while they still have a truck at a door).
  //   TPH = trucks / hours, CPH = cases / hours. Left blank until they've worked 30 minutes.
  function receiverStats() {
    const now = T.stamp();
    const by = new Map();
    for (const l of q.receiverLoads.all(T.dateKey() + 'T00:00:00')) {
      const r = by.get(l.receiver) || { receiver: l.receiver, trucks: 0, cases: 0, first: null, last: null, active: false };
      const start = l.door_at || l.checkin_at;
      if (start && (!r.first || start < r.first)) r.first = start;
      if (l.status === 'out') {
        r.trucks++;
        r.cases += l.cases || 0;
        if (!r.last || l.checkout_at > r.last) r.last = l.checkout_at;
      } else r.active = true;
      by.set(l.receiver, r);
    }
    return [...by.values()].map((r) => {
      const end = r.active ? now : r.last;
      const hours = r.first && end ? (T.fromStamp(end) - T.fromStamp(r.first)) / 3.6e6 : 0;
      const ok = hours >= 0.5;
      return { receiver: r.receiver, trucks: r.trucks, cases: r.cases, hours: Math.round(hours * 10) / 10, active: r.active,
        tph: ok ? Math.round((r.trucks / hours) * 10) / 10 : null, cph: ok ? Math.round(r.cases / hours) : null };
    }).sort((a, b) => b.trucks - a.trucks || b.cases - a.cases || a.receiver.localeCompare(b.receiver));
  }

  const api = {
    db, clean, STATUSES,

    getLoad: (id) => q.load.get(id),
    loadsForDate: (date) => q.loadsForDate.all(date),
    onSite: () => q.onSite.all(),
    recentOut: (n = 4) => q.recentOut.all(n),
    doneToday: () => q.doneSince.get(T.dateKey() + 'T00:00:00').n,
    receiverStats,
    doors: () => q.doors.all(),
    recipients: () => q.recipients.all(),
    getSettings,
    duplicatePos,

    // Truck counts and "Full" flags for a range of days (for the day strip).
    dayStrip(from, to) {
      const counts = Object.fromEntries(q.dayCounts.all(from, to).map((r) => [r.date, r]));
      const flags = Object.fromEntries(q.days.all(from, to).map((r) => [r.date, r]));
      return { counts, flags };
    },
    getDay: (date) => q.day.get(date) || { date, is_full: 0, note: null },
    setDay(date, fields, page) {
      const before = api.getDay(date);
      const after = { date, is_full: fields.is_full ? 1 : 0, note: fields.note ?? before.note ?? null };
      q.upsertDay.run(after);
      audit(page, 'day', null, before, after);
      return after;
    },

    createLoad(fields, page) {
      const f = clean(fields);
      if (!f.sched_date) throw new Error('A load needs a date.');
      if (!f.pos && !f.vendor) throw new Error('Type at least a PO or a vendor.');
      const now = T.stamp();
      const row = { status: 'expected', load_type: 'delivery', unscheduled: 0, breakdown: 0, ...f, created_at: now, updated_at: now };
      const cols = Object.keys(row);
      const info = db.prepare(`INSERT INTO loads (${cols.join(',')}) VALUES (${cols.map((c) => '@' + c).join(',')})`).run(row);
      const load = q.load.get(info.lastInsertRowid);
      audit(page, 'create', load.id, null, load);
      return load;
    },

    updateLoad(id, fields, page, action = 'edit') {
      const before = q.load.get(id);
      if (!before) throw new Error('That load no longer exists.');
      const f = clean(fields);
      if (!Object.keys(f).length) return before;
      if ('door' in f && f.door != null && f.door !== before.door) checkDoor(f.door, id);
      f.updated_at = T.stamp();
      db.prepare(`UPDATE loads SET ${Object.keys(f).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...f, id });
      const after = q.load.get(id);
      audit(page, action, id, before, after);
      return after;
    },

    // Removes a truck completely (for typos and duplicates). Undo puts it back.
    deleteLoad(id, page) {
      const before = q.load.get(id);
      if (!before) throw new Error('That load no longer exists.');
      db.prepare('DELETE FROM loads WHERE id = ?').run(id);
      audit(page, 'delete', id, before, null);
      return before;
    },

    // Scheduler (or a driver at the iPad) marks a truck as arrived.
    checkIn(id, driver, page) {
      const l = q.load.get(id);
      if (!l) throw new Error('That load no longer exists.');
      return api.updateLoad(id, { ...driver, checkin_at: l.checkin_at || T.stamp(), status: l.door ? 'door' : 'yard' }, page, 'checkin');
    },

    assignDoor(id, door, page) {
      const l = q.load.get(id);
      if (!l) throw new Error('That load no longer exists.');
      checkDoor(door, id);
      const now = T.stamp();
      return api.updateLoad(id, { door, door_at: now, status: 'door', checkin_at: l.checkin_at || now }, page, 'assign');
    },

    checkOut(id, page) {
      const l = q.load.get(id);
      if (!l) throw new Error('That load no longer exists.');
      if (l.status === 'out') return l;
      return api.updateLoad(id, { checkout_at: T.stamp(), status: 'out' }, page, 'checkout');
    },

    // ---------- History ----------
    // Trucks between two dates, optionally matching text (vendor, carrier,
    // PO, driver or company). Adds dwell minutes and whether they were on time.
    history({ from, to, q: text, limit = 2000 }) {
      if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to)) throw new Error('Pick a start and end date.');
      const like = '%' + String(text || '').trim().toUpperCase().replace(/[%_]/g, '') + '%';
      const rows = db.prepare(`SELECT * FROM loads WHERE sched_date BETWEEN ? AND ?
        AND (? = '%%' OR UPPER(vendor) LIKE ? OR UPPER(carrier) LIKE ? OR pos LIKE ? OR UPPER(COALESCE(driver_name,'')) LIKE ? OR UPPER(COALESCE(driver_company,'')) LIKE ?)
        ORDER BY sched_date DESC, appt_time IS NULL, appt_time, id LIMIT ?`)
        .all(from, to, like, like, like, like, like, like, limit + 1);
      const s = getSettings();
      const out = rows.slice(0, limit).map((l) => {
        const dwell = l.checkin_at ? T.minutesSince(l.checkin_at, l.checkout_at || undefined) : null;
        let onTime = null;
        if (l.checkin_at && l.appt_time) {
          const due = T.fromStamp(l.sched_date + 'T' + l.appt_time).getTime() + s.late_grace_min * 60000;
          onTime = T.fromStamp(l.checkin_at).getTime() <= due;
        }
        return { ...l, dwell, on_time: onTime };
      });
      const done = out.filter((l) => l.status === 'out' && l.dwell != null);
      const timed = out.filter((l) => l.on_time != null);
      const summary = {
        trucks: out.filter((l) => !['cancelled', 'noshow'].includes(l.status)).length,
        done: done.length,
        avg_dwell: done.length ? Math.round(done.reduce((a, l) => a + l.dwell, 0) / done.length) : null,
        over: done.filter((l) => l.dwell >= s.overdue_min).length,
        on_time_pct: timed.length ? Math.round((100 * timed.filter((l) => l.on_time).length) / timed.length) : null,
        no_shows: out.filter((l) => l.status === 'noshow').length,
      };
      return { rows: out, summary, truncated: rows.length > limit, overdue_min: s.overdue_min, warn_min: s.warn_min };
    },

    // ---------- Driver check-in (iPad) ----------
    // Today's trucks that match what the driver typed: 4+ digits of a PO, or
    // 3+ letters of the vendor/carrier. Only a few fields, and at most 5 rows.
    lookup(text) {
      const raw = String(text || '').trim();
      const digits = raw.replace(/\D/g, '');
      const words = raw.replace(/[^a-z]/gi, '').toUpperCase();
      const byPo = digits.length >= 4 && /^[\d\s/,.-]+$/.test(raw);
      const byName = !byPo && words.length >= 3;
      if (!byPo && !byName) return [];
      const rows = q.loadsForDate.all(T.dateKey()).filter((l) => !['cancelled', 'noshow', 'out'].includes(l.status));
      const hits = rows.filter((l) => byPo
        ? l.pos.split('/').some((p) => p.startsWith(digits))
        : (l.vendor + ' ' + l.carrier).replace(/[^A-Z]/g, '').includes(words));
      return hits.slice(0, 5).map((l) => ({ id: l.id, vendor: l.vendor, carrier: l.carrier !== l.vendor ? l.carrier : '',
        pos: l.pos, appt: T.formatAppt(l.appt_time), load_type: l.load_type, here: l.status === 'yard' || l.status === 'door' }));
    },

    // A driver checks in. Finds their truck on today's schedule (by the row they
    // tapped, or by any PO they typed), or adds an unscheduled one, then starts
    // the timer and, if auto-assign is on, gives them a door.
    driverCheckIn(f) {
      const name = String(f.driver_name || '').trim(), company = String(f.driver_company || '').trim();
      const posTyped = String(f.pos || '').split(/[^\d]+/).filter(Boolean);
      const pickup = f.load_type === 'pickup';
      const walkin = f.load_type === 'walkin';
      // Pick-ups and walk-ins usually have no PO (Billy, Dec 18 and 21). Deliveries still need one.
      if (!posTyped.length && !pickup && !walkin) throw Object.assign(new Error('PO number is required.'), { code: 'po' });
      if (!name) throw Object.assign(new Error('Your name is required.'), { code: 'name' });
      if (!company) throw Object.assign(new Error('Company is required.'), { code: 'company' });
      const today = T.dateKey();
      const driver = { driver_name: name, driver_company: company, driver_phone: f.driver_phone || null, trailer: f.trailer || null };

      return db.transaction(() => {
        const todays = q.loadsForDate.all(today).filter((l) => !['cancelled', 'noshow', 'out'].includes(l.status));
        let load = f.load_id ? todays.find((l) => l.id === Number(f.load_id)) : null;
        if (!load && posTyped.length) load = todays.find((l) => l.pos.split('/').some((p) => posTyped.includes(p)));
        if (!load && !posTyped.length && pickup) {
          // No PO: match today's waiting pick-ups by company name, but only if exactly one fits.
          const co = company.toUpperCase().replace(/[^A-Z0-9]/g, '');
          const fits = todays.filter((l) => l.load_type === 'pickup' && !['yard', 'door'].includes(l.status) && co.length >= 3 &&
            [l.vendor, l.carrier].some((v) => { const x = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return x.length >= 3 && (x.includes(co) || co.includes(x)); }));
          if (fits.length === 1) load = fits[0];
        }
        if (load && (load.status === 'yard' || load.status === 'door')) {
          return { result: 'already', load };
        }
        if (!load) {
          load = api.createLoad({ sched_date: today, appt_time: 'no appt', pos: posTyped.join('/'), vendor: company,
            carrier: company, load_type: f.load_type === 'pickup' ? 'pickup' : 'delivery', source: 'walk-in', unscheduled: true }, 'checkin');
        }
        const extra = f.load_type ? { load_type: f.load_type === 'pickup' ? 'pickup' : 'delivery' } : {};
        load = api.checkIn(load.id, { ...driver, ...extra }, 'checkin');
        const s = getSettings();
        // Trucks not on the schedule wait in the yard until the scheduler confirms them.
        if (s.auto_assign && !load.unscheduled) {
          const door = Doors.pickDoor(load, q.doors.all(), q.onSite.all(), s);
          if (door) load = api.assignDoor(load.id, door, 'checkin');
        }
        return { result: load.unscheduled ? 'unscheduled' : 'matched', load };
      })();
    },

    // Puts back the most recent change that hasn't been undone yet.
    undoLast(page) {
      const last = db.prepare(`SELECT * FROM audit_log WHERE undone = 0 AND action NOT IN ('undo','settings')
        ORDER BY id DESC LIMIT 1`).get();
      if (!last) throw new Error('Nothing to undo.');
      db.transaction(() => {
        const before = last.before ? JSON.parse(last.before) : null;
        if (last.action === 'day') {
          q.upsertDay.run(before);
        } else if (last.load_id != null) {
          if (!before) db.prepare('DELETE FROM loads WHERE id = ?').run(last.load_id);
          else {
            const cols = Object.keys(before).filter((k) => k !== 'id');
            db.prepare(`INSERT OR REPLACE INTO loads (id, ${cols.join(',')}) VALUES (@id, ${cols.map((c) => '@' + c).join(',')})`).run(before);
          }
        }
        db.prepare('UPDATE audit_log SET undone = 1 WHERE id = ?').run(last.id);
        audit(page, 'undo', last.load_id, last.after ? JSON.parse(last.after) : null, before);
      })();
      return { action: last.action, load_id: last.load_id, date: last.action === 'day' ? JSON.parse(last.before).date : null };
    },

    // Settings (the PIN is stored hashed and handled separately).
    updateSettings(fields, page) {
      const allowed = ['warn_min', 'overdue_min', 'late_grace_min', 'auto_assign', 'receivers', 'big_pallets'];
      const before = getSettings();
      for (const k of allowed) {
        if (!(k in fields)) continue;
        let v = fields[k];
        if (k === 'auto_assign') v = !!v;
        else if (k === 'receivers') v = (Array.isArray(v) ? v : String(v).split(/[,\n]/)).map((s) => String(s).trim().toUpperCase()).filter(Boolean);
        else { v = Number(v); if (!Number.isInteger(v) || v < 0 || v > 600) throw new Error(`${k} has to be a whole number of minutes.`); }
        q.setSetting.run(k, JSON.stringify(v));
      }
      if (fields.pin) {
        if (!/^\d{4,6}$/.test(String(fields.pin))) throw new Error('The PIN has to be 4 to 6 digits.');
        q.setSetting.run('pin_hash', JSON.stringify(hashPin(String(fields.pin))));
        db.prepare('DELETE FROM sessions').run(); // everyone signs in again with the new PIN
      }
      audit(page, 'settings', null, before, getSettings());
      return getSettings();
    },

    setDoor(number, fields) {
      const d = db.prepare('SELECT * FROM doors WHERE number = ?').get(number);
      if (!d) throw new Error(`There is no door ${number}.`);
      const next = { ...d, ...('in_service' in fields ? { in_service: fields.in_service ? 1 : 0 } : {}),
        ...('label' in fields ? { label: fields.label || null } : {}),
        ...('zone' in fields ? { zone: fields.zone === 'dry' ? 'dry' : 'cold' } : {}) };
      db.prepare('UPDATE doors SET in_service = @in_service, label = @label, zone = @zone WHERE number = @number').run(next);
      return next;
    },

    addRecipient({ name, email, default_on = true }) {
      email = String(email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('That email address does not look right.');
      db.prepare(`INSERT INTO recipients (name, email, default_on) VALUES (?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET name = excluded.name, default_on = excluded.default_on`)
        .run(String(name || email).trim(), email, default_on ? 1 : 0);
      return api.recipients();
    },
    removeRecipient(id) { db.prepare('DELETE FROM recipients WHERE id = ?').run(id); return api.recipients(); },

    // PIN sign-in. A device stays signed in until the PIN is changed.
    login(pin) {
      const row = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get();
      let stored = row.value;
      try { stored = JSON.parse(stored); } catch { /* first-run value is stored plain */ }
      if (!checkPin(pin, stored)) return null;
      const token = crypto.randomBytes(24).toString('hex');
      db.prepare('INSERT INTO sessions (token, created_at) VALUES (?, ?)').run(token, T.stamp());
      return token;
    },
    validSession: (token) => !!token && !!db.prepare('SELECT 1 FROM sessions WHERE token = ?').get(token),
  };
  return api;
}

module.exports = { open, clean, hashPin };

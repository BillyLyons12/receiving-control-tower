// One-time import of the old "SCHEDULE FOR OPA LOCKA.xlsx" into the database.
//
//   npm run import -- "C:\path\to\SCHEDULE FOR OPA LOCKA.xlsx"            (does it)
//   npm run import -- "C:\path\to\SCHEDULE FOR OPA LOCKA.xlsx" --dry-run  (just shows what it would do)
//
// Safe to run twice: a row already in the database (same day, POs and vendor) is skipped.
// It cleans up the sheet's habits on the way in: "10;00 AM" times, "PICK UP" typed in
// TIME IN, "NO APPT" rows, "REDF" temps, and the "NO MORE TRUCK FOR MONDAY 12/21
// FULLY BOOKED" lines (those mark the day full instead of becoming trucks).
const path = require('path');
const ExcelJS = require('exceljs');
const config = require('../config.json');
process.env.TZ = config.timezone;
const T = require('../public/shared/time');

// Header text in her sheet -> our field. Matching is loose so small header edits still work.
const HEADERS = [
  [/^day$/, 'day'], [/^date/, 'date'], [/^time$/, 'appt_time'], [/^po/, 'pos'], [/^vendor/, 'vendor'], [/^carri/, 'carrier'],
  [/^pallet|^plts/, 'pallets'], [/^temp/, 'temp'], [/^case/, 'cases'], [/^time\s*in/, 'time_in'],
  [/^time\s*out/, 'time_out'], [/^door/, 'door'], [/^rec|^rcvr/, 'receiver'], [/^break|^brkdn/, 'breakdown'],
];

function cellValue(c) {
  let v = c.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) v = v.result;                       // formula
    else if ('richText' in v) v = v.richText.map((r) => r.text).join('');
    else if ('text' in v) v = v.text;                      // hyperlink
  }
  return v;
}
// Excel keeps dates and times as UTC-based Date objects; read their parts as-is.
const asDate = (d) => `${d.getUTCFullYear()}-${T.pad(d.getUTCMonth() + 1)}-${T.pad(d.getUTCDate())}`;
const asTime = (d) => `${T.pad(d.getUTCHours())}:${T.pad(d.getUTCMinutes())}`;

// file: a path, or the file's bytes (when uploaded through the schedule page).
async function readSheet(file) {
  const wb = new ExcelJS.Workbook();
  if (Buffer.isBuffer(file)) await wb.xlsx.load(file);
  else await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('That file has no sheets in it.');
  let cols = null;
  const loads = [], fullDays = [], problems = [];
  let lastDate = null;

  ws.eachRow({ includeEmpty: false }, (row, n) => {
    const vals = row.values.map((_, i) => cellValue(row.getCell(i))); // 1-based
    if (!cols) {
      const map = {};
      vals.forEach((v, i) => {
        const h = String(v ?? '').trim().toLowerCase();
        const hit = HEADERS.find(([re]) => re.test(h));
        if (hit && !(hit[1] in map)) map[hit[1]] = i;
      });
      if ('pos' in map && 'vendor' in map) cols = map;
      return;
    }
    const get = (f) => (cols[f] ? vals[cols[f]] : null);
    const text = (f) => String(get(f) ?? '').trim();

    // "NO MORE TRUCK FOR MONDAY 12/21 FULLY BOOKED"
    const anyText = vals.map((v) => String(v ?? '')).join(' ');
    if (/fully\s*booked|no\s*more\s*truck/i.test(anyText) && !text('pos')) {
      const m = /(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/.exec(anyText);
      if (m && lastDate) {
        let y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +lastDate.slice(0, 4);
        if (!m[3] && +m[1] < +lastDate.slice(5, 7) - 6) y++;  // Dec sheet mentioning January
        fullDays.push({ date: `${y}-${T.pad(+m[1])}-${T.pad(+m[2])}`, note: anyText.replace(/\s+/g, ' ').trim() });
      } else problems.push(`Row ${n}: "full" note without a readable date, skipped.`);
      return;
    }

    const d = get('date');
    let date = d instanceof Date ? asDate(d) : null;
    if (!date && d) { const p = T.fromStamp(String(d)); date = p && T.dateKey(p); }
    if (date) lastDate = date;
    if (!text('pos') && !text('vendor')) return;  // blank spacer row
    if (!date) { problems.push(`Row ${n}: no date, skipped (${text('vendor')}).`); return; }

    // The DAY column and the date should agree; if not, flag it instead of guessing.
    const dayName = text('day').toUpperCase();
    const realDay = T.fromStamp(date).toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
    if (dayName && dayName !== realDay) problems.push(`Row ${n}: ${text('vendor')} says ${dayName} but ${date} is a ${realDay}. Imported on ${date}; move it if that's wrong.`);
    if (date < T.addDays(T.dateKey(), -180)) problems.push(`Row ${n}: ${text('vendor')} is dated ${date}, which looks like a typo'd year.`);

    const tRaw = get('appt_time');
    const appt = tRaw instanceof Date ? asTime(tRaw) : T.parseApptTime(tRaw);
    if (appt === undefined) problems.push(`Row ${n}: couldn't read time "${tRaw}", saved as No appt.`);

    const load = {
      sched_date: date,
      appt_time: appt || 'no appt',
      pos: text('pos'),
      vendor: text('vendor'),
      carrier: text('carrier'),
      pallets: get('pallets'),
      temp: text('temp'),
      cases: get('cases'),
      load_type: 'delivery',
      source: null,
      receiver: text('receiver') || null,
      breakdown: /^y/i.test(text('breakdown')),
    };
    // Pallets/cases typed as text ("N/A", "?") become blank.
    for (const k of ['pallets', 'cases']) if (load[k] != null && !Number.isFinite(Number(load[k]))) load[k] = null;

    // TIME IN held "PICK UP" in her sheet; a real time means the truck already came.
    const tin = get('time_in'), tout = get('time_out');
    if (/pick\s*up/i.test(String(tin ?? ''))) load.load_type = 'pickup';
    const inTime = tin instanceof Date ? asTime(tin) : (tin && T.parseApptTime(tin)) || null;
    const outTime = tout instanceof Date ? asTime(tout) : (tout && T.parseApptTime(tout)) || null;
    if (inTime) { load.checkin_at = `${date}T${inTime}:00`; load.status = 'yard'; }
    if (inTime && outTime) { load.checkout_at = `${date}T${outTime}:00`; load.status = 'out'; }
    const door = Number(get('door'));
    if (door && load.status) { load.door = door; if (load.status === 'yard') load.status = 'door'; }
    loads.push(load);
  });
  if (!cols) throw new Error("Couldn't find the header row (looking for PO'S and VENDORS columns).");
  return { loads, fullDays, problems };
}

// Adds the sheet's trucks to the schedule. Rows already there (same day, POs and vendor)
// are skipped, so the same sheet can be loaded again after she adds to it.
// dry: only report what would happen.
function importSheet(store, { loads, fullDays, problems }, { dry = false, page = 'import' } = {}) {
  const exists = store.db.prepare('SELECT 1 FROM loads WHERE sched_date = ? AND pos = ? AND vendor = ?');
  const seen = new Set();
  let added = 0, skipped = 0;
  const byDay = {};
  const run = () => {
    for (const l of loads) {
      const clean = store.clean(l);
      const key = [clean.sched_date, clean.pos, clean.vendor].join('|');
      if (seen.has(key) || exists.get(clean.sched_date, clean.pos, clean.vendor)) { skipped++; continue; }
      seen.add(key);
      byDay[clean.sched_date] = (byDay[clean.sched_date] || 0) + 1;
      if (!dry) store.createLoad(l, page);
      added++;
    }
    const newFull = fullDays.filter((f) => !store.getDay(f.date).is_full);
    if (!dry) for (const f of newFull) store.setDay(f.date, { is_full: true, note: f.note }, page);
    return newFull;
  };
  const newFull = dry ? run() : store.db.transaction(run)();   // all or nothing
  return { dry, added, skipped, days: Object.entries(byDay).sort().map(([date, n]) => ({ date, n })), fullDays: newFull, problems };
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { console.log('Usage: npm run import -- "path\\to\\schedule.xlsx" [--dry-run]'); process.exit(1); }

  const store = require('../db').open(config);
  const r = importSheet(store, await readSheet(path.resolve(file)), { dry });
  console.log(dry ? '\nDRY RUN, nothing saved.\n' : '\nImport finished.\n');
  for (const d of r.days) console.log(`  ${d.date}  ${d.n} truck${d.n === 1 ? '' : 's'}`);
  console.log(`\n  ${r.added} added, ${r.skipped} already there.`);
  for (const f of r.fullDays) console.log(`  ${f.date} marked full: "${f.note}"`);
  if (r.problems.length) { console.log('\nThings to check:'); r.problems.forEach((p) => console.log('  ' + p)); }
}

if (require.main === module) main().catch((e) => { console.error('Import failed: ' + e.message); process.exit(1); });
module.exports = { readSheet, importSheet };

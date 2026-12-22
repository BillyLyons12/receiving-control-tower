const test = require('node:test');
const assert = require('node:assert');
const config = { ...require('../config.json'), database: ':memory:' };
const db = require('../db');

test('load lifecycle, door rules and undo', () => {
  const s = db.open(config);
  assert.strictEqual(s.doors().length, 10);
  assert.deepStrictEqual(s.doors().filter((d) => d.zone === 'dry').map((d) => d.number), [31, 32]);
  const a = s.createLoad({ sched_date: '2026-12-18', appt_time: '10;00 AM', pos: '1272033 / 1264377', vendor: 'sirob', temp: 'redf', pallets: '3' });
  assert.strictEqual(a.appt_time, '10:00');
  assert.strictEqual(a.pos, '1272033/1264377');
  assert.strictEqual(a.vendor, 'SIROB');
  assert.strictEqual(a.temp, 'REF');
  assert.deepStrictEqual(s.duplicatePos('2026-12-18', '1264377'), ['1264377']);
  const b = s.createLoad({ sched_date: '2026-12-18', appt_time: 'no appt', pos: '1', vendor: 'X' });
  assert.strictEqual(b.appt_time, null);
  assert.strictEqual(s.assignDoor(a.id, 25).status, 'door');
  assert.throws(() => s.assignDoor(b.id, 25), /taken/);
  assert.throws(() => s.assignDoor(b.id, 30), /no door 30/);
  const out = s.checkOut(a.id);
  assert.strictEqual(out.status, 'out');
  assert.match(out.checkout_at, /^\d{4}-\d\d-\d\dT/);
  s.undoLast();
  assert.strictEqual(s.getLoad(a.id).status, 'door');
  s.undoLast(); s.undoLast();
  assert.strictEqual(s.getLoad(b.id), undefined);
  assert.throws(() => s.createLoad({ sched_date: '2026-12-18', appt_time: 'banana', vendor: 'X' }), /Can't read the time/);
});

test('PIN sign-in', () => {
  const s = db.open(config);
  assert.strictEqual(s.login('0000'), null);
  const t = s.login('1234');
  assert.ok(s.validSession(t));
  s.updateSettings({ pin: '9876' });
  assert.ok(!s.validSession(t));
  assert.ok(s.login('9876'));
});

test('driver check-in: match, unscheduled, already here, auto-assign', () => {
  const s = db.open(config);
  const T = require('../public/shared/time');
  const today = T.dateKey();
  s.createLoad({ sched_date: today, appt_time: '7', pos: '1270387', vendor: 'BRIDOR', temp: 'REF', pallets: 20 });
  s.createLoad({ sched_date: today, appt_time: '8', pos: '1272033/1264377', vendor: 'SIROB', temp: 'DRY', pallets: 3 });
  assert.deepStrictEqual(s.lookup('1270').map((r) => r.vendor), ['BRIDOR']);
  assert.deepStrictEqual(s.lookup('sir').map((r) => r.vendor), ['SIROB']);
  assert.deepStrictEqual(s.lookup('12'), []);
  assert.throws(() => s.driverCheckIn({ pos: '', driver_name: 'A', driver_company: 'B' }), /PO/);
  const a = s.driverCheckIn({ pos: '1264377', driver_name: 'Luis Perez', driver_company: 'XPO' });
  assert.strictEqual(a.result, 'matched');
  assert.strictEqual(a.load.door, 31);            // dry, auto-assign on by default
  assert.strictEqual(s.driverCheckIn({ pos: '1264377', driver_name: 'Luis', driver_company: 'XPO' }).result, 'already');
  const b = s.driverCheckIn({ pos: '1270387', driver_name: 'Ana', driver_company: 'AMISTAD' });
  assert.strictEqual(b.load.door, 20);            // big cold
  const c = s.driverCheckIn({ pos: '9999999', driver_name: 'Joe', driver_company: 'acme freight', load_type: 'pickup' });
  assert.strictEqual(c.result, 'unscheduled');
  assert.strictEqual(c.load.vendor, 'ACME FREIGHT');
  assert.strictEqual(c.load.load_type, 'pickup');
  assert.strictEqual(c.load.status, 'yard');        // unscheduled: no auto door
  // Pick-ups need no PO: matched by company when exactly one scheduled pick-up fits.
  s.createLoad({ sched_date: today, appt_time: '9', vendor: 'SYSCO', carrier: 'RYDER', load_type: 'pickup', temp: 'DRY' });
  const d = s.driverCheckIn({ pos: '', driver_name: 'Max', driver_company: 'Ryder Trucking', load_type: 'pickup' });
  assert.strictEqual(d.result, 'matched');
  assert.strictEqual(d.load.vendor, 'SYSCO');
  const e = s.driverCheckIn({ pos: '', driver_name: 'Sam', driver_company: 'Nobody Inc', load_type: 'pickup' });
  assert.strictEqual(e.result, 'unscheduled');
  assert.strictEqual(e.load.pos, '');
  // Walk-ins: no PO, never matched to a scheduled truck, always wait in the yard.
  const w = s.driverCheckIn({ pos: '', driver_name: 'Kim', driver_company: 'Ryder', load_type: 'walkin' });
  assert.strictEqual(w.result, 'unscheduled');
  assert.strictEqual(w.load.load_type, 'delivery');
  assert.strictEqual(w.load.status, 'yard');
  assert.throws(() => s.driverCheckIn({ pos: '', driver_name: 'A', driver_company: 'B', load_type: 'delivery' }), /PO/);
  s.updateSettings({ auto_assign: false });
  s.createLoad({ sched_date: today, pos: '1111111', vendor: 'X', temp: 'REF' });
  assert.strictEqual(s.driverCheckIn({ pos: '1111111', driver_name: 'Z', driver_company: 'Y' }).load.status, 'yard');
});

test('delete and undo delete', () => {
  const s = db.open(config);
  const a = s.createLoad({ sched_date: '2026-12-18', pos: '5', vendor: 'DUP' });
  s.deleteLoad(a.id);
  assert.strictEqual(s.getLoad(a.id), undefined);
  s.undoLast();
  assert.strictEqual(s.getLoad(a.id).vendor, 'DUP');
});

test('history: dwell, on-time and search', () => {
  const s = db.open(config);
  const a = s.createLoad({ sched_date: '2026-12-18', appt_time: '7', pos: '1270387', vendor: 'BRIDOR', pallets: 20 });
  s.updateLoad(a.id, { checkin_at: '2026-12-18T07:05:00', checkout_at: '2026-12-18T08:15:00', status: 'out' });
  const b = s.createLoad({ sched_date: '2026-12-18', appt_time: '8', pos: '2', vendor: 'UNFI' });
  s.updateLoad(b.id, { checkin_at: '2026-12-18T09:00:00', checkout_at: '2026-12-18T09:20:00', status: 'out' });
  s.createLoad({ sched_date: '2026-12-18', pos: '3', vendor: 'NOPE', status: 'noshow' });
  const h = s.history({ from: '2026-12-18', to: '2026-12-18' });
  assert.strictEqual(h.summary.done, 2);
  assert.strictEqual(h.summary.avg_dwell, 45);     // (70 + 20) / 2
  assert.strictEqual(h.summary.over, 1);
  assert.strictEqual(h.summary.on_time_pct, 50);   // Bridor on time, UNFI an hour late
  assert.strictEqual(h.summary.no_shows, 1);
  assert.strictEqual(s.history({ from: '2026-12-18', to: '2026-12-18', q: 'bri' }).rows.length, 1);
  assert.strictEqual(s.history({ from: '2026-12-18', to: '2026-12-18', q: '1270' }).rows.length, 1);
});

test('receiver stats: trucks, cases, TPH and CPH', () => {
  const s = db.open(config);
  const T = require('../public/shared/time');
  const d = T.dateKey();
  const mk = (rcv, cases, doorAt, outAt) => {
    const l = s.createLoad({ sched_date: d, pos: String(Math.random()).slice(2, 9), vendor: 'V', temp: 'REF', cases });
    s.updateLoad(l.id, { status: 'out', receiver: rcv, checkin_at: `${d}T${doorAt}:00`, door_at: `${d}T${doorAt}:00`, checkout_at: `${d}T${outAt}:00` });
  };
  mk('DC', 400, '06:00', '07:00');
  mk('DC', 200, '07:00', '08:00');
  mk('JR', 100, '06:00', '06:10');
  const st = s.receiverStats();
  const dc = st.find((r) => r.receiver === 'DC');
  assert.deepStrictEqual([dc.trucks, dc.cases, dc.hours, dc.tph, dc.cph], [2, 600, 2, 1, 300]);
  const jr = st.find((r) => r.receiver === 'JR');
  assert.strictEqual(jr.tph, null);   // under 30 minutes: too early to rate
});

test('Excel import: preview, add, skip repeats, mark full', async () => {
  const ExcelJS = require('exceljs');
  const importer = require('../tools/import-excel');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['DAY', 'DATE', 'TIME', "PO'S", 'VENDORS', 'CARRIER', 'PALLETS', 'TEMP', 'CASES', 'TIME IN', 'TIME OUT']);
  ws.addRow(['TUESDAY', new Date(Date.UTC(2027, 0, 5)), '7;00 AM', 1300001, 'BRIDOR', 'XPO', 20, 'REDF', 900]);
  ws.addRow(['TUESDAY', new Date(Date.UTC(2027, 0, 5)), '', 1300002, 'SYSCO', '', 2, 'DRY', null, 'PICK UP']);
  ws.addRow(['', '', '', '', 'NO MORE TRUCK FOR TUESDAY 1/5/2027 FULLY BOOKED']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const s = db.open(config);
  const sheet = await importer.readSheet(buf);
  const dry = importer.importSheet(s, sheet, { dry: true });
  assert.deepStrictEqual([dry.added, dry.skipped, dry.fullDays.length], [2, 0, 1]);
  assert.strictEqual(s.loadsForDate('2027-01-05').length, 0);      // dry run saves nothing
  const r = importer.importSheet(s, sheet);
  assert.strictEqual(r.added, 2);
  const rows = s.loadsForDate('2027-01-05');
  assert.strictEqual(rows.find((l) => l.vendor === 'BRIDOR').temp, 'REF');
  assert.strictEqual(rows.find((l) => l.vendor === 'SYSCO').load_type, 'pickup');
  assert.strictEqual(s.getDay('2027-01-05').is_full, 1);
  const again = importer.importSheet(s, await importer.readSheet(buf));
  assert.deepStrictEqual([again.added, again.skipped, again.fullDays.length], [0, 2, 0]);
});

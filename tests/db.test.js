const test = require('node:test');
const assert = require('node:assert');
const config = { ...require('../config.json'), database: ':memory:' };
const db = require('../db');

test('load lifecycle, door rules and undo', () => {
  const s = db.open(config);
  assert.strictEqual(s.doors().length, 14);
  assert.deepStrictEqual(s.doors().filter((d) => d.zone === 'dry').map((d) => d.number), [30, 31, 32, 33]);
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
  assert.throws(() => s.assignDoor(b.id, 34), /no door 34/);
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

const test = require('node:test');
const assert = require('node:assert');
const T = require('../public/shared/time');

test('reads the ways she types a time', () => {
  const cases = { '7': '07:00', '7:00': '07:00', '730': '07:30', '0730': '07:30', '2pm': '14:00',
    '2:30 pm': '14:30', '10;00 AM': '10:00', '9;00 AM': '09:00', '12pm': '12:00', '2': '14:00',
    '14:00': '14:00', 'NO APPT ': null, '': null };
  for (const [input, want] of Object.entries(cases)) assert.strictEqual(T.parseApptTime(input), want, input);
  assert.strictEqual(T.parseApptTime('banana'), undefined);
  assert.strictEqual(T.parseApptTime('25'), undefined);
});

test('stamps always carry a full date', () => {
  assert.match(T.stamp(new Date(2026, 11, 18, 10, 31)), /^2026-12-18T10:31:00$/);
  assert.strictEqual(T.minutesSince('2026-12-18T10:00:00', '2026-12-18T10:49:00'), 49);
});

test('business days skip weekends', () => {
  assert.deepStrictEqual(T.businessDays('2026-12-18', 3), ['2026-12-18', '2026-12-21', '2026-12-22']);
});

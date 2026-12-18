const test = require('node:test');
const assert = require('node:assert');
const { pickDoor } = require('../public/shared/doors');

const doors = [20, 21, 22, 23, 24, 25, 26, 27, 31, 32].map((n) => ({
  number: n, in_service: 1, zone: n >= 31 ? 'dry' : 'cold', size: n <= 22 ? 'big' : 'small' }));
const s = { big_pallets: 15 };
const at = (...nums) => nums.map((n, i) => ({ id: 100 + i, status: 'door', door: n }));

test('big cold loads go to 20-22, spread out', () => {
  assert.strictEqual(pickDoor({ temp: 'REF', pallets: 20 }, doors, [], s), 20);
  assert.strictEqual(pickDoor({ temp: 'REF', pallets: 20 }, doors, at(20), s), 22);   // 21 sits next to 20
  assert.strictEqual(pickDoor({ temp: 'FRZ', pallets: 15 }, doors, at(20, 22), s), 21);
  assert.strictEqual(pickDoor({ temp: 'REF', pallets: 20 }, doors, at(20, 21, 22), s), 24); // overflow, away from 23? 23 is next to 22
});

test('small cold loads go to 23-27 and wait when full', () => {
  assert.strictEqual(pickDoor({ temp: 'REF', pallets: 3 }, doors, [], s), 23);
  assert.strictEqual(pickDoor({ temp: 'REF', pallets: 3 }, doors, at(23), s), 25);
  assert.strictEqual(pickDoor({ temp: 'REF', pallets: 3 }, doors, at(23, 24, 25, 26, 27), s), null);
});

test('dry goes to 31-32, then a free cold door', () => {
  assert.strictEqual(pickDoor({ temp: 'DRY', pallets: 17 }, doors, [], s), 31);
  assert.strictEqual(pickDoor({ temp: 'DRY', pallets: 17 }, doors, at(31), s), 32);
  assert.strictEqual(pickDoor({ temp: 'DRY', pallets: 2 }, doors, at(31, 32), s), 23);
});

test('closed doors are skipped', () => {
  const d = doors.map((x) => (x.number === 31 ? { ...x, in_service: 0 } : x));
  assert.strictEqual(pickDoor({ temp: 'DRY' }, d, [], s), 32);
});

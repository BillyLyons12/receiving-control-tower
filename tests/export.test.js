const test = require('node:test');
const assert = require('node:assert');
const ExcelJS = require('exceljs');
const { buildSchedule, fileName } = require('../export');

test('Excel export keeps exact times, her columns and day rows', async () => {
  const loads = [
    { sched_date: '2026-12-18', appt_time: '07:00', pos: '1270387', vendor: 'BRIDOR', carrier: 'AMISTAD', pallets: 20, temp: 'REF', cases: 1927, status: 'out', load_type: 'delivery', checkin_at: '2026-12-18T06:52:00', checkout_at: '2026-12-18T08:10:00', door: 24, receiver: 'DC', breakdown: 1 },
    { sched_date: '2026-12-18', appt_time: null, pos: '1278082', vendor: 'MIC FREEZPAK', carrier: '', status: 'expected', load_type: 'pickup' },
    { sched_date: '2026-12-18', appt_time: '09:00', pos: '1', vendor: 'GONE', status: 'cancelled', load_type: 'delivery' },
  ];
  const buf = await buildSchedule([{ date: '2026-12-18', day: { is_full: 0 }, loads }, { date: '2026-12-21', day: { is_full: 1, note: 'FULL' }, loads: [] }]);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  assert.strictEqual(ws.getRow(1).getCell(4).value, "PO'S");
  // exceljs reads time cells back as Dates on 12/30/1899; check hours and minutes are exact.
  const hm = (v) => v.toISOString().slice(11, 19);
  assert.strictEqual(hm(ws.getRow(2).getCell(3).value), '07:00:00');    // 7:00 AM, not 6:59
  assert.strictEqual(ws.getRow(2).getCell(4).value, 1270387);
  assert.strictEqual(hm(ws.getRow(2).getCell(10).value), '06:52:00');
  assert.strictEqual(ws.getRow(3).getCell(3).value, 'NO APPT');
  assert.strictEqual(ws.getRow(3).getCell(10).value, 'PICK UP');
  assert.strictEqual(ws.getRow(4).getCell(1).value, 'MONDAY');          // green day row (cancelled one left out)
  assert.strictEqual(ws.getRow(5).getCell(5).value, 'FULL');            // yellow full row
  assert.strictEqual(fileName(['2026-12-18']), 'Schedule Opa-locka Fri 12-18.xlsx');
});

test('ready-to-send email has the Excel file attached', () => {
  const { buildEml } = require('../email');
  const data = Buffer.from('PK fake xlsx bytes');
  const eml = buildEml({ to: ['a@x.com', 'bad\r\nBcc: evil@x.com', 'b@y.org'], subject: 'Schedule – Tue 12/22\r\nX: y', body: 'Hi\nThanks',
    attachment: { name: 'Schedule Opa-locka Tue 12-22.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data } }).toString();
  assert.match(eml, /^X-Unsent: 1\r\n/);
  assert.match(eml, /\r\nTo: a@x\.com, b@y\.org\r\n/);
  assert.ok(!/Bcc:|\r\nX: y/.test(eml));                 // no header injection
  assert.match(eml, /Subject: =\?UTF-8\?B\?/);
  assert.ok(eml.includes(data.toString('base64')));
  assert.match(eml, /filename="Schedule Opa-locka Tue 12-22\.xlsx"/);
});

// Builds the schedule as an Excel file that looks like her old sheet:
// same columns, green day rows, yellow "fully booked" rows, landscape print.
const ExcelJS = require('exceljs');
const T = require('./public/shared/time');

const COLUMNS = [
  { header: 'DAY', width: 14 },
  { header: 'DATE', width: 12, fmt: 'mm-dd-yy' },
  { header: 'TIME', width: 12, fmt: 'h:mm AM/PM' },
  { header: "PO'S", width: 34 },
  { header: 'VENDORS', width: 36 },
  { header: 'CARRIER', width: 24 },
  { header: 'PALLET CT', width: 12, center: true },
  { header: 'TEMP', width: 8, center: true },
  { header: 'CASE COUNT', width: 13, center: true },
  { header: 'TIME IN', width: 12, fmt: 'h:mm AM/PM', center: true },
  { header: 'TIME OUT', width: 12, fmt: 'h:mm AM/PM', center: true },
  { header: 'DOOR', width: 8, center: true },
  { header: 'RECEIVER', width: 12, center: true },
  { header: 'BREAKDOWN (Y/N)', width: 17, center: true },
];
const GREEN = 'FF92D050', YELLOW = 'FFFFFF00', PICKUP = 'FFDDEBF7';
const thin = { style: 'thin', color: { argb: 'FF000000' } };
const BORDER = { top: thin, left: thin, bottom: thin, right: thin };

// Excel keeps dates as days since 12/30/1899 and times as a fraction of a day.
// We write those numbers directly (with a date/time format on the cell), which
// avoids time-zone rounding like 7:00 turning into 6:59.
const excelDate = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000); };
const excelTime = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return (h * 60 + m) / 1440; };
const stampTime = (s) => (s ? excelTime(s.slice(11, 16)) : null);

// "Fri 12-18"
function shortDay(key) {
  const d = T.fromStamp(key);
  return d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + T.pad(d.getMonth() + 1) + '-' + T.pad(d.getDate());
}
function fileName(days) {
  const span = days.length === 1 ? shortDay(days[0]) : `${shortDay(days[0])} to ${shortDay(days[days.length - 1])}`;
  return `Schedule Opa-locka ${span}.xlsx`;
}

// days: [{ date, day: {is_full, note}, loads: [...] }]
async function buildSchedule(days) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Receiving Control Tower';
  const ws = wb.addWorksheet('Schedule', {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  ws.columns = COLUMNS.map((c) => ({ width: c.width }));

  const head = ws.addRow(COLUMNS.map((c) => c.header));
  head.height = 33;
  head.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 12, bold: true };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = BORDER;
  });
  ws.pageSetup.printTitlesRow = '1:1';

  const paint = (row, argb) => row.eachCell({ includeEmpty: true }, (c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; });
  const style = (row) => {
    for (let i = 1; i <= COLUMNS.length; i++) {
      const c = row.getCell(i), col = COLUMNS[i - 1];
      c.font = { name: 'Aptos Narrow', size: 11 };
      c.border = BORDER;
      c.alignment = { vertical: 'middle', horizontal: col.center ? 'center' : 'left' };
      if (col.fmt) c.numFmt = col.fmt;
    }
  };

  days.forEach(({ date, day, loads }, i) => {
    const dayName = T.fromStamp(date).toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
    if (i > 0) { const sep = ws.addRow([dayName, excelDate(date)]); style(sep); paint(sep, GREEN); }
    if (day && day.is_full) {
      const r = ws.addRow(['', '', '', '', day.note || `NO MORE TRUCKS FOR ${dayName} ${shortDay(date).slice(4).replace('-', '/')} FULLY BOOKED`]);
      style(r); paint(r, YELLOW); r.getCell(5).font = { name: 'Aptos Narrow', size: 11, bold: true };
    }
    const live = loads.filter((l) => l.status !== 'cancelled' && l.status !== 'noshow');
    for (const l of live) {
      const tin = l.checkin_at ? stampTime(l.checkin_at) : l.load_type === 'pickup' ? 'PICK UP' : null;
      const r = ws.addRow([
        dayName, excelDate(date), l.appt_time ? excelTime(l.appt_time) : 'NO APPT',
        /^\d+$/.test(l.pos) ? Number(l.pos) : l.pos, l.vendor, l.carrier || l.vendor, l.pallets, l.temp, l.cases,
        tin, l.checkout_at ? stampTime(l.checkout_at) : null, l.door, l.receiver, l.checkin_at ? (l.breakdown ? 'Y' : 'N') : null,
      ]);
      style(r);
      if (l.load_type === 'pickup') paint(r, PICKUP);
    }
    if (!live.length) { const r = ws.addRow([dayName, excelDate(date), '', '', 'No trucks scheduled']); style(r); }
  });
  return wb.xlsx.writeBuffer();
}

// History export: one row per truck with driver details and dwell time.
async function buildHistory(rows) {
  const cols = [
    ['Date', 11, 'mm-dd-yy'], ['Appt', 10, 'h:mm AM/PM'], ['PO', 26], ['Vendor', 28], ['Carrier', 22], ['Type', 9],
    ['Pallets', 8], ['Temp', 7], ['Cases', 8], ['Time in', 10, 'h:mm AM/PM'], ['Door', 7], ['Time out', 10, 'h:mm AM/PM'],
    ['Dwell (min)', 11], ['On time', 9], ['Receiver', 10], ['Breakdown', 10], ['Driver', 20], ['Driver company', 22],
    ['Driver phone', 15], ['Trailer', 12], ['Status', 12], ['Not on schedule', 15], ['Notes', 30],
  ];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Receiving history', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map(([, width]) => ({ width }));
  const head = ws.addRow(cols.map(([h]) => h));
  head.font = { bold: true };
  head.eachCell((c) => { c.border = BORDER; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE3ECFE' } }; });
  const STATUS = { expected: 'Expected', yard: 'In yard', door: 'At door', out: 'Done', cancelled: 'Cancelled', noshow: 'No-show' };
  for (const l of rows) {
    const r = ws.addRow([
      excelDate(l.sched_date), l.appt_time ? excelTime(l.appt_time) : 'No appt', l.pos, l.vendor, l.carrier,
      l.load_type === 'pickup' ? 'Pick-up' : 'Delivery', l.pallets, l.temp, l.cases,
      l.checkin_at ? stampTime(l.checkin_at) : null, l.door, l.checkout_at ? stampTime(l.checkout_at) : null,
      l.dwell, l.on_time == null ? null : l.on_time ? 'Yes' : 'Late', l.receiver, l.checkin_at ? (l.breakdown ? 'Y' : 'N') : null,
      l.driver_name, l.driver_company, l.driver_phone, l.trailer, STATUS[l.status] || l.status, l.unscheduled ? 'Yes' : null, l.notes,
    ]);
    cols.forEach(([, , fmt], i) => { if (fmt) r.getCell(i + 1).numFmt = fmt; });
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return wb.xlsx.writeBuffer();
}

module.exports = { buildSchedule, buildHistory, fileName, shortDay };

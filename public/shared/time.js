// Time helpers shared by the server and the browser pages.
// Everything is local dock time (America/New_York). We always store a full
// date and time ("2026-12-18T10:31:00"), never a time on its own.
(function (root) {
  function pad(n) { return String(n).padStart(2, '0'); }

  // The server's clock is the one that counts. Pages call syncNow() with the
  // server's time so timers stay right even if a laptop's clock or time zone is off.
  var offsetMs = 0;
  function syncNow(serverStamp) {
    var s = fromStamp(serverStamp);
    if (s) offsetMs = s.getTime() - Date.now();
  }
  function now() { return new Date(Date.now() + offsetMs); }

  // "2026-12-18" for a Date (local time).
  function dateKey(d) {
    d = d || now();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // "2026-12-18T10:31:00" for a Date (local time).
  function stamp(d) {
    d = d || now();
    return dateKey(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  // Turn a stored stamp back into a Date (treated as local time).
  function fromStamp(s) {
    if (!s) return null;
    var m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?/.exec(s);
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }

  // Read whatever the scheduler types in the TIME column.
  // Accepts "7", "7:00", "730", "0730", "2pm", "2:30 pm", "10;00 AM", "no appt".
  // Returns "HH:MM" (24h), null for "no appt"/blank, or undefined if it can't be read.
  // Without am/pm, 1 to 6 means afternoon (the dock runs about 6 AM to 6 PM).
  function parseApptTime(input) {
    if (input === null || input === undefined) return null;
    var s = String(input).trim().toLowerCase();
    if (s === '' || /^no\s*appt/.test(s) || s === 'na' || s === 'n/a') return null;
    s = s.replace(/[;.,]/g, ':').replace(/\s+/g, '');
    var m = /^(\d{1,2})(?::?(\d{2}))?(a|am|p|pm)?$/.exec(s);
    if (!m) return undefined;
    var h = +m[1], min = m[2] ? +m[2] : 0, ap = m[3];
    if (min > 59) return undefined;
    if (ap) {
      if (h < 1 || h > 12) return undefined;
      if (ap[0] === 'p' && h !== 12) h += 12;
      if (ap[0] === 'a' && h === 12) h = 0;
    } else {
      if (h > 23) return undefined;
      if (h >= 1 && h <= 6) h += 12;
    }
    return pad(h) + ':' + pad(min);
  }

  // "14:00" -> "2:00 PM"
  function formatAppt(t) {
    if (!t) return 'No appt';
    var p = t.split(':'), h = +p[0], ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + p[1] + ' ' + ap;
  }

  // Stamp -> "10:31"
  function formatClock(s) {
    var d = fromStamp(s);
    if (!d) return '';
    var h = d.getHours() % 12 || 12;
    return h + ':' + pad(d.getMinutes());
  }

  // Whole minutes between a stamp and now (or another stamp).
  function minutesSince(s, until) {
    var a = fromStamp(s);
    if (!a) return null;
    var b = until ? fromStamp(until) : now();
    return Math.max(0, Math.floor((b - a) / 60000));
  }

  // Add days to "YYYY-MM-DD".
  function addDays(key, n) {
    var d = fromStamp(key);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  }

  // Next business day (Mon-Fri) after or on a date.
  function businessDays(fromKey, count) {
    var out = [], d = fromKey;
    while (out.length < count) {
      var wd = fromStamp(d).getDay();
      if (wd !== 0 && wd !== 6) out.push(d);
      d = addDays(d, 1);
    }
    return out;
  }

  var api = { syncNow: syncNow, now: now, pad: pad, dateKey: dateKey, stamp: stamp, fromStamp: fromStamp, parseApptTime: parseApptTime,
    formatAppt: formatAppt, formatClock: formatClock, minutesSince: minutesSince, addDays: addDays,
    businessDays: businessDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RTime = api;
})(this);

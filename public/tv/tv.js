// TV dashboard. Read-only; redraws itself. It never shows an error: if the
// server can't be reached it keeps the last picture and shows "Reconnecting…".
(function () {
  const { api, live, esc } = window.RApp;
  const T = window.RTime;
  const $ = (s) => document.getElementById(s);
  let board = null;

  // Scale the 1920x1080 stage to fill the screen, whatever the TV's resolution.
  function fit() {
    const k = Math.min(innerWidth / 1920, innerHeight / 1080);
    const st = $('stage');
    st.style.transform = `scale(${k})`;
    st.style.left = (innerWidth - 1920 * k) / 2 + 'px';
    st.style.top = (innerHeight - 1080 * k) / 2 + 'px';
  }
  addEventListener('resize', fit);
  fit();

  async function load() {
    try {
      const b = await api('GET', '/api/board');
      // The server restarted with an update: reload to pick up new page code.
      if (board && b.version !== board.version) return location.reload();
      T.syncNow(b.now);
      board = b;
      window.RApp.showLogo(b.logo);
      clock();
      draw();
    } catch { /* keep showing the last data; the badge shows the connection is down */ }
  }

  function tone(mins, s) { return mins >= s.overdue_min ? 'bad' : mins >= s.warn_min ? 'warn' : 'ok'; }
  function shortPo(pos) {
    const p = String(pos || '').split('/').filter(Boolean);
    return p.length ? p[0] + (p.length > 1 ? ` +${p.length - 1}` : '') : '—';
  }
  // "Luis Hernandez" -> "Luis H."
  function shortName(n) {
    const p = String(n || '').trim().split(/\s+/);
    return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || '';
  }
  const title = (s) => String(s || '');   // shown as typed (uppercase), so NY TO FL stays readable

  function draw() {
    const b = board, s = b.settings;
    const atDoor = b.onSite.filter((l) => l.status === 'door');
    const yard = b.onSite.filter((l) => l.status === 'yard');   // already oldest first
    const byDoor = new Map(atDoor.map((l) => [l.door, l]));
    const over = b.onSite.filter((l) => T.minutesSince(l.checkin_at) >= s.overdue_min).length;

    $('door-label').textContent = 'Opa-locka' + (b.doorLabel ? ' · ' + b.doorLabel : '');
    $('doors').style.gridTemplateColumns = `repeat(${Math.max(1, Math.ceil(b.doors.length / 2))}, minmax(0, 1fr))`;
    $('s-door').textContent = atDoor.length;
    $('s-yard').textContent = yard.length;
    $('s-over').textContent = over;
    $('s-over').classList.toggle('zero', over === 0);
    $('s-done').textContent = b.doneToday;
    document.querySelectorAll('.warn-min').forEach((e) => (e.textContent = s.warn_min));
    document.querySelectorAll('.over-min').forEach((e) => (e.textContent = s.overdue_min));

    $('doors').innerHTML = b.doors.map((d) => {
      const l = byDoor.get(d.number);
      if (!l) {
        const off = !d.in_service;
        return `<div class="card ${off ? 'off' : 'open'}"><div class="top"><div class="num"><small>Door</small><b>${d.number}</b></div>
          <span class="pill">${off ? 'Closed' : 'Open'}</span></div>
          <div class="idle">${off ? 'Out of service' : 'Ready for next truck'}</div></div>`;
      }
      const m = T.minutesSince(l.checkin_at);
      const t = tone(m, s);
      const pill = t === 'bad' ? `${s.overdue_min}+ min` : t === 'warn' ? `${s.warn_min}+ min` : 'On time';
      return `<div class="card ${t}"><div class="top"><div class="num"><small>Door</small><b>${d.number}</b></div><span class="pill">${pill}</span></div>
        <div class="what"><span class="vendor">${esc(title(l.vendor) || 'Truck')}</span>
          <div class="kv"><div><span>PO</span><span>${esc(shortPo(l.pos))}</span></div>
          <div><span>Receiver</span><span class="${l.receiver ? '' : 'none'}">${esc(l.receiver || 'None')}</span></div></div></div>
        <div class="time"><div class="mins"><b>${m}</b><span>min</span></div>
          <div class="bar"><i style="width:${Math.min(100, Math.round((m / s.overdue_min) * 100))}%"></i></div></div></div>`;
    }).join('');

    const MAX_YARD = 5;
    $('yard').innerHTML = yard.length ? yard.slice(0, MAX_YARD).map((l) => {
      const m = T.minutesSince(l.checkin_at), t = tone(m, s);
      const who = [shortPo(l.pos) !== '—' ? 'PO ' + shortPo(l.pos) : '', shortName(l.driver_name)].filter(Boolean).join(' · ');
      return `<div class="ytruck ${t === 'ok' ? '' : t}"><div class="l"><b>${esc(title(l.vendor) || 'Truck')}</b><span>${esc(who)}</span></div><span class="m">${m}m</span></div>`;
    }).join('') + (yard.length > MAX_YARD ? `<div class="more">+ ${yard.length - MAX_YARD} more waiting</div>` : '')
      : '<div class="empty">Nobody waiting</div>';

    $('done').innerHTML = b.recentOut.length ? b.recentOut.map((l) => {
      const m = T.minutesSince(l.checkin_at, l.checkout_at);
      return `<div class="row"><span>${esc(title(l.vendor) || 'Truck')}${l.door ? ' · Door ' + l.door : ''}</span>
        <span>${T.formatClock(l.checkout_at)} ${T.fromStamp(l.checkout_at).getHours() >= 12 ? 'PM' : 'AM'}${m != null ? ' · ' + m + 'm' : ''}</span></div>`;
    }).join('') : '<div class="empty">None yet today</div>';

    // Receivers: trucks and cases checked out today, per hour since their first truck.
    const MAX_RCV = 5;
    const rs = b.receivers || [];
    const num = (v) => (v == null ? '<td class="dim">–</td>' : `<td>${v.toLocaleString('en-US')}</td>`);
    $('rcv').innerHTML = rs.length ? rs.slice(0, MAX_RCV).map((r) => `<tr><td>${esc(r.receiver)}${r.active ? '<i class="live" title="At a door now"></i>' : ''}</td>
      <td>${r.trucks}</td>${num(r.cases)}${num(r.tph)}${num(r.cph)}</tr>`).join('')
      : '<tr><td colspan="5" class="dim">Shows once trucks are checked out with a receiver</td></tr>';
  }

  function clock() {
    const n = T.now();
    $('c-date').textContent = n.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    $('c-time').textContent = n.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  // Never let a script error show on the TV.
  addEventListener('error', (e) => { e.preventDefault(); });
  addEventListener('unhandledrejection', (e) => { e.preventDefault(); });

  // Hide the mouse pointer after 3 seconds without movement, so it doesn't sit on the TV.
  let idleTimer;
  function wake() {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => document.body.classList.add('idle'), 3000);
  }
  addEventListener('mousemove', wake);
  wake();

  clock();
  setInterval(clock, 5000);
  setInterval(() => { if (board) draw(); }, 15000);   // keep the minutes counting
  let pending;
  live(() => { clearTimeout(pending); pending = setTimeout(load, 150); });
  load();
})();

// Scheduler page: the new "Excel". One list per day, same columns as her sheet.
(function () {
  const { api, live, toast, esc, startClock, requirePin } = window.RApp;
  const T = window.RTime;
  const $ = (s) => document.querySelector(s);

  const state = {
    date: new URLSearchParams(location.search).get('date') || T.dateKey(),
    stripStart: null,       // first day shown in the day strip
    data: null,             // last reply from /api/day
  };

  // ---------- Loading ----------
  async function load() {
    try {
      const data = await api('GET', '/api/day/' + state.date);
      T.syncNow(data.now);
      state.data = data;
      render();
    } catch (e) {
      if (!/PIN/.test(e.message)) toast(e.message, 'error');
    }
  }

  // ---------- Status helpers ----------
  function rowState(l, s) {
    if (l.status === 'cancelled' || l.status === 'noshow') return 'gone';
    if (l.status === 'out') return 'done';
    if (l.status === 'yard' || l.status === 'door') {
      const m = T.minutesSince(l.checkin_at);
      if (m >= s.overdue_min) return 'over';
      if (m >= s.warn_min) return 'warn';
      return 'onsite';
    }
    return 'expected';
  }
  function isLate(l, s) {
    if (l.status !== 'expected' || !l.appt_time || l.sched_date !== T.dateKey()) return false;
    const due = T.fromStamp(l.sched_date + 'T' + l.appt_time);
    return T.now().getTime() > due.getTime() + s.late_grace_min * 60000;
  }

  // ---------- Drawing ----------
  function render() {
    const d = state.data;
    if (!d) return;
    renderStrip();
    const dt = T.fromStamp(state.date);
    $('#day-title').textContent = dt.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    const live = d.loads.filter((l) => l.status !== 'cancelled' && l.status !== 'noshow');
    const pick = live.filter((l) => l.load_type === 'pickup').length;
    const pallets = live.reduce((a, l) => a + (l.pallets || 0), 0);
    $('#day-summary').textContent = `${live.length - pick} appointment${live.length - pick === 1 ? '' : 's'} · ${pick} pick-up${pick === 1 ? '' : 's'} · ${pallets} pallets`;
    $('#mark-full').textContent = d.day.is_full ? 'Reopen day' : 'Mark day full';
    const banner = $('#full-banner');
    banner.hidden = !d.day.is_full;
    banner.textContent = d.day.is_full ? (d.day.note || 'Fully booked. No more trucks for this day.') : '';
    renderRows();
  }

  function renderStrip() {
    const d = state.data;
    if (!state.stripStart) state.stripStart = T.dateKey();
    const days = T.businessDays(state.stripStart, 5);
    const today = T.dateKey();
    $('#strip-days').innerHTML = days.map((k) => {
      const c = d.strip.counts[k], f = d.strip.flags[k];
      const full = f && f.is_full;
      const trucks = c ? `${c.trucks} truck${c.trucks === 1 ? '' : 's'}` : 'No trucks';
      const label = T.fromStamp(k).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      return `<button class="day-btn${k === state.date ? ' sel' : ''}${k === today ? ' today' : ''}" data-day="${k}">
        <span class="d">${label}</span>
        <span class="i${full ? ' full' : ''}">${trucks}${c && c.pallets ? ' · ' + c.pallets + ' plts' : ''}${full ? ' · Full' : ''}</span></button>`;
    }).join('');
    // The strip only knows counts for the days it asked for; fetch others if needed.
    const missing = days.filter((k) => !(k in d.strip.counts) && !d.strip._asked?.[k]);
    if (missing.length) {
      d.strip._asked = Object.fromEntries(days.map((k) => [k, 1]));
      api('GET', `/api/strip?from=${days[0]}&to=${days[days.length - 1]}`).then((s) => {
        Object.assign(d.strip.counts, s.counts); Object.assign(d.strip.flags, s.flags); renderStrip();
      }).catch(() => {});
    }
  }

  // Keep what the scheduler is typing if live data arrives mid-edit.
  function captureFocus() {
    const a = document.activeElement;
    if (!a || !a.dataset || !a.dataset.field || !a.closest('#rows')) return null;
    return { id: a.closest('tr').dataset.id, field: a.dataset.field, value: a.value, dirty: a.value !== a.defaultValue,
      start: a.selectionStart, end: a.selectionEnd };
  }
  function restoreFocus(f) {
    if (!f) return;
    const el = document.querySelector(`#rows tr[data-id="${f.id}"] [data-field="${f.field}"]`);
    if (!el) return;
    if (f.dirty) el.value = f.value;
    el.focus();
    try { el.setSelectionRange(f.start, f.end); } catch { /* selects have no selection */ }
  }

  function renderRows() {
    const { loads, settings: s } = state.data;
    const focus = captureFocus();
    const active = loads.filter((l) => l.status !== 'cancelled' && l.status !== 'noshow');
    const gone = loads.filter((l) => l.status === 'cancelled' || l.status === 'noshow');
    const rows = [...active, ...gone];
    if (!rows.length) {
      $('#rows').innerHTML = '<tr class="empty"><td colspan="13">No trucks on this day yet. Type the first one in the bottom row.</td></tr>';
      return;
    }
    $('#rows').innerHTML = rows.map((l) => rowHtml(l, s)).join('');
    restoreFocus(focus);
  }

  function cell(l, field, value, cls = '', extra = '') {
    return `<input class="cell ${cls}" data-field="${field}" value="${esc(value)}" aria-label="${field}" autocomplete="off" spellcheck="false" ${extra}>`;
  }

  function rowHtml(l, s) {
    const st = rowState(l, s);
    const late = isLate(l, s);
    const mins = l.checkin_at ? T.minutesSince(l.checkin_at, l.checkout_at) : null;

    // TIME IN
    let tin = '';
    if (l.status === 'yard' || l.status === 'door') {
      const color = st === 'over' ? 'over' : st === 'warn' ? 'warn' : 'ok';
      tin = `<span class="tin ${color}">${T.formatClock(l.checkin_at)} · ${mins}m</span>`;
    } else if (l.checkin_at) {
      tin = `<span class="tin">${T.formatClock(l.checkin_at)}</span>`;
    } else if (l.status === 'expected') {
      // Late rows say "Late" in amber; hovering (or tapping) turns it into the Arrived button.
      tin = `<button class="act arrive${late ? ' late' : ''}" data-act="arrive" title="The driver is here: start the timer now">` +
        (late ? '<span class="l">Late</span>' : '') + '<span class="a">Arrived</span></button>';
    }
    // TIME OUT
    let tout = '';
    if (l.status === 'door' || l.status === 'yard') tout = `<button class="act" data-act="checkout">Check out</button>`;
    else if (l.checkout_at) tout = `<span title="${mins != null ? 'On site ' + mins + ' min' : ''}">${T.formatClock(l.checkout_at)}</span>`;
    // DOOR
    let door = '';
    if (l.status === 'yard') door = `<button class="act assign" data-act="assign">Assign</button>`;
    else if (l.door) door = l.status === 'door' ? `<button class="door-num" data-act="assign" title="Change door">${l.door}</button>` : `<span class="door-num">${l.door}</span>`;
    // RCVR
    const recvs = [...new Set([...(s.receivers || []), ...(l.receiver ? [l.receiver] : [])])];
    const needRecv = l.status === 'door' && !l.receiver;
    const rcvr = `<select class="rcvr${needRecv ? ' missing' : ''}" data-field="receiver" aria-label="Receiver">
      <option value="">${needRecv ? 'None' : ''}</option>${recvs.map((r) => `<option${r === l.receiver ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`;
    // TEMP
    const temp = `<select class="temp ${l.temp || 'none'}" data-field="temp" aria-label="Temp">
      ${l.temp ? '' : '<option value="" selected>—</option>'}${['REF', 'DRY', 'FRZ'].map((t) => `<option${t === l.temp ? ' selected' : ''}>${t}</option>`).join('')}</select>`;

    const tags = (l.load_type === 'pickup' ? '<span class="tag pu">PICK UP</span>' : '') +
      (l.unscheduled ? '<button class="tag uns" data-act="confirm" style="border:0" title="Click to confirm it belongs on the schedule">Not on schedule</button>' : '') +
      (l.status === 'cancelled' ? '<span class="tag gone">Cancelled</span>' : '') +
      (l.status === 'noshow' ? '<span class="tag gone">No-show</span>' : '');

    const ro = st === 'gone' ? 'readonly' : '';
    return `<tr data-id="${l.id}" class="${st}">
      <td>${cell(l, 'appt_time', T.formatAppt(l.appt_time), 'time', ro)}</td>
      <td>${cell(l, 'pos', l.pos, '', ro + ' inputmode="numeric"')}</td>
      <td><div class="vendor-wrap">${cell(l, 'vendor', l.vendor, 'vendor', ro)}${tags}</div></td>
      <td>${cell(l, 'carrier', l.carrier && l.carrier !== l.vendor ? l.carrier : '', 'carrier', ro + ` placeholder="${l.carrier === l.vendor && l.carrier ? 'same' : ''}"`)}</td>
      <td>${cell(l, 'pallets', l.pallets ?? '', '', ro + ' inputmode="numeric"')}</td>
      <td>${temp}</td>
      <td>${cell(l, 'cases', l.cases ?? '', '', ro + ' inputmode="numeric"')}</td>
      <td>${tin}</td>
      <td>${tout}</td>
      <td>${door}</td>
      <td>${rcvr}</td>
      <td><button class="yn${l.breakdown ? ' y' : ''}" data-act="breakdown" aria-label="Breakdown" aria-pressed="${!!l.breakdown}">${l.breakdown ? 'Y' : 'N'}</button></td>
      <td class="noprint"><button class="menu-btn" data-act="menu" aria-label="More for this truck" aria-haspopup="menu">&#8942;</button></td>
    </tr>`;
  }

  // ---------- Editing cells ----------
  function loadById(id) { return state.data.loads.find((l) => l.id === Number(id)); }

  async function patch(id, fields, quiet) {
    try {
      const r = await api('PATCH', '/api/loads/' + id, fields);
      const i = state.data.loads.findIndex((l) => l.id === r.load.id);
      if (i >= 0) state.data.loads[i] = r.load;
      if (r.duplicates && r.duplicates.length) toast(`Heads up: PO ${r.duplicates.join(', ')} is already on this day.`, 'warn');
      else if (!quiet) toast('Saved');
      return r.load;
    } catch (e) { toast(e.message, 'error'); throw e; }
  }

  async function saveCell(input) {
    const tr = input.closest('tr');
    const field = input.dataset.field;
    let value = input.value;
    if (value === input.defaultValue) return true;
    if (field === 'appt_time' && T.parseApptTime(value) === undefined) {
      input.classList.add('bad');
      toast(`Can't read the time "${value}". Try 7, 7:30, 2pm or no appt.`, 'error');
      return false;
    }
    if (field === 'carrier' && value.trim() === '') value = '';
    input.classList.remove('bad');
    try {
      await patch(tr.dataset.id, { [field]: value }, true);
      input.defaultValue = input.value;
      renderRows();
      return true;
    } catch { input.classList.add('bad'); return false; }
  }

  const rowsEl = $('#rows');
  rowsEl.addEventListener('keydown', async (e) => {
    const input = e.target;
    if (!input.matches('input.cell')) return;
    if (e.key === 'Escape') { input.value = input.defaultValue; input.classList.remove('bad'); input.blur(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const tr = input.closest('tr'), field = input.dataset.field;
      const ok = await saveCell(input);
      if (!ok) return;
      // Like Excel: Enter moves down to the same column.
      const next = document.querySelector(`#rows tr[data-id="${tr.dataset.id}"]`)?.nextElementSibling;
      const target = next && next.querySelector(`[data-field="${field}"]`);
      if (target) { target.focus(); target.select && target.select(); }
      else { const add = document.querySelector(`[data-add="${field}"]`) || document.querySelector('[data-add="appt_time"]'); add.focus(); }
    }
  });
  rowsEl.addEventListener('focusin', (e) => { if (e.target.matches('input.cell')) e.target.select(); });
  rowsEl.addEventListener('focusout', (e) => { if (e.target.matches('input.cell') && !e.target.readOnly) saveCell(e.target); });
  rowsEl.addEventListener('change', async (e) => {
    const el = e.target;
    if (!el.matches('select[data-field]')) return;
    const id = el.closest('tr').dataset.id;
    try { await patch(id, { [el.dataset.field]: el.value }, true); } catch { /* shown already */ }
    renderRows();
  });

  // Buttons inside rows
  rowsEl.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('tr').dataset.id;
    const l = loadById(id);
    const act = b.dataset.act;
    try {
      if (act === 'checkout') {
        await api('POST', `/api/loads/${id}/checkout`);
        toast(`${l.vendor || 'Truck'} checked out${l.door ? ', door ' + l.door + ' is free' : ''}.`, '', { label: 'Undo', run: undo });
        load();
      } else if (act === 'arrive') {
        await api('POST', `/api/loads/${id}/checkin`);
        toast(`${l.vendor || 'Truck'} marked as arrived. The timer is running.`, '', { label: 'Undo', run: undo });
        load();
      } else if (act === 'assign') openDoorPicker(l);
      else if (act === 'breakdown') { await patch(id, { breakdown: !l.breakdown }, true); renderRows(); }
      else if (act === 'confirm') { await patch(id, { unscheduled: false }); renderRows(); }
      else if (act === 'menu') openMenu(l, b.getBoundingClientRect());
    } catch (err) { toast(err.message, 'error'); }
  });
  rowsEl.addEventListener('contextmenu', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    e.preventDefault();
    openMenu(loadById(tr.dataset.id), { left: e.clientX, bottom: e.clientY, right: e.clientX });
  });

  // ---------- Door picker ----------
  let doorFor = null;
  function openDoorPicker(l) {
    doorFor = l;
    const { doors, onSite } = state.data;
    const busy = new Map(onSite.filter((x) => x.status === 'door' && x.id !== l.id).map((x) => [x.door, x]));
    const s = state.data.settings;
    const suggest = window.RDoors.pickDoor(l, doors, onSite, s);
    const size = (l.pallets || 0) >= (s.big_pallets || 15) ? 'big' : 'small';
    $('#door-title').textContent = `Assign a door: ${l.vendor || 'truck'}`;
    $('#door-hint').textContent = (l.temp === 'DRY' ? 'Dry load.' : `${l.temp || 'Cold'} load, ${l.pallets || '?'} pallets (${size}).`) +
      (suggest ? ` Suggested: door ${suggest}.` : ' No door fits the rules right now; pick any open door or leave it in the yard.');
    $('#door-grid').innerHTML = doors.map((d) => {
      const who = busy.get(d.number);
      const off = !d.in_service;
      const kind = window.RDoors.kind(d);
      const sub = off ? 'Closed' : who ? esc((who.vendor || 'Taken').slice(0, 12)) : d.number === suggest ? 'Suggested' : kind === 'dry' ? 'Dry' : kind === 'big' ? 'Big' : 'Small';
      return `<button data-door="${d.number}" ${off || who ? 'disabled' : ''} class="${d.number === suggest ? 'match' : ''}"
        aria-label="Door ${d.number}, ${sub}">${d.number}<small>${sub}</small></button>`;
    }).join('');
    $('#door-dialog').showModal();
  }
  $('#door-grid').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-door]');
    if (!b || !doorFor) return;
    try {
      await api('POST', `/api/loads/${doorFor.id}/assign`, { door: Number(b.dataset.door) });
      $('#door-dialog').close();
      toast(`${doorFor.vendor || 'Truck'} is at door ${b.dataset.door}.`, '', { label: 'Undo', run: undo });
      load();
    } catch (err) { toast(err.message, 'error'); }
  });

  // ---------- Row menu ----------
  let menuFor = null;
  function openMenu(l, rect) {
    menuFor = l;
    const m = $('#row-menu');
    const gone = l.status === 'cancelled' || l.status === 'noshow';
    const items = [
      ['details', 'Edit details (driver, notes)'],
      ['move', 'Move to another day'],
      ['copy', 'Copy to another day'],
      ['pickup', l.load_type === 'pickup' ? 'Change to delivery' : 'Change to pick-up'],
      '-',
      ...(l.checkin_at && l.status !== 'out' ? [['unarrive', 'Not arrived after all']] : []),
      ...(l.status === 'out' ? [['reopen', 'Undo check-out (back to door)']] : []),
      ...(gone ? [['restore', 'Put back on the schedule']] : [['cancel', 'Cancelled', 'danger'], ['noshow', 'No-show', 'danger']]),
      ['delete', 'Delete (typo or duplicate)', 'danger'],
      '-',
      ['undo', 'Undo last change'],
    ];
    m.innerHTML = items.map((i) => i === '-' ? '<hr>' : `<button role="menuitem" data-m="${i[0]}" class="${i[2] || ''}">${i[1]}</button>`).join('');
    m.hidden = false;
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(rect.right - w, innerWidth - w - 8)) + 'px';
    m.style.top = Math.max(8, Math.min(rect.bottom + 4, innerHeight - h - 8)) + 'px';
    m.querySelector('button').focus();
  }
  function closeMenu() { $('#row-menu').hidden = true; }
  document.addEventListener('click', (e) => { if (!e.target.closest('#row-menu') && !e.target.closest('[data-act="menu"]')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  $('#row-menu').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    closeMenu();
    const l = menuFor;
    try {
      switch (b.dataset.m) {
        case 'details': openDetails(l); break;
        case 'move': openDate('move', l); break;
        case 'copy': openDate('copy', l); break;
        case 'pickup': await patch(l.id, { load_type: l.load_type === 'pickup' ? 'delivery' : 'pickup' }); load(); break;
        case 'unarrive': await patch(l.id, { status: 'expected', checkin_at: null, door: null, door_at: null }); load(); break;
        case 'reopen': await patch(l.id, { status: l.door ? 'door' : 'yard', checkout_at: null }); load(); break;
        case 'cancel': await patch(l.id, { status: 'cancelled', door: null }, true); toast('Marked cancelled.', '', { label: 'Undo', run: undo }); load(); break;
        case 'noshow': await patch(l.id, { status: 'noshow', door: null }, true); toast('Marked as a no-show.', '', { label: 'Undo', run: undo }); load(); break;
        case 'restore': await patch(l.id, { status: 'expected' }); load(); break;
        case 'delete':
          $('#delete-title').textContent = `Delete ${l.vendor || 'this truck'}${l.pos ? ' (PO ' + l.pos + ')' : ''}?`;
          $('#delete-form').dataset.id = l.id;
          $('#delete-dialog').showModal();
          break;
        case 'undo': undo(); break;
      }
    } catch { /* toast shown */ }
  });

  // ---------- Dialogs ----------
  document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  function openDetails(l) {
    const f = $('#edit-form');
    for (const el of f.elements) if (el.name) el.value = l[el.name] ?? '';
    f.dataset.id = l.id;
    $('#edit-dialog').showModal();
  }
  $('#edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, body = {};
    for (const el of f.elements) if (el.name) body[el.name] = el.value;
    try { await patch(f.dataset.id, body); $('#edit-dialog').close(); load(); } catch { /* shown */ }
  });

  $('#delete-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('DELETE', '/api/loads/' + e.target.dataset.id);
      $('#delete-dialog').close();
      toast('Deleted.', '', { label: 'Undo', run: undo });
      load();
    } catch (err) { toast(err.message, 'error'); }
  });

  let dateMode = 'move', dateFor = null;
  function openDate(mode, l) {
    dateMode = mode; dateFor = l;
    $('#date-title').textContent = mode === 'move' ? `Move ${l.vendor || 'this truck'} to another day` : `Copy ${l.vendor || 'this truck'} to another day`;
    $('#date-ok').textContent = mode === 'move' ? 'Move' : 'Copy';
    $('#date-input').value = T.businessDays(T.addDays(l.sched_date, 1), 1)[0];
    $('#date-dialog').showModal();
  }
  $('#date-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const date = $('#date-input').value;
    try {
      if (dateMode === 'move') await patch(dateFor.id, { sched_date: date }, true);
      else await api('POST', `/api/loads/${dateFor.id}/copy`, { date });
      $('#date-dialog').close();
      const label = T.fromStamp(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      toast(`${dateMode === 'move' ? 'Moved' : 'Copied'} to ${label}.`, '', { label: 'Go there', run: () => goTo(date) });
      load();
    } catch (err) { toast(err.message, 'error'); }
  });

  // ---------- Add row ----------
  const addInputs = [...document.querySelectorAll('#addrow [data-add]')];
  async function addTruck() {
    const msg = $('#add-msg');
    const v = Object.fromEntries(addInputs.map((i) => [i.dataset.add, i.type === 'checkbox' ? i.checked : i.value.trim()]));
    addInputs.forEach((i) => i.classList.remove('bad'));
    msg.textContent = '';
    if (!v.pos && !v.vendor) { msg.textContent = 'Type at least a PO or a vendor.'; return; }
    if (T.parseApptTime(v.appt_time) === undefined) {
      document.querySelector('[data-add="appt_time"]').classList.add('bad');
      msg.textContent = `Can't read the time "${v.appt_time}". Try 7, 7:30, 2pm or no appt.`;
      return;
    }
    // Her habit: "PU" or "pick up" in the carrier column means a pick-up.
    let pickup = v.pickup;
    if (/^(pu|pick\s*up)$/i.test(v.carrier)) { pickup = true; v.carrier = ''; }
    const body = { sched_date: state.date, appt_time: v.appt_time || 'no appt', pos: v.pos, vendor: v.vendor,
      carrier: v.carrier || v.vendor, pallets: v.pallets, temp: v.temp, cases: v.cases,
      load_type: pickup ? 'pickup' : 'delivery' };
    try {
      const r = await api('POST', '/api/loads', body);
      addInputs.forEach((i) => { if (i.type === 'checkbox') i.checked = false; else i.value = ''; });
      if (r.duplicates.length) toast(`Added, but PO ${r.duplicates.join(', ')} was already on this day. Check for a double booking.`, 'warn');
      else if (state.data.day.is_full) toast('Added. Note: this day is marked full.', 'warn');
      else toast(`Added ${r.load.vendor || r.load.pos}.`, '', { label: 'Undo', run: undo });
      await load();
      document.querySelector('[data-add="appt_time"]').focus();
    } catch (e) { msg.textContent = e.message; }
  }
  addInputs.forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTruck(); } }));
  $('#add-btn').addEventListener('click', addTruck);

  // ---------- Header buttons ----------
  async function undo() {
    try {
      const r = await api('POST', '/api/undo');
      toast('Undone.');
      load();
      return r;
    } catch (e) { toast(e.message, 'error'); }
  }
  $('#undo').addEventListener('click', undo);
  $('#print').addEventListener('click', () => window.print());

  // ---------- Load an Excel schedule ----------
  // The file is checked first (nothing saved) so she sees what will be added, then saved on "Add".
  let importFile = null;
  const shortDay = (k) => T.fromStamp(k).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
  function openImport(file) {
    importFile = null;
    $('#import-preview').hidden = true;
    $('#import-go').disabled = true; $('#import-go').textContent = 'Add trucks';
    $('#drop-title').textContent = 'Drop the Excel file here';
    $('#drop-sub').textContent = 'or click to choose it. Same columns as SCHEDULE FOR OPA LOCKA.xlsx.';
    if (!$('#import-dialog').open) $('#import-dialog').showModal();
    if (file) checkImport(file);
  }
  async function sendImport(file, dry) {
    const res = await fetch('/api/import' + (dry ? '?dry=1' : ''), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error || 'Could not read that file.');
    return r;
  }
  async function checkImport(file) {
    $('#drop-title').textContent = file.name;
    $('#drop-sub').textContent = 'Reading…';
    const box = $('#import-preview');
    try {
      const r = await sendImport(file, true);
      importFile = file;
      $('#drop-sub').textContent = 'Click or drop to pick a different file.';
      box.innerHTML = `
        <div class="big">${r.added ? `${r.added} new truck${r.added === 1 ? '' : 's'} to add` : 'Nothing new to add'}</div>
        ${r.days.length ? `<div class="days">${r.days.map((d) => `<span>${esc(shortDay(d.date))} · ${d.n}</span>`).join('')}</div>` : ''}
        ${r.skipped ? `<div class="muted">${r.skipped} already on the schedule, so they'll be left alone (changes to those rows in Excel aren't copied over).</div>` : ''}
        ${r.fullDays.length ? `<div class="muted">Will mark full: ${r.fullDays.map((f) => esc(shortDay(f.date))).join(', ')}</div>` : ''}
        ${r.problems.length ? `<div class="warn">Check these after loading:</div><ul>${r.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}`;
      box.hidden = false;
      const n = r.added + r.fullDays.length;
      $('#import-go').disabled = !n;
      $('#import-go').textContent = r.added ? `Add ${r.added} truck${r.added === 1 ? '' : 's'}` : 'Add trucks';
      if (!r.added && r.fullDays.length) $('#import-go').textContent = 'Mark days full';
    } catch (e) {
      importFile = null;
      $('#drop-sub').textContent = e.message;
      box.hidden = true; $('#import-go').disabled = true;
    }
  }
  $('#import').addEventListener('click', () => openImport());
  $('#import-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) checkImport(f); });
  const drop = $('#drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); document.body.classList.remove('dragging');
    const f = e.dataTransfer.files[0]; if (f) checkImport(f); });
  // Dropping the file anywhere on the schedule page opens the window too.
  let dragDepth = 0;
  const hasFile = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (!hasFile(e) || $('#import-dialog').open) return; dragDepth++; document.body.classList.add('dragging'); });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
  addEventListener('drop', (e) => {
    if (!hasFile(e)) return;
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    const f = e.dataTransfer.files[0]; if (f) openImport(f);
  });
  $('#import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!importFile) return;
    const go = $('#import-go'); go.disabled = true; go.textContent = 'Adding…';
    try {
      const r = await sendImport(importFile, false);
      $('#import-dialog').close();
      toast(`${r.added} truck${r.added === 1 ? '' : 's'} added${r.fullDays.length ? `, ${r.fullDays.length} day${r.fullDays.length === 1 ? '' : 's'} marked full` : ''}.`);
      load();
    } catch (err) { toast(err.message, 'error'); go.disabled = false; go.textContent = 'Try again'; }
  });
  // ---------- Email schedule ----------
  // Saves the .xlsx to Downloads, then opens a pre-filled email in Outlook.
  const email = { days: [], people: [], pick: 'viewed' };
  const dayLabel = (k) => T.fromStamp(k).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + (T.fromStamp(k).getMonth() + 1) + '/' + T.fromStamp(k).getDate();
  const fileDay = (k) => T.fromStamp(k).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + k.slice(5, 7) + '-' + k.slice(8, 10);
  function emailChoices() {
    const today = T.dateKey(), viewed = state.date;
    // "Rest of the week": the viewed day through Friday. On a Friday, next week instead.
    const wd = T.fromStamp(viewed).getDay();
    const start = wd === 5 || wd === 6 || wd === 0 ? T.businessDays(T.addDays(viewed, 1), 1)[0] : viewed;
    const weekDays = [];
    for (let k = start; T.fromStamp(k).getDay() >= 1 && T.fromStamp(k).getDay() <= 5; k = T.addDays(k, 1)) weekDays.push(k);
    const opts = [];
    if (today !== viewed) opts.push({ key: 'today', label: 'Today', days: [today] });
    opts.push({ key: 'viewed', label: dayLabel(viewed), days: [viewed] });
    opts.push({ key: 'week', label: start === viewed ? 'Rest of the week' : 'Next week', days: weekDays });
    return opts;
  }
  function drawEmail() {
    const opts = emailChoices();
    const chosen = opts.find((o) => o.key === email.pick) || opts.find((o) => o.key === 'viewed');
    email.days = chosen.days;
    $('#email-days').innerHTML = opts.map((o) => `<button type="button" data-pick="${o.key}" class="${o === chosen ? 'on' : ''}"
      title="${o.days.map(dayLabel).join(', ')}">${esc(o.label)}</button>`).join('');
    $('#email-people').innerHTML = email.people.length ? email.people.map((p) => `<label>
      <input type="checkbox" data-email="${esc(p.email)}" ${p.on ? 'checked' : ''}><b>${esc(p.name)}</b><span>${esc(p.email)}</span></label>`).join('')
      : '<p class="none">No one saved yet. Use "+ Add someone" below (they\'re kept for next time).</p>';
    const d = email.days;
    $('#email-filename').textContent = `Schedule Opa-locka ${d.length === 1 ? fileDay(d[0]) : fileDay(d[0]) + ' to ' + fileDay(d[d.length - 1])}.xlsx`;
    emailCounts();
    const n = email.people.filter((p) => p.on).length;
    $('#email-go').textContent = n ? `Create email to ${n} ${n === 1 ? 'person' : 'people'}` : 'Create email';
  }
  $('#email').addEventListener('click', async () => {
    try {
      const list = await api('GET', '/api/recipients');
      const was = Object.fromEntries(email.people.map((p) => [p.email, p.on]));
      email.people = list.map((r) => ({ name: r.name, email: r.email, on: r.email in was ? was[r.email] : !!r.default_on }));
    } catch (e) { toast(e.message, 'error'); return; }
    email.pick = 'viewed';
    $('#email-msg').textContent = '';
    $('#email-add').hidden = true;
    drawEmail();
    $('#email-dialog').showModal();
  });
  $('#email-days').addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { email.pick = b.dataset.pick; drawEmail(); } });
  $('#email-people').addEventListener('change', (e) => {
    const p = email.people.find((x) => x.email === e.target.dataset.email);
    if (p) { p.on = e.target.checked; drawEmail(); }
  });
  $('#email-add-toggle').addEventListener('click', () => { $('#email-add').hidden = false; $('#email-add-name').focus(); });
  $('#email-add-save').addEventListener('click', async () => {
    const name = $('#email-add-name').value.trim(), mail = $('#email-add-email').value.trim();
    try {
      const list = await api('POST', '/api/recipients', { name: name || mail, email: mail, default_on: true });
      const was = Object.fromEntries(email.people.map((p) => [p.email, p.on]));
      email.people = list.map((r) => ({ name: r.name, email: r.email, on: r.email in was ? was[r.email] : true }));
      $('#email-add-name').value = ''; $('#email-add-email').value = ''; $('#email-add').hidden = true;
      $('#email-msg').textContent = '';
      drawEmail();
    } catch (err) { $('#email-msg').textContent = err.message; }
  });
  $('#email-add-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#email-add-save').click(); } });
  // Truck counts for the email body, fetched when the days change.
  async function emailCounts() {
    const d = email.days;
    email.counts = await api('GET', `/api/strip?from=${d[0]}&to=${d[d.length - 1]}`).then((r) => r.counts).catch(() => ({}));
  }
  function emailText() {
    const days = email.days;
    let trucks = 0, pallets = 0;
    for (const k of days) { const c = (email.counts || {})[k]; if (c) { trucks += c.trucks; pallets += c.pallets; } }
    const when = days.length === 1 ? dayLabel(days[0]) : `${dayLabel(days[0])} to ${dayLabel(days[days.length - 1])}`;
    return {
      days, to: email.people.filter((p) => p.on).map((p) => p.email),
      subject: `Opa-locka receiving schedule – ${when}`,
      body: `Hi all,\n\nAttached is the Opa-locka receiving schedule for ${when}` +
        (trucks ? ` (${trucks} truck${trucks === 1 ? '' : 's'}, ${pallets} pallets)` : '') + `.\n\nThanks`,
    };
  }
  function download(href, name) {
    const a = document.createElement('a');
    a.href = href; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }
  // Main button: downloads an email with the Excel file already attached. Opening it
  // shows a new Outlook message, ready to Send.
  $('#email-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const m = emailText();
    const q = new URLSearchParams({ days: m.days.join(','), as: 'email', to: m.to.join(','), subject: m.subject, body: m.body });
    download('/api/export/schedule?' + q, $('#email-filename').textContent.replace(/\.xlsx$/, '.eml'));
    $('#email-dialog').close();
    toast('Email saved to Downloads. Open it: Outlook shows it with the schedule attached. Press Send.');
  });
  // Old way, in case Outlook won't open the email file: download the Excel file and
  // open a blank email to drag it into. Runs right on the click so the browser allows mailto.
  $('#email-old').addEventListener('click', () => {
    const m = emailText();
    download('/api/export/schedule?days=' + m.days.join(','), $('#email-filename').textContent);
    const mailto = `mailto:${m.to.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
    window.__lastMailto = mailto;   // handy for checking
    setTimeout(() => { location.href = mailto; }, 400);
    $('#email-dialog').close();
    toast('Excel file saved to Downloads. Drag it into the email, then Send.');
  });
  $('#mark-full').addEventListener('click', async () => {
    const day = state.data.day;
    if (day.is_full) {
      try { await api('PUT', '/api/days/' + state.date, { is_full: false, note: day.note }); toast('Day reopened.'); load(); } catch (e) { toast(e.message, 'error'); }
      return;
    }
    const label = T.fromStamp(state.date).toLocaleDateString('en-US', { weekday: 'long', month: 'numeric', day: 'numeric' });
    $('#full-title').textContent = `Mark ${label} full?`;
    $('#full-note').value = `No more trucks for ${label}. Fully booked.`.toUpperCase();
    $('#full-dialog').showModal();
  });
  $('#full-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('PUT', '/api/days/' + state.date, { is_full: true, note: $('#full-note').value });
      $('#full-dialog').close();
      toast('Day marked full.', '', { label: 'Undo', run: undo });
      load();
    } catch (err) { toast(err.message, 'error'); }
  });

  // ---------- Day strip ----------
  function goTo(date) {
    state.date = date;
    const days = T.businessDays(state.stripStart || T.dateKey(), 5);
    if (!days.includes(date)) state.stripStart = date;
    history.replaceState(null, '', date === T.dateKey() ? '/' : '/?date=' + date);
    load();
  }
  $('#strip-days').addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) goTo(b.dataset.day); });
  $('#prev').addEventListener('click', () => {
    let d = state.stripStart, n = 0;
    while (n < 5) { d = T.addDays(d, -1); const wd = T.fromStamp(d).getDay(); if (wd && wd !== 6) n++; }
    state.stripStart = d; renderStrip();
  });
  $('#next').addEventListener('click', () => {
    state.stripStart = T.businessDays(T.addDays(T.businessDays(state.stripStart, 5)[4], 1), 1)[0]; renderStrip();
  });

  // ---------- Start ----------
  startClock($('#clock'));
  window.RApp.onSignedOut = () => location.reload();
  requirePin(() => {
    load();
    let pending;
    live(() => { clearTimeout(pending); pending = setTimeout(load, 150); });
    setInterval(() => { if (state.data) renderRows(); }, 30000); // keep timers ticking
  });
})();

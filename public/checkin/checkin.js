// Driver check-in on the iPad at the gate. English / Spanish.
// Nothing is remembered between drivers: the form clears after every check-in
// and after 2 minutes of nobody touching it.
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = window.RApp.esc;

  const TEXT = {
    en: {
      title: 'Driver check-in', po: 'PO number', poPickup: 'Optional for pick-ups', poHint: 'Type any one of your PO numbers',
      name: 'Your name', company: 'Company', phone: 'Cell phone', phoneHint: 'So we can reach you',
      trailer: 'Trailer number', optional: 'Optional', drop: 'Dropping off', pick: 'Picking up', walkin: 'Walk-in, no PO', go: 'Check in',
      tapReset: 'Tap anywhere to finish',
      isThisYou: 'Tap your load:', noMatch: "We don't see this PO on today's schedule. You can still check in.",
      alreadyHere: 'Already checked in', needPo: 'Please type your PO number.', needName: 'Please type your name.',
      needCompany: 'Please type your company.', sending: 'Checking in…',
      thanks: (n) => `Thanks${n ? ', ' + n : ''}.`, backIn: 'Back in at', door: (d) => `Door ${d}`,
      checkedIn: "You're checked in.", wait: 'Please wait in the yard', waitSub: 'Watch the board in the office or listen for your name.',
      notOnSchedule: "This PO isn't on today's schedule, so the office will confirm it.",
      notOnScheduleNoPo: 'The office will confirm your pick-up.',
      notOnScheduleWalkin: 'The office will come and confirm your load.',
      already: 'You are already checked in.', seeOffice: 'Please see the receiving office.',
      offline: "Can't reach the office system right now. Please see the receiving office.",
    },
    es: {
      title: 'Registro de conductores', po: 'Número de PO', poPickup: 'Opcional si viene a recoger', poHint: 'Escriba uno de sus números de PO',
      name: 'Su nombre', company: 'Compañía', phone: 'Celular', phoneHint: 'Para poder contactarle',
      trailer: 'Número de tráiler', optional: 'Opcional', drop: 'Vengo a entregar', pick: 'Vengo a recoger', walkin: 'Sin cita, sin PO', go: 'Registrarme',
      tapReset: 'Toque la pantalla para terminar',
      isThisYou: 'Toque su carga:', noMatch: 'No vemos este PO en el horario de hoy. Puede registrarse de todos modos.',
      alreadyHere: 'Ya registrado', needPo: 'Escriba su número de PO.', needName: 'Escriba su nombre.',
      needCompany: 'Escriba su compañía.', sending: 'Registrando…',
      thanks: (n) => `Gracias${n ? ', ' + n : ''}.`, backIn: 'Diríjase a la', door: (d) => `Puerta ${d}`,
      checkedIn: 'Ya está registrado.', wait: 'Por favor espere en el patio', waitSub: 'Mire la pantalla en la oficina o espere a que lo llamen.',
      notOnSchedule: 'Este PO no está en el horario de hoy; la oficina lo confirmará.',
      notOnScheduleNoPo: 'La oficina confirmará su recogida.',
      notOnScheduleWalkin: 'La oficina confirmará su carga.',
      already: 'Usted ya está registrado.', seeOffice: 'Por favor pase a la oficina de recibo.',
      offline: 'No hay conexión con la oficina. Por favor pase a la oficina de recibo.',
    },
  };

  let lang = 'en';
  let kind = 'delivery';
  let picked = null;        // the schedule row the driver tapped
  let matches = [];
  const t = (k, ...a) => (typeof TEXT[lang][k] === 'function' ? TEXT[lang][k](...a) : TEXT[lang][k]);

  function applyLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-t]').forEach((el) => (el.textContent = t(el.dataset.t)));
    document.querySelectorAll('[data-ph]').forEach((el) => (el.placeholder = t(el.dataset.ph)));
    document.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
    drawMatches();
  }
  function setKind(k) {
    kind = k;
    document.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === k));
    $('#po-opt').hidden = k !== 'pickup';
    // Walk-ins have no PO, so the PO box goes away for them.
    $('#po-field').hidden = k === 'walkin';
    if (k === 'walkin') { $('#po').value = ''; picked = null; matches = []; drawMatches(); }
    if (k !== 'delivery') clearErr('po');
  }
  document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.lang; applyLang(); touch(); }));
  document.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { setKind(b.dataset.kind); touch(); }));

  // ---------- PO matching as they type ----------
  let lookupTimer, lookupSeq = 0;
  $('#po').addEventListener('input', () => {
    picked = null;
    clearErr('po');
    clearTimeout(lookupTimer);
    lookupTimer = setTimeout(lookup, 250);
    touch();
  });
  async function lookup() {
    const q = $('#po').value.trim();
    const seq = ++lookupSeq;
    if (q.replace(/\D/g, '').length < 4) { matches = []; drawMatches(); return; }
    try {
      const rows = await (await fetch('/api/checkin/lookup?q=' + encodeURIComponent(q))).json();
      if (seq !== lookupSeq) return;          // a newer keystroke is on its way
      matches = Array.isArray(rows) ? rows : [];
      // One exact PO match: select it for them.
      const exact = matches.filter((m) => !m.here && m.pos.split('/').includes(q.replace(/\D/g, '')));
      if (exact.length === 1) choose(exact[0]);
      drawMatches();
    } catch { /* offline: they can still submit; the error shows then */ }
  }
  function drawMatches() {
    const box = $('#matches');
    const q = $('#po').value.replace(/\D/g, '');
    if (q.length < 4) { box.innerHTML = ''; return; }
    if (!matches.length) {
      box.innerHTML = q.length >= 7 ? `<p class="match-note">${esc(t('noMatch'))}</p>` : '';
      return;
    }
    box.innerHTML = `<p class="match-note">${esc(t('isThisYou'))}</p>` + matches.map((m) => `
      <button type="button" class="match${picked && picked.id === m.id ? ' sel' : ''}" data-id="${m.id}" ${m.here ? 'disabled' : ''}>
        <span><b>${esc(m.vendor)}</b>${m.carrier ? ' · ' + esc(m.carrier) : ''}<br><span>PO ${esc(m.pos.replace(/\//g, ' / '))} · ${esc(m.appt)}</span></span>
        ${m.here ? `<span>${esc(t('alreadyHere'))}</span>` : '<i class="tick" aria-hidden="true"></i>'}
      </button>`).join('');
  }
  function choose(m) {
    picked = m;
    if (m.load_type) setKind(m.load_type);
    if (!$('#company').value && m.carrier) $('#company').value = m.carrier;
    drawMatches();
  }
  $('#matches').addEventListener('click', (e) => {
    const b = e.target.closest('.match');
    if (!b || b.disabled) return;
    const m = matches.find((x) => x.id === Number(b.dataset.id));
    if (m) choose(m);
    touch();
  });

  // ---------- Submit ----------
  function showErr(field, msg) { $('#err-' + field).textContent = msg; const i = { po: '#po', name: '#name', company: '#company' }[field]; $(i).classList.add('bad'); }
  function clearErr(field) { $('#err-' + field).textContent = ''; const i = { po: '#po', name: '#name', company: '#company' }[field]; $(i).classList.remove('bad'); }
  ['name', 'company'].forEach((f) => $('#' + f).addEventListener('input', () => { clearErr(f); touch(); }));

  $('#form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      pos: $('#po').value, driver_name: $('#name').value.trim(), driver_company: $('#company').value.trim(),
      driver_phone: $('#phone').value.trim(), trailer: $('#trailer').value.trim(), load_type: kind,
      load_id: picked ? picked.id : null,
    };
    let bad = false;
    if (!body.pos.replace(/\D/g, '') && kind === 'delivery') { showErr('po', t('needPo')); bad = true; }
    if (!body.driver_name) { showErr('name', t('needName')); bad = true; }
    if (!body.driver_company) { showErr('company', t('needCompany')); bad = true; }
    if (bad) return;
    const go = $('#go');
    go.disabled = true; go.textContent = t('sending');
    try {
      const res = await fetch('/api/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const r = await res.json();
      if (!res.ok) {
        if (r.field) showErr(r.field === 'po' ? 'po' : r.field, r.field === 'po' ? t('needPo') : r.field === 'name' ? t('needName') : t('needCompany'));
        else confirmScreen({ result: 'offline' });
        return;
      }
      confirmScreen(r, body.driver_name.split(/\s+/)[0], body.pos);
    } catch {
      confirmScreen({ result: 'offline' });
    } finally {
      go.disabled = false; go.textContent = t('go');
    }
  });

  // ---------- Confirmation ----------
  let doneTimer;
  function confirmScreen(r, first, po) {
    const card = $('#done-card');
    const check = '<svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#1F9D55" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M7.5 12.5l3 3 6-6.5"></path></svg>';
    const poLine = po ? `<span class="sub">PO ${esc(po.replace(/\s+/g, ' ').trim())}</span>` : '';
    if (r.result === 'already') {
      card.innerHTML = `<span class="office">${esc(t('already'))}</span><span class="line">${esc(t('seeOffice'))}</span>`;
    } else if (r.result === 'offline') {
      card.innerHTML = `<span class="office">${esc(t('offline'))}</span>`;
    } else if (r.door) {
      card.innerHTML = `${check}<span class="line">${esc(t('thanks', first))} ${esc(t('backIn'))}</span><span class="door">${esc(t('door', r.door))}</span>${poLine}`;
    } else {
      card.innerHTML = `${check}<span class="line">${esc(t('checkedIn'))}</span><span class="wait">${esc(t('wait'))}</span>
        <span class="sub">${esc(t('waitSub'))}</span>${r.result === 'unscheduled' ? `<span class="sub">${esc(t(po && po.trim() ? 'notOnSchedule' : kind === 'pickup' ? 'notOnScheduleNoPo' : 'notOnScheduleWalkin'))}</span>` : ''}${poLine}`;
    }
    $('#done').hidden = false;
    clearTimeout(doneTimer);
    doneTimer = setTimeout(reset, r.result === 'offline' ? 15000 : 10000);
  }
  $('#done').addEventListener('click', reset);

  // ---------- Reset for the next driver ----------
  function reset() {
    clearTimeout(doneTimer);
    $('#done').hidden = true;
    $('#form').reset();
    ['po', 'name', 'company'].forEach(clearErr);
    picked = null; matches = [];
    setKind('delivery');
    lang = 'en';
    applyLang();
    document.activeElement && document.activeElement.blur();
    window.scrollTo(0, 0);
    // Pick up a new or removed logo between drivers.
    fetch('/api/board').then((r) => r.json()).then((b) => window.RApp.showLogo(b.logo)).catch(() => {});
  }
  let idleTimer;
  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if ($('#done').hidden) reset(); }, 120000);
  }
  ['#phone', '#trailer'].forEach((s) => $(s).addEventListener('input', touch));

  applyLang();
})();

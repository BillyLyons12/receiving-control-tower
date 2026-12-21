// Small helpers every page uses: talking to the server, live updates, messages.
(function () {
  const PAGE = document.body.dataset.page || 'page';

  // Call the server. Returns the JSON, or throws an Error with a plain message.
  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Page': PAGE },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty reply */ }
    if (res.status === 401 && window.RApp.onSignedOut) window.RApp.onSignedOut();
    if (!res.ok) throw new Error((data && data.error) || 'Something went wrong. Please try again.');
    return data;
  }

  // Keep a live connection open. onChange runs whenever anything changes
  // anywhere, and every 30 s as a safety net in case a message was missed.
  function live(onChange) {
    const badge = document.getElementById('conn');
    let es, fallback;
    function connect() {
      es = new EventSource('/events');
      es.addEventListener('open', () => { if (badge) badge.classList.remove('show'); onChange({ what: 'reconnect' }); });
      es.addEventListener('changed', (e) => onChange(JSON.parse(e.data)));
      es.addEventListener('error', () => { if (badge) badge.classList.add('show'); });
    }
    connect();
    fallback = setInterval(() => onChange({ what: 'poll' }), 30000);
    return () => { es.close(); clearInterval(fallback); };
  }

  // A message at the bottom of the screen. kind: '', 'error' or 'warn'.
  let toastTimer;
  function toast(text, kind = '', action) {
    let el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.className = 'show ' + kind;
    el.textContent = text;
    if (action) {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.onclick = () => { el.className = ''; action.run(); };
      el.appendChild(b);
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, kind === 'error' ? 7000 : 4500);
  }

  // Escape text before putting it into HTML.
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Clock in the top bar: "Fri Dec 18 · 11:20 AM"
  function startClock(el) {
    const tick = () => {
      const n = window.RTime ? window.RTime.now() : new Date();
      el.textContent = n.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) +
        ' · ' + n.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    };
    tick();
    setInterval(tick, 5000);
  }

  // PIN screen. Calls done() once the device is signed in.
  async function requirePin(done) {
    const me = await api('GET', '/api/me');
    if (me.signedIn) return done();
    const dlg = document.createElement('dialog');
    dlg.className = 'pin-dialog';
    dlg.innerHTML = `<form method="dialog">
      <h2>Enter the PIN</h2>
      <p style="margin:0 0 14px;color:var(--muted)">You only need to do this once on this computer.</p>
      <div class="field"><label for="pin-input">PIN</label>
        <input id="pin-input" type="password" inputmode="numeric" autocomplete="off" maxlength="6" style="font-size:28px;letter-spacing:8px;text-align:center"></div>
      <p id="pin-err" style="color:var(--over-ink);font-weight:600;min-height:20px;margin:0"></p>
      <div class="actions"><button class="btn primary" type="submit">Sign in</button></div></form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    dlg.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('POST', '/api/login', { pin: dlg.querySelector('input').value });
        dlg.close(); dlg.remove(); done();
      } catch (err) {
        dlg.querySelector('#pin-err').textContent = err.message;
        dlg.querySelector('input').select();
      }
    });
    dlg.showModal();
  }

  // Company logo: every <img data-logo> shows /logo, or stays hidden if none was uploaded.
  let logoShown;
  function showLogo(version) {
    if (version === logoShown) return;
    logoShown = version;
    document.querySelectorAll('img[data-logo]').forEach((img) => {
      img.hidden = true;
      if (version === null) return;
      img.onload = () => { img.hidden = false; };
      img.onerror = () => { img.hidden = true; };
      img.src = '/logo?v=' + encodeURIComponent(version || Date.now());
    });
  }
  showLogo('');

  window.RApp = { api, live, toast, esc, startClock, requirePin, showLogo, onSignedOut: null };
})();

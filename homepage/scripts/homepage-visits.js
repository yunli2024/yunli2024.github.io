(() => {
  const footer = document.querySelector('.visitor-stats');
  if (!footer) return;
  const optedOut = navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  const isHomepage = location.origin === 'https://yunli2024.github.io' && /^\/(zh\/)?(index\.html)?$/.test(location.pathname);
  const worker = 'https://hot100-sync.12410922.workers.dev';
  const challenge = new URLSearchParams(location.hash.slice(1)).get('visitBrowser');
  if (isHomepage && /^[0-9a-f-]{36}$/.test(challenge ?? '')) {
    returnBrowser(challenge);
    return;
  }
  if (optedOut) return;
  footer.hidden = false;
  if (!isHomepage) return;

  const api = worker + '/api/visits';
  const page = location.pathname.startsWith('/zh/') ? '/zh/' : '/';
  const output = footer.querySelector('[data-visitor-count]');
  const maxVisibleMs = 7 * 86400 * 1000;
  let identity;
  let displayed = 0;
  let currentVisit;

  // Read and create in one transaction so two first-time tabs share the same ID.
  function browserId() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('homepage-visits', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('settings');
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('Storage unavailable'));
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('settings', 'readwrite');
        const store = tx.objectStore('settings');
        let id;
        const lookup = store.get('browser');
        lookup.onsuccess = () => {
          id = lookup.result;
          if (!id) { id = crypto.randomUUID(); store.put(id, 'browser'); }
        };
        tx.oncomplete = () => { db.close(); resolve(id); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  async function returnBrowser(challenge) {
    history.replaceState(history.state, '', location.pathname + location.search);
    const params = new URLSearchParams({ visitBrowser: challenge });
    if (!optedOut && typeof crypto.randomUUID === 'function') {
      const id = await browserId().catch(() => null);
      if (id) params.set('browserId', id);
    }
    const report = new URL('/visitors/', worker);
    report.hash = params.toString();
    location.replace(report.href);
  }

  function requestVisit(body, signal) {
    const options = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal };
    if (body) Object.assign(options, {
      method: 'POST', keepalive: true, body: JSON.stringify(body),
      // A text payload can be sent on exit without waiting for a CORS preflight.
      headers: { 'Content-Type': body.visibleMs === undefined ? 'application/json' : 'text/plain;charset=UTF-8' }
    });
    return fetch(api, options);
  }

  async function send(body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), 6000);
      try {
        const response = await requestVisit(body, timeout.signal);
        if (response.ok) return (await response.json()).visitors;
        if (response.status < 500) return null;
      } catch { /* A retry uses the same receipt if the first response was lost. */ }
      finally { clearTimeout(timer); }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 500));
    }
    return null;
  }

  function reportDuration(view) {
    if (!view?.body) return;
    const activeMs = view.visibleSince === null ? 0 : performance.now() - view.visibleSince;
    const visibleMs = Math.min(maxVisibleMs, Math.floor(view.visibleMs + activeMs));
    if (visibleMs <= view.reportedMs) return;
    view.reportedMs = visibleMs;
    requestVisit({ ...view.body, visibleMs }).catch(() => {});
  }

  function pauseVisit() {
    if (!currentVisit || currentVisit.visibleSince === null) return;
    currentVisit.visibleMs += performance.now() - currentVisit.visibleSince;
    currentVisit.visibleSince = null;
    reportDuration(currentVisit);
  }

  async function visit() {
    const view = { body: null, visibleMs: 0, reportedMs: 0,
      visibleSince: document.visibilityState === 'visible' ? performance.now() : null };
    currentVisit = view;
    identity ??= typeof crypto.randomUUID === 'function' ? browserId().catch(() => null) : Promise.resolve(null);
    const id = await identity;
    const body = id ? { eventId: crypto.randomUUID(), browserId: id, page } : null;
    const total = await send(body);
    if (body && Number.isSafeInteger(total)) {
      view.body = body;
      if (view.visibleMs > 0) reportDuration(view);
    }
    if (Number.isSafeInteger(total) && total >= displayed) {
      displayed = total;
      output.textContent = total.toLocaleString(document.documentElement.lang);
      output.removeAttribute('title');
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') pauseVisit();
    else if (currentVisit?.visibleSince === null) currentVisit.visibleSince = performance.now();
  });
  window.addEventListener('pagehide', pauseVisit);
  window.addEventListener('pageshow', event => { if (event.persisted) visit(); });
  setInterval(() => reportDuration(currentVisit), 30_000);
  if (document.prerendering) document.addEventListener('prerenderingchange', visit, { once: true });
  else visit();
})();

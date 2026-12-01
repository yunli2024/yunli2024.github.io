(() => {
  const footer = document.querySelector('.visitor-stats');
  if (!footer) return;
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  footer.hidden = false;
  if (location.origin !== 'https://yunli2024.github.io' || !/^\/(zh\/)?(index\.html)?$/.test(location.pathname)) return;

  const api = 'https://hot100-sync.12410922.workers.dev/api/visits';
  const page = location.pathname.startsWith('/zh/') ? '/zh/' : '/';
  const output = footer.querySelector('[data-visitor-count]');
  let identity;
  let displayed = 0;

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

  async function send(body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), 6000);
      try {
        const options = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: timeout.signal };
        if (body) Object.assign(options, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true
        });
        const response = await fetch(api, options);
        if (response.ok) return (await response.json()).visitors;
        if (response.status < 500) return null;
      } catch { /* A retry uses the same receipt if the first response was lost. */ }
      finally { clearTimeout(timer); }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 500));
    }
    return null;
  }

  async function visit() {
    identity ??= typeof crypto.randomUUID === 'function' ? browserId().catch(() => null) : Promise.resolve(null);
    const id = await identity;
    const total = await send(id ? { eventId: crypto.randomUUID(), browserId: id, page } : null);
    if (Number.isSafeInteger(total) && total >= displayed) {
      displayed = total;
      output.textContent = total.toLocaleString(document.documentElement.lang);
      output.removeAttribute('title');
    }
  }
  window.addEventListener('pageshow', event => { if (event.persisted) visit(); });
  if (document.prerendering) document.addEventListener('prerenderingchange', visit, { once: true });
  else visit();
})();

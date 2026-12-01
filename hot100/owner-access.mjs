export async function ownerRequest(api, path, auth, body) {
  const headers = { Accept: 'application/json' };
  if (auth?.token) headers.Authorization = 'Bearer ' + auth.token;
  if (body) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const payload = body ? JSON.stringify(body) : undefined;
  try {
    const result = await fetch(api + path, { method: body ? 'POST' : 'GET', headers,
      body: payload, cache: 'no-store', signal: controller.signal,
      keepalive: path === '/state' && Boolean(payload) && new TextEncoder().encode(payload).length <= 60000 });
    if (!result.ok) throw Object.assign(new Error('HTTP ' + result.status), { status: result.status });
    return await result.json();
  } finally { clearTimeout(timeout); }
}

const base64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export async function beginLogin(api, verifierKey) {
  const verifier = base64(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(verifierKey, verifier);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const params = new URLSearchParams({ challenge: base64(new Uint8Array(hash)), return_to: location.origin + location.pathname });
  location.assign(api + '/auth/start?' + params);
}

export async function finishLogin(api, verifierKey) {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('ticket') && !params.has('loginError')) return null;
  history.replaceState(null, '', location.pathname + location.search);
  if (params.has('loginError')) {
    const errors = { owner: '此账号没有访问个人记录的权限', cancelled: '登录已取消', expired: '登录已过期，请重试' };
    throw new Error(errors[params.get('loginError')] || 'GitHub 登录失败，请重试');
  }
  if (!api) throw new Error('GitHub 登录失败，请重试');
  try {
    const verifier = sessionStorage.getItem(verifierKey);
    return await ownerRequest(api, '/auth/exchange', null, { ticket: params.get('ticket'), verifier });
  } catch { throw new Error('登录未完成，请重新登录'); }
  finally { sessionStorage.removeItem(verifierKey); }
}

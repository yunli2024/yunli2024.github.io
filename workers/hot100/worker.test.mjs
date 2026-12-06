import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handle } from './worker.mjs';
import { expireVisits } from './visits.mjs';

const site = 'https://example.github.io/hot100/';
const origin = new URL(site).origin;
const api = 'https://hot100-test.example';
const pkce = async text => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('base64url');

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('./visits.sql', import.meta.url), 'utf8'));
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const prepared = (values = []) => ({
        bind: (...next) => prepared(next),
        first: async () => statement.get(...values),
        all: async () => ({ results: statement.all(...values) }),
        run: () => statement.columns().length
          ? { results: statement.all(...values), meta: { changes: 0 } }
          : { results: [], meta: { changes: Number(statement.run(...values).changes) } }
      });
      return prepared();
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    }
  };
}

function fixture(fetchSource, overrides = {}) {
  const env = { DB: database(), SITE_URL: site, OWNER_GITHUB_ID: '42', GITHUB_CLIENT_ID: 'test-id', GITHUB_CLIENT_SECRET: 'test-secret', ...overrides };
  return async function call(path, { token, body, cookie, ip, cf, contentType = 'application/json',
    requestOrigin = origin, userId = 42 } = {}) {
    const headers = new Headers({ Origin: requestOrigin });
    if (token) headers.set('Authorization', 'Bearer ' + token);
    if (cookie) headers.set('Cookie', cookie);
    if (ip) headers.set('CF-Connecting-IP', ip);
    if (body) headers.set('Content-Type', contentType);
    const request = new Request(api + path, { headers, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined });
    if (cf) request.cf = cf;
    return handle(request, env, async (url, init) => {
      if (url.startsWith('https://raw.githubusercontent.com/')) return fetchSource(url, init);
      if (url.endsWith('/access_token')) {
        assert.ok(JSON.parse(init.body).code_verifier);
        return Response.json({ access_token: 'fake-github-token' });
      }
      assert.equal(init.headers.Authorization, 'Bearer fake-github-token');
      return Response.json({ id: userId, login: 'tester' });
    });
  };
}

async function handoff(call, userId = 42, returnTo, requestOrigin = origin) {
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const params = new URLSearchParams({ challenge: await pkce(verifier) });
  if (returnTo) params.set('return_to', returnTo);
  const start = await call('/auth/start?' + params, { requestOrigin });
  assert.equal(start.status, 302);
  const target = new URL(start.headers.get('Location'));
  assert.equal(target.origin, 'https://github.com');
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  const callback = '/auth/callback?state=' + target.searchParams.get('state') + '&code=test';
  const cookie = start.headers.get('Set-Cookie').split(';')[0];
  const finish = await call(callback, { cookie, userId, requestOrigin });
  return { result: new URL(finish.headers.get('Location')), callback, cookie, verifier };
}

async function login(call) {
  const { result, verifier } = await handoff(call);
  const ticket = new URLSearchParams(result.hash.slice(1)).get('ticket');
  const response = await call('/auth/exchange', { body: { ticket, verifier } });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

const edit = (kind, id, value) => ({ uid: crypto.randomUUID(), kind, id, value });
const push = async (call, token, edits) => {
  const response = await call('/state', { token, body: { edits } });
  assert.equal(response.status, 200);
  return response.json();
};

test('OAuth handoff is origin-bound, browser-bound, owner-only and single-use', async () => {
  const call = fixture();
  assert.equal((await call('/state')).status, 401);
  assert.equal((await call('/state', { requestOrigin: 'https://foreign.example' })).status, 403);
  assert.equal((await handoff(call, 43)).result.hash, '#loginError=owner');
  const { result, callback, cookie, verifier } = await handoff(call);
  const ticket = new URLSearchParams(result.hash.slice(1)).get('ticket');
  assert.equal(result.origin + result.pathname, site);
  assert.ok(ticket);
  assert.equal((await call(callback, { cookie })).headers.get('Location'), site + '#loginError=cancelled');
  assert.equal((await call(callback)).headers.get('Location'), site + '#loginError=expired');
  assert.equal((await call('/auth/exchange', { body: { ticket, verifier: 'a'.repeat(43) } })).status, 401);
  const exchange = () => call('/auth/exchange', { body: { ticket, verifier } });
  const session = await (await exchange()).json();
  assert.equal(session.account, '42');
  assert.equal((await exchange()).status, 401);
  assert.equal((await call('/logout', { token: session.token, body: {} })).status, 200);
  assert.equal((await call('/state', { token: session.token })).status, 401);
});

test('reader entry returns to its own allowed host and rejects arbitrary return addresses', async () => {
  const readerSite = api + '/';
  const call = fixture(undefined, { READER_SITE_URL: readerSite });
  const challenge = 'a'.repeat(43);
  for (const returnTo of ['https://foreign.example/', readerSite + '?next=foreign', site + 'other']) {
    const response = await call('/auth/start?' + new URLSearchParams({ challenge, return_to: returnTo }));
    assert.equal(response.status, 400);
  }
  const { result, verifier } = await handoff(call, 42, readerSite, api);
  assert.equal(result.origin + result.pathname, readerSite);
  const ticket = new URLSearchParams(result.hash.slice(1)).get('ticket');
  const session = await (await call('/auth/exchange', { requestOrigin: api, body: { ticket, verifier } })).json();
  for (const requestOrigin of [origin, api]) {
    const response = await call('/state', { token: session.token, requestOrigin });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), requestOrigin);
  }
  assert.equal((await handoff(call, 43, readerSite, api)).result.href, readerSite + '#loginError=owner');
  const start = await call('/auth/start?' + new URLSearchParams({ challenge, return_to: readerSite }), { requestOrigin: api });
  const target = new URL(start.headers.get('Location'));
  const cancelled = await call('/auth/callback?state=' + target.searchParams.get('state'), {
    requestOrigin: api, cookie: start.headers.get('Set-Cookie').split(';')[0]
  });
  assert.equal(cancelled.headers.get('Location'), readerSite + '#loginError=cancelled');

  const db = database();
  const legacy = fixture(undefined, { DB: db, READER_SITE_URL: readerSite });
  const pending = await legacy('/auth/start?challenge=' + challenge);
  await db.prepare('UPDATE login_attempts SET return_to = NULL WHERE state = ?')
    .bind(new URL(pending.headers.get('Location')).searchParams.get('state')).run();
  const finish = await legacy('/auth/callback?state=' + new URL(pending.headers.get('Location')).searchParams.get('state') + '&code=test', {
    cookie: pending.headers.get('Set-Cookie').split(';')[0]
  });
  assert.equal(new URL(finish.headers.get('Location')).origin + new URL(finish.headers.get('Location')).pathname, site);
});

test('static reader assets are public while statements and progress stay authenticated', async () => {
  const assetPaths = [];
  const call = fixture(undefined, { READER_SITE_URL: api + '/', ASSETS: {
    async fetch(request) {
      assetPaths.push(new URL(request.url).pathname);
      return new Response('<html>Reader</html>', { headers: { 'Content-Type': 'text/html' } });
    }
  } });
  const response = await call('/', { requestOrigin: api });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'text/html');
  assert.equal(await response.text(), '<html>Reader</html>');
  assert.equal((await call('/statements/1', { requestOrigin: api })).status, 401);
  assert.equal((await call('/state', { requestOrigin: api })).status, 401);
  assert.equal((await call('/state', { requestOrigin: 'https://foreign.example' })).status, 403);
  assert.deepEqual(assetPaths, ['/']);
});

test('two device sessions merge changes, retries do not replay an obsolete edit', async () => {
  const call = fixture();
  const laptop = await login(call);
  const phone = await login(call);
  const note = edit('note', 1, '先检查补数');
  const move = edit('move', 287, 1);
  await Promise.all([push(call, laptop, [note, move]), push(call, phone, [edit('favorite', 1, true)])]);
  const read = async token => (await call('/state', { token })).json();
  const merged = await read(phone);
  assert.equal(merged.state.notes[1], '先检查补数');
  assert.deepEqual(merged.state.favorites, [1]);
  assert.deepEqual(merged.state.order.slice(0, 3), [287, 1, 49]);
  assert.equal(new Set(merged.state.order).size, 100);
  await push(call, phone, [edit('note', 1, '手机更新'), edit('move', 287, null)]);
  const newer = await read(phone);
  assert.deepEqual(await push(call, laptop, [note, move]), newer);
  assert.equal(newer.state.notes[1], '手机更新');
  assert.equal(newer.state.order.at(-1), 287);
  assert.deepEqual(await read(laptop), newer);
  assert.equal((await call('/state', { token: phone, body: { edits: [edit('move', 1, 1)] } })).status, 400);
});

const originalHtml = '<p>这是用于验证完整题面读取的中文测试数据，文字与空格应保留原样。</p>\n<pre>input = [4, 1, 6]\noutput = 2</pre><p>约束为 10<sup>4</sup>，这是测试条件。</p>';
const sourceDocument = '# [1. Test](https://leetcode.cn/problems/two-sum/)\n' +
  '<!-- description:start -->\n' + originalHtml + '\n<!-- description:end -->\n## Solution\nPRIVATE_SOLUTION_MUST_NOT_APPEAR';

test('original statements require login, keep text intact, exclude solutions and cache privately', async () => {
  let requests = 0;
  const call = fixture(async url => {
    requests++;
    assert.match(url, /0001\.Two%20Sum\/README\.md$/);
    return new Response(sourceDocument);
  });
  assert.equal((await call('/statements/1')).status, 401);
  assert.equal(requests, 0);
  const token = await login(call);
  const response = await call('/statements/1', { token });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const record = await response.json();
  assert.equal(record.html, originalHtml);
  assert.equal(record.id, 1);
  assert.equal(record.language, 'zh-CN');
  assert.match(record.sourceUrl, /^https:\/\/github\.com\/doocs\/leetcode\/blob\//);
  assert.equal(record.license, 'CC BY-SA 4.0');
  assert.equal(record.html.includes('PRIVATE_SOLUTION'), false);
  assert.deepEqual(await (await call('/statements/1', { token })).json(), record);
  assert.equal(requests, 1);
  assert.equal((await call('/statements/9999', { token })).status, 404);
  assert.equal((await call('/statements/1?language=en', { token })).status, 400);
  assert.equal((await call('/statements/1', { token, body: {} })).status, 405);
  await call('/logout', { token, body: {} });
  assert.equal((await call('/statements/1', { token })).status, 401);
});

test('source failures and incomplete descriptions remain retryable', async () => {
  let source = 'An incomplete upstream response';
  let requests = 0;
  const call = fixture(async () => { requests++; return new Response(source); });
  const token = await login(call);
  assert.equal((await call('/statements/1', { token })).status, 503);
  source = sourceDocument;
  assert.equal((await call('/statements/1', { token })).status, 200);
  assert.equal(requests, 2);
});

function visitFixture(kvOverrides = {}) {
  const db = database();
  const kv = new Map();
  const call = fixture(undefined, { DB: db, READER_SITE_URL: api + '/', VISIT_IPS: {
    put: async (key, value, { expiration }) => { kv.set(key, { value, expiration }); },
    delete: async key => { kv.delete(key); },
    get: async keys => new Map(keys.map(key => {
      const row = kv.get(key);
      return [key, row && row.expiration > Date.now() / 1000 ? row.value : null];
    })),
    ...kvOverrides
  } });
  return { db, kv, call };
}

const newVisit = (browserId, page = '/') => ({ browserId, page, eventId: crypto.randomUUID() });

test('a refresh and a language switch count three views for one browser; concurrent retries count once', async () => {
  const { call, kv } = visitFixture();
  const browser = crypto.randomUUID();
  const event = newVisit(browser);
  const ip = '203.0.113.24';
  const record = body => call('/api/visits', { body, ip });
  assert.deepEqual(await (await call('/api/visits')).json(), { visitors: 0 });
  await Promise.all([record(event), record(event), record(event)]);
  assert.equal(kv.size, 1);
  await record(newVisit(browser));
  assert.deepEqual(await (await record(newVisit(browser, '/zh/'))).json(), { visitors: 1 });
  const token = await login(call);
  const report = await (await call('/api/visits/report', { token })).json();
  assert.deepEqual(report.total, { visitors: 1, views: 3, enViews: 2, zhViews: 1 });
  assert.deepEqual(report.today, report.total);
  assert.deepEqual(report.visits.map(v => [v.page, v.ip]), [['/zh/', ip], ['/', ip], ['/', ip]]);
  await record(newVisit(crypto.randomUUID()));
  assert.deepEqual(await (await call('/api/visits')).json(), { visitors: 2 });
});

test('visit details use the owner-only OAuth handoff; collection accepts only homepage paths and uses edge IP', async () => {
  const { call } = visitFixture();
  const event = newVisit(crypto.randomUUID());
  const admin = api + '/visitors/';
  assert.equal((await call('/api/visits/report')).status, 401);
  assert.equal((await call('/api/visits/report', { token: 'a'.repeat(43) })).status, 401);
  assert.equal((await handoff(call, 43, admin, api)).result.hash, '#loginError=owner');
  const { result, verifier } = await handoff(call, 42, admin, api);
  assert.equal(result.origin + result.pathname, admin);
  const ticket = new URLSearchParams(result.hash.slice(1)).get('ticket');
  const { token } = await (await call('/auth/exchange', { body: { ticket, verifier } })).json();
  for (const body of [{ ...event, page: '/private?x=1' }, { ...event, eventId: '' }, { ...event, browserId: [event.browserId] }]) {
    assert.equal((await call('/api/visits', { body })).status, 400);
  }
  assert.equal((await call('/api/visits', { body: event, requestOrigin: api })).status, 403);
  assert.equal((await call('/api/visits', { body: { ...event, padding: 'x'.repeat(520) } })).status, 413);
  const response = await call('/api/visits', { body: { ...event, ip: '192.0.2.88' }, ip: '2001:db8::42' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(await response.json(), { visitors: 1 });
  const privateResponse = await call('/api/visits/report', { token });
  assert.equal(privateResponse.headers.get('Cache-Control'), 'no-store');
  assert.equal((await privateResponse.json()).visits[0].ip, '2001:db8::42');
  await call('/logout', { token, body: {} });
  assert.equal((await call('/api/visits/report', { token })).status, 401);
});

test('the owner can label past and future visits from a browser, independently of its IP', async () => {
  const { call } = visitFixture();
  const browserId = crypto.randomUUID();
  const other = crypto.randomUUID();
  const sameIP = '192.0.2.14';
  const report = async (token, visitor) => (await call('/api/visits/report?visitor=' + visitor, { token })).json();
  const label = (token, owner) => call('/api/visits/owner-browser', { token, body: { browserId, owner } });
  await call('/api/visits', { body: newVisit(browserId), ip: sameIP });
  await call('/api/visits', { body: newVisit(other), ip: sameIP });
  assert.equal((await label(undefined, true)).status, 401);
  const token = await login(call);
  assert.equal((await label(token, 'true')).status, 400);
  assert.equal((await label(token, true)).status, 200);
  assert.equal((await label(token, true)).status, 200);
  await call('/api/visits', { body: newVisit(browserId, '/zh/'), ip: '2001:db8::8' });
  const all = await report(token, 'all');
  assert.deepEqual(all.visits.map(v => v.owner), [true, false, true]);
  assert.deepEqual((await report(token, 'owner')).visits.map(v => v.ip), ['2001:db8::8', sameIP]);
  assert.deepEqual((await report(token, 'other')).visits.map(v => [v.owner, v.ip]), [[false, sameIP]]);
  assert.equal((await report(token, 'other')).total.views, 3);
  assert.equal((await call('/api/visits/report?visitor=invalid', { token })).status, 400);
  assert.ok(all.visits.every(v => !('browserId' in v) && !('browserHash' in v)));
  assert.equal((await label(token, false)).status, 200);
  assert.deepEqual((await report(token, 'owner')).visits, []);
  assert.equal((await report(token, 'other')).visits.length, 3);
});

test('edge location and monotonic visible time enrich visits without incrementing the counters', async () => {
  const { call, db, kv } = visitFixture();
  const event = newVisit(crypto.randomUUID());
  const cf = { country: 'IS', region: 'Capital Region', city: 'Reykjavík', asn: 56704, asOrganization: 'Farice ehf' };
  const update = (body, visibleMs) => call('/api/visits', { body: { ...body, visibleMs }, contentType: 'text/plain;charset=UTF-8' });
  assert.equal((await update(event, 200)).status, 204);
  assert.deepEqual(await (await call('/api/visits')).json(), { visitors: 0 });
  await call('/api/visits', { body: { ...event, city: 'Forged' }, cf, ip: '2001:db8::42' });
  await call('/api/visits', { body: event, cf: { city: 'Retry' } });
  assert.equal((await update(event, -1)).status, 400);
  assert.equal((await update(event, '1800')).status, 400);
  assert.equal((await update(event, 604800001)).status, 400);
  assert.equal((await update(event, 1800)).status, 204);
  assert.equal((await update(event, 600)).status, 204);
  assert.equal((await update({ ...event, page: '/zh/' }, 10000)).status, 204);
  const token = await login(call);
  const read = async () => (await call('/api/visits/report', { token })).json();
  const report = await read();
  assert.deepEqual(report.total, { visitors: 1, views: 1, enViews: 1, zhViews: 0 });
  assert.equal(kv.size, 1);
  assert.equal(report.visits[0].ip, '2001:db8::42');
  assert.deepEqual(report.visits[0].location, { country: 'IS', region: 'Capital Region', city: 'Reykjavík' });
  assert.equal(report.visits[0].asn, 56704);
  assert.equal(report.visits[0].network, 'Farice ehf');
  assert.equal(report.visits[0].visibleMs, 1800);

  // Existing installations have visit rows created before detail capture was enabled.
  await db.prepare('INSERT INTO homepage_visits (receipt, browser_hash, page, visited_at) VALUES (?, ?, ?, ?)')
    .bind('old-receipt', 'old-browser', '/zh/', Math.floor(Date.now() / 1000)).run();
  const old = (await read()).visits[0];
  assert.equal(old.location, null);
  assert.equal(old.network, null);
  assert.equal(old.visibleMs, null);
});

test('Beijing day boundary, seven-day IP expiry and cleanup preserve lifetime and daily aggregates', async t => {
  const { call, db, kv } = visitFixture();
  const start = Date.parse('2026-12-01T15:59:59Z');
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const token = await login(call);
  const browser = crypto.randomUUID();
  const record = () => call('/api/visits', { body: newVisit(browser), ip: '203.0.113.42' });
  const report = async () => (await call('/api/visits/report', { token })).json();
  await record(); now += 1000; await record();
  assert.equal((await report()).today.views, 1);
  assert.equal((await report()).today.visitors, 1);
  assert.equal((await report()).total.visitors, 1);
  assert.deepEqual([...kv.values()].map(v => v.expiration), [start / 1000 + 604800, now / 1000 + 604800]);
  const d1Rows = await db.prepare('SELECT * FROM homepage_visits').all();
  assert.ok(!JSON.stringify(d1Rows.results).includes('203.0.113.42'));
  now = start + 604800000;
  assert.equal((await report()).visits.length, 1);
  await expireVisits(db);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM homepage_visits').first()).n, 1);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM homepage_visit_details').first()).n, 1);
  now += 1000;
  await expireVisits(db);
  assert.equal((await report()).visits.length, 0);
  await record();
  assert.equal((await report()).total.views, 3);
  assert.equal((await report()).total.visitors, 1);
});

test('owner report uses a stable cursor while new visits arrive', async () => {
  const { call } = visitFixture();
  const token = await login(call);
  const browser = crypto.randomUUID();
  for (let i = 0; i < 43; i++) await call('/api/visits', { body: newVisit(browser), ip: '192.0.2.' + i });
  const first = await (await call('/api/visits/report', { token })).json();
  assert.equal(first.visits.length, 40);
  await call('/api/visits', { body: newVisit(browser) });
  const second = await (await call('/api/visits/report?before=' + first.next, { token })).json();
  assert.deepEqual(second.visits.map(v => v.ip), ['192.0.2.2', '192.0.2.1', '192.0.2.0']);
  assert.equal(second.next, null);
  assert.equal((await call('/api/visits/report?before=bad', { token })).status, 400);
});


test('a KV write interruption preserves counts without reporting an unverified IP', async t => {
  t.mock.method(console, 'warn', () => {});
  const { call } = visitFixture({ put: async () => { throw new Error('KV unavailable'); } });
  const event = newVisit(crypto.randomUUID());
  assert.deepEqual(await (await call('/api/visits', { body: event, ip: '192.0.2.9' })).json(), { visitors: 1 });
  const token = await login(call);
  const report = await (await call('/api/visits/report', { token })).json();
  assert.equal(report.total.views, 1);
  assert.equal(report.visits[0].ip, null);
});

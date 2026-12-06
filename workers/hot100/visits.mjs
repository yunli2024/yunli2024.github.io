const retention = 7 * 86400;
const pageSize = 40;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId = value => typeof value === 'string' && uuid.test(value);
const publicTotal = "SELECT visitors FROM homepage_counts WHERE period = 'all'";
const encoder = new TextEncoder();

async function hash(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function visitorTotal(db) {
  const row = await db.prepare(publicTotal).first();
  return Response.json({ visitors: row?.visitors ?? 0 });
}

export async function setOwnerBrowser(db, account, body) {
  if (!validId(body?.browserId) || typeof body.owner !== 'boolean') {
    return Response.json({ error: 'Invalid browser registration' }, { status: 400 });
  }
  const sql = body.owner
    ? 'INSERT INTO homepage_owner_browsers (account, browser_hash) VALUES (?, ?) ON CONFLICT DO NOTHING'
    : 'DELETE FROM homepage_owner_browsers WHERE account = ? AND browser_hash = ?';
  await db.prepare(sql).bind(account, await hash(body.browserId)).run();
  return Response.json({ owner: body.owner });
}

export async function recordVisit(request, env) {
  if (request.headers.get('Origin') !== new URL(env.SITE_URL).origin) {
    return Response.json({ error: 'Invalid site' }, { status: 403 });
  }
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim();
  if (contentType !== 'application/json' && contentType !== 'text/plain') {
    return Response.json({ error: 'Expected JSON' }, { status: 415 });
  }
  // A single chunk can exceed the expected payload even without Content-Length.
  const reader = request.body?.getReader();
  let size = 0;
  const chunks = [];
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512) {
        await reader.cancel();
        return Response.json({ error: 'Visit too large' }, { status: 413 });
      }
      chunks.push(value);
    }
  }
  let body;
  try { body = JSON.parse(await new Blob(chunks).text()); } catch {}
  if (!body || !['/', '/zh/'].includes(body.page) || !validId(body.browserId) || !validId(body.eventId)) {
    return Response.json({ error: 'Invalid visit' }, { status: 400 });
  }
  const receipt = await hash(body.browserId + '/' + body.eventId);
  const db = env.DB;
  const now = Math.floor(Date.now() / 1000);
  if (body.visibleMs !== undefined) {
    const duration = body.visibleMs;
    if (!Number.isSafeInteger(duration) || duration < 0 || duration > retention * 1000) {
      return Response.json({ error: 'Invalid visible duration' }, { status: 400 });
    }
    // Updates are cumulative. An old message or a retry cannot reduce the recorded time.
    await db.prepare(`INSERT INTO homepage_visit_details (visit_id, visible_ms)
      SELECT id, ? FROM homepage_visits WHERE receipt = ? AND page = ? AND visited_at > ?
      ON CONFLICT (visit_id) DO UPDATE SET visible_ms = excluded.visible_ms
      WHERE visible_ms IS NULL OR visible_ms < excluded.visible_ms`)
      .bind(duration, receipt, body.page, now - retention).run();
    return new Response(null, { status: 204 });
  }
  if (contentType !== 'application/json') return Response.json({ error: 'Expected JSON' }, { status: 415 });
  if (await db.prepare('SELECT 1 FROM homepage_visits WHERE receipt = ?').bind(receipt).first()) return visitorTotal(db);

  const browserHash = await hash(body.browserId);
  const ip = request.headers.get('CF-Connecting-IP');
  const { country, region, city, asn, asOrganization } = request.cf ?? {};
  const countryCode = /^[A-Z]{2}$/.test(country ?? '') && country !== 'XX' ? country : null;
  // Raw IPs stay out of D1 and its historical backups. KV expires each value independently.
  let ipRef = null;
  if (ip) {
    const key = crypto.randomUUID();
    try {
      await env.VISIT_IPS.put(key, ip, { expiration: now + retention });
      ipRef = key;
    } catch {
      // The visitor totals still work if KV is temporarily unavailable or at its write quota.
      console.warn('Homepage visit IP could not be stored.');
    }
  }
  const [insert, , totals] = await db.batch([
    db.prepare('INSERT INTO homepage_visits (receipt, browser_hash, page, visited_at, ip_ref) VALUES (?,?,?,?,?) ON CONFLICT(receipt) DO NOTHING')
      .bind(receipt, browserHash, body.page, now, ipRef),
    db.prepare(`INSERT INTO homepage_visit_details (visit_id, country, region, city, asn, network)
      SELECT id, ?, ?, ?, ?, ? FROM homepage_visits WHERE receipt = ?
      ON CONFLICT (visit_id) DO NOTHING`)
      .bind(countryCode, region ?? null, city ?? null, asn ?? null, asOrganization ?? null, receipt),
    db.prepare(publicTotal)
  ]);
  if (!insert.meta.changes && ipRef) {
    try { await env.VISIT_IPS.delete(ipRef); } catch { /* The orphan still has its original expiry. */ }
  }
  return Response.json({ visitors: totals.results[0].visitors });
}

export async function visitReport(url, env) {
  const cursor = url.searchParams.get('before');
  const before = cursor === null ? Number.MAX_SAFE_INTEGER : Number(cursor);
  if (!Number.isSafeInteger(before) || before < 1) return Response.json({ error: 'Invalid cursor' }, { status: 400 });
  const visitor = url.searchParams.get('visitor') ?? 'all';
  if (!['all', 'owner', 'other'].includes(visitor)) return Response.json({ error: 'Invalid visitor filter' }, { status: 400 });
  const now = Math.floor(Date.now() / 1000);
  const [counts, rows] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM homepage_counts WHERE period IN ('all', date(?, 'unixepoch', '+8 hours'))").bind(now),
    env.DB.prepare(`SELECT v.id, v.visited_at, v.page, v.ip_ref, (o.browser_hash IS NOT NULL) AS is_owner,
      d.country, d.region, d.city, d.asn, d.network, d.visible_ms
      FROM homepage_visits v
      LEFT JOIN homepage_owner_browsers o ON o.account = ? AND o.browser_hash = v.browser_hash
      LEFT JOIN homepage_visit_details d ON d.visit_id = v.id
      WHERE v.id < ? AND v.visited_at > ? AND (? = 'all' OR (o.browser_hash IS NOT NULL) = (? = 'owner'))
      ORDER BY v.id DESC LIMIT ?`)
      .bind(env.OWNER_GITHUB_ID, before, now - retention, visitor, visitor, pageSize + 1)
  ]);
  const records = rows.results.slice(0, pageSize);
  const keys = records.map(row => row.ip_ref).filter(Boolean);
  const ips = keys.length ? await env.VISIT_IPS.get(keys, 'text') : new Map();
  const metrics = row => ({
    visitors: row?.visitors ?? 0, enViews: row?.en_views ?? 0, zhViews: row?.zh_views ?? 0,
    views: (row?.en_views ?? 0) + (row?.zh_views ?? 0)
  });
  return Response.json({
    total: metrics(counts.results.find(row => row.period === 'all')),
    today: metrics(counts.results.find(row => row.period !== 'all')),
    visits: records.map(row => ({
      time: row.visited_at, page: row.page, ip: ips.get(row.ip_ref) ?? null, owner: Boolean(row.is_owner),
      location: row.country || row.region || row.city ? { country: row.country, region: row.region, city: row.city } : null,
      asn: row.asn, network: row.network, visibleMs: row.visible_ms
    })),
    next: rows.results.length > pageSize ? records[records.length - 1].id : null
  });
}

export async function expireVisits(db, now = Math.floor(Date.now() / 1000)) {
  await db.batch([
    db.prepare('DELETE FROM homepage_visits WHERE visited_at <= ?').bind(now - retention),
    db.prepare("DELETE FROM homepage_seen WHERE period <> 'all' AND period < date(?, 'unixepoch', '+8 hours')").bind(now - retention)
  ]);
}

const retention = 7 * 86400;
const pageSize = 40;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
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

export async function recordVisit(request, env) {
  if (request.headers.get('Origin') !== new URL(env.SITE_URL).origin) {
    return Response.json({ error: 'Invalid site' }, { status: 403 });
  }
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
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
  if (!body || !['/', '/zh/'].includes(body.page) ||
      typeof body.browserId !== 'string' || !uuid.test(body.browserId) ||
      typeof body.eventId !== 'string' || !uuid.test(body.eventId)) {
    return Response.json({ error: 'Invalid visit' }, { status: 400 });
  }
  const [browserHash, receipt] = await Promise.all([hash(body.browserId), hash(body.browserId + '/' + body.eventId)]);
  const db = env.DB;
  if (await db.prepare('SELECT 1 FROM homepage_visits WHERE receipt = ?').bind(receipt).first()) return visitorTotal(db);

  const now = Math.floor(Date.now() / 1000);
  const ip = request.headers.get('CF-Connecting-IP');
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
  const [insert, totals] = await db.batch([
    db.prepare('INSERT INTO homepage_visits (receipt, browser_hash, page, visited_at, ip_ref) VALUES (?,?,?,?,?) ON CONFLICT(receipt) DO NOTHING')
      .bind(receipt, browserHash, body.page, now, ipRef),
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
  const now = Math.floor(Date.now() / 1000);
  const [counts, rows] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM homepage_counts WHERE period IN ('all', date(?, 'unixepoch', '+8 hours'))").bind(now),
    env.DB.prepare('SELECT id, visited_at, page, ip_ref FROM homepage_visits WHERE id < ? AND visited_at > ? ORDER BY id DESC LIMIT ?')
      .bind(before, now - retention, pageSize + 1)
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
    visits: records.map(row => ({ time: row.visited_at, page: row.page, ip: ips.get(row.ip_ref) ?? null })),
    next: rows.results.length > pageSize ? records[records.length - 1].id : null
  });
}

export async function expireVisits(db, now = Math.floor(Date.now() / 1000)) {
  await db.batch([
    db.prepare('DELETE FROM homepage_visits WHERE visited_at <= ?').bind(now - retention),
    db.prepare("DELETE FROM homepage_seen WHERE period <> 'all' AND period < date(?, 'unixepoch', '+8 hours')").bind(now - retention)
  ]);
}

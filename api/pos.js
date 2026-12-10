import { sb, json, readBody, keyOk, clip } from './_lib.js';

// posborgo (máy chủ) gọi vào đây: lấy đơn web chưa check, đánh dấu đã check.
export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  if (!keyOk(req.headers['x-qt-key'])) return json(res, 401, { error: 'key' });
  try {
    if (req.method === 'GET') {
      const since = new Date(Date.now() - 24 * 3600e3).toISOString();
      const rows = await sb('orders?select=id,ts,customer,phone,address,total,items,text&ack_at=is.null&ts=gte.' + encodeURIComponent(since) + '&order=ts.asc&limit=50');
      return json(res, 200, { rows });
    }
    if (req.method === 'POST' && q.get('a') === 'ack') {
      const b = await readBody(req);
      const id = Number(b.id);
      if (!Number.isInteger(id)) return json(res, 400, { error: 'id' });
      await sb('orders?id=eq.' + id + '&ack_at=is.null', {
        method: 'PATCH', prefer: 'return=minimal',
        body: { ack_at: new Date().toISOString(), ack_by: clip(b.by, 120) || 'POS' },
      });
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { error: 'bad request' });
  } catch (e) {
    console.error(e);
    return json(res, 500, { error: String(e.message || e).slice(0, 300) });
  }
}

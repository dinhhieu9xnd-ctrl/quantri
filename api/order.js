import { sb, json, readBody, keyOk, clip, blockedSet } from './_lib.js';

// Máy chủ web Borgo gọi vào đây trước khi gửi Telegram: lưu đơn + kiểm tra IP có bị chặn không.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  const b = await readBody(req);
  if (!keyOk(b.key)) return json(res, 401, { error: 'key' });

  const ip = clip(b.ip, 64) || null;
  if (ip && (await blockedSet()).has(ip)) return json(res, 200, { ok: true, blocked: true });

  const total = Number(b.total);
  try {
    await Promise.all([
      sb('orders', {
        method: 'POST', prefer: 'return=minimal',
        body: {
          site: 'borgo', customer: clip(b.name, 120), phone: clip(b.phone, 40), address: clip(b.address, 300),
          total: Number.isFinite(total) ? total : null, items: Number.isFinite(Number(b.items)) ? Number(b.items) : null,
          text: clip(b.text, 4000), ip,
        },
      }),
      sb('events', { method: 'POST', prefer: 'return=minimal', body: { site: 'borgo', type: 'order_submit', path: '/', ip } }),
    ]);
  } catch (e) {
    console.error(e.message);
    return json(res, 200, { ok: false, blocked: false });
  }
  return json(res, 200, { ok: true, blocked: false });
}

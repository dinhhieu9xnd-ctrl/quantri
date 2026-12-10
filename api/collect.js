import { SITES, sb, cors, json, readBody, clientIp, geo, device, visitorHash, classify, clip, todayIn, blockedSet } from './_lib.js';

const ACTIONS = new Set(['booking_open', 'booking_submit', 'order_submit', 'call_click', 'map_click', 'chat_click']);

// Web gửi về mỗi lượt xem trang, mỗi 30 giây khi còn mở (để biết ai đang online), và các thao tác.
export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end() }
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });

  const b = await readBody(req);
  const site = String(b.s || '');
  const S = SITES[site];
  if (!S) return json(res, 400, { error: 'site' });
  const type = String(b.t || 'pageview');
  const ua = String(req.headers['user-agent'] || '');
  const dev = device(ua);
  const ip = clientIp(req);
  const blocked = (await blockedSet()).has(ip);
  if (dev === 'bot') return json(res, 200, { b: blocked ? 1 : 0 });

  const { country, city } = geo(req);
  const pid = clip(b.id, 40);
  const path = clip(b.p || '/', 200);
  const tasks = [];

  if (type === 'pageview' || type === 'ping') {
    const cls = classify(b.r || '', b.u || '', S.hosts);
    if (pid) {
      const row = { id: pid, site, last_seen: new Date().toISOString(), path, country, device: dev };
      if (type === 'pageview') row.source = cls.source;
      tasks.push(sb('presence', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates,return=minimal' }));
    }
    if (type === 'pageview') {
      tasks.push(sb('events', {
        method: 'POST', prefer: 'return=minimal',
        body: {
          site, type, path, ref_host: cls.ref_host, source: cls.source, campaign: clip(cls.campaign, 100),
          device: dev, country, city, ip, vh: visitorHash(site, ip, ua, todayIn(S.tz)),
        },
      }));
    }
  } else if (ACTIONS.has(type)) {
    let meta = null;
    if (b.m && typeof b.m === 'object') {
      meta = {};
      for (const [k, v] of Object.entries(b.m).slice(0, 10)) {
        if (['string', 'number', 'boolean'].includes(typeof v)) meta[clip(k, 30)] = typeof v === 'string' ? clip(v, 120) : v;
      }
    }
    tasks.push(sb('events', {
      method: 'POST', prefer: 'return=minimal',
      body: { site, type, path, device: dev, country, city, ip, vh: visitorHash(site, ip, ua, todayIn(S.tz)), meta },
    }));
  } else {
    return json(res, 400, { error: 'type' });
  }

  try { await Promise.all(tasks) } catch (e) { console.error(e.message) }
  return json(res, 200, { b: blocked ? 1 : 0 });
}

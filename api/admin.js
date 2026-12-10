import { SITES, SHEETS, sb, rpc, json, readBody, isAuthed, clip, resetBlockCache } from './_lib.js';

/* Nửa đêm (giờ địa phương tz) của ngày dateStr, đổi ra thời điểm UTC */
function tzOffsetMin(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return (asUtc - date.getTime()) / 60e3;
}
export function zonedMidnight(dateStr, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  const off = tzOffsetMin(guess, tz);
  const t = new Date(guess.getTime() - off * 60e3);
  const off2 = tzOffsetMin(t, tz); // giờ mùa hè/đông
  return new Date(guess.getTime() - off2 * 60e3);
}
const localDate = (date, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) };

export function rangeOf(range, site, now = new Date()) {
  const tz = site && SITES[site] ? SITES[site].tz : 'Europe/Budapest';
  const today = localDate(now, tz);
  const days = { today: 1, yesterday: 1, '7d': 7, '30d': 30, '90d': 90, '12m': 365 }[range] || 7;
  const endDay = range === 'yesterday' ? today : addDays(today, 1);
  const startDay = addDays(endDay, -days);
  const from = zonedMidnight(startDay, tz), to = range === 'yesterday' ? zonedMidnight(endDay, tz) : now;
  const len = (range === 'yesterday' ? to - from : zonedMidnight(endDay, tz) - from);
  return { from, to, prevFrom: new Date(from - len), prevTo: new Date(to - len), tz, days };
}

/* Đọc đặt bàn từ Google Sheets qua Apps Script, nhớ tạm 60 giây */
const bookCache = new Map();
export async function fetchBookings(site, fromStr, toStr) {
  const k = site + fromStr + toStr;
  const c = bookCache.get(k);
  if (c && Date.now() - c.at < 60e3) return c.data;
  const url = SHEETS[site] + '?key=' + encodeURIComponent(process.env.QUANTRI_KEY || '') + '&from=' + fromStr + '&to=' + toStr;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { redirect: 'follow', signal: ctl.signal });
    const txt = await r.text();
    let d;
    try { d = JSON.parse(txt) } catch {
      throw new Error('Apps Script của ' + (site === 'gao' ? 'Gạo' : 'Mây') + ' chưa có file QuanTri hoặc chưa triển khai "Phiên bản mới"');
    }
    if (!d.ok) throw new Error(d.error || 'Apps Script lỗi');
    const data = { ok: true, rows: d.rows.map((x) => ({ ...x, site })) };
    bookCache.set(k, { at: Date.now(), data });
    return data;
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'Google Sheets phản hồi chậm' : String(e.message || e), rows: [] };
  } finally { clearTimeout(tm) }
}

async function online() {
  const since = new Date(Date.now() - 90e3).toISOString();
  return sb('presence?select=site,path,source,country,device,last_seen&last_seen=gte.' + encodeURIComponent(since) + '&order=last_seen.desc&limit=200');
}

export default async function handler(req, res) {
  if (!isAuthed(req)) return json(res, 401, { error: 'login' });
  const q = new URL(req.url, 'http://x').searchParams;
  const a = q.get('a');
  const site = SITES[q.get('site')] ? q.get('site') : null;
  try {
    if (a === 'stats' || a === 'overview') {
      const r = rangeOf(q.get('range'), site);
      const [cur, prev, on] = await Promise.all([
        rpc('qt_stats', { p_site: site, p_from: r.from.toISOString(), p_to: r.to.toISOString() }),
        rpc('qt_stats', { p_site: site, p_from: r.prevFrom.toISOString(), p_to: r.prevTo.toISOString() }),
        online(),
      ]);
      const out = { range: { from: r.from, to: r.to, tz: r.tz }, stats: cur, prev: { views: prev.views, visitors: prev.visitors }, online: on.filter((x) => !site || x.site === site) };
      if (a === 'overview') {
        const today = localDate(new Date(), 'Europe/Budapest');
        const wantBook = !site || site === 'gao' || site === 'may';
        const [g, m, ord] = await Promise.all([
          wantBook && (!site || site === 'gao') ? fetchBookings('gao', today, addDays(today, 1)) : null,
          wantBook && (!site || site === 'may') ? fetchBookings('may', today, addDays(today, 1)) : null,
          !site || site === 'borgo'
            ? sb('orders?select=total&ts=gte.' + encodeURIComponent(r.from.toISOString()) + '&ts=lt.' + encodeURIComponent(r.to.toISOString())) : [],
        ]);
        const rows = [...(g?.rows || []), ...(m?.rows || [])].sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time));
        out.bookings = { rows, errors: [g, m].filter((x) => x && !x.ok).map((x) => x.error) };
        out.orders = { count: ord.length, total: ord.reduce((s, x) => s + (Number(x.total) || 0), 0) };
      }
      return json(res, 200, out);
    }
    if (a === 'online') return json(res, 200, { online: await online() });
    if (a === 'bookings') {
      const today = localDate(new Date(), 'Europe/Budapest');
      const from = /^\d{4}-\d\d-\d\d$/.test(q.get('from') || '') ? q.get('from') : addDays(today, -7);
      const to = /^\d{4}-\d\d-\d\d$/.test(q.get('to') || '') ? q.get('to') : addDays(today, 30);
      const sites = site ? [site] : ['gao', 'may'];
      const rs = await Promise.all(sites.filter((s) => SHEETS[s]).map((s) => fetchBookings(s, from, to)));
      const rows = rs.flatMap((x) => x.rows).sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time));
      return json(res, 200, { from, to, rows, errors: rs.filter((x) => !x.ok).map((x) => x.error) });
    }
    if (a === 'orders') {
      const r = rangeOf(q.get('range') || '30d', 'borgo');
      const rows = await sb('orders?select=id,ts,customer,phone,address,total,items,text,ip,ack_at,ack_by&ts=gte.' + encodeURIComponent(r.from.toISOString()) + '&order=ts.desc&limit=300');
      return json(res, 200, { rows });
    }
    if (a === 'blocks') return json(res, 200, { rows: await sb('blocked_ips?select=ip,note,created_at&order=created_at.desc') });
    if (a === 'suspicious') {
      const days = Math.min(90, Math.max(1, Number(q.get('days')) || 7));
      return json(res, 200, { rows: await rpc('qt_suspicious', { p_from: new Date(Date.now() - days * 864e5).toISOString() }) });
    }
    if ((a === 'block' || a === 'unblock') && req.method === 'POST') {
      const b = await readBody(req);
      const ip = String(b.ip || '').trim();
      if (!/^[0-9a-fA-F:.]{3,64}$/.test(ip)) return json(res, 400, { error: 'IP không hợp lệ' });
      if (a === 'block') await sb('blocked_ips', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { ip, note: clip(b.note, 200) } });
      else await sb('blocked_ips?ip=eq.' + encodeURIComponent(ip), { method: 'DELETE', prefer: 'return=minimal' });
      resetBlockCache();
      return json(res, 200, { ok: true });
    }
    return json(res, 400, { error: 'action' });
  } catch (e) {
    console.error(e);
    return json(res, 500, { error: String(e.message || e).slice(0, 300) });
  }
}

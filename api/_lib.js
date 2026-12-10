import crypto from 'node:crypto';

export const SITES = {
  gao: { name: 'Gạo', tz: 'Europe/Budapest', hosts: ['gaobudapest.com'] },
  may: { name: 'Mây', tz: 'Europe/Budapest', hosts: ['maybudapest.com'] },
  borgo: { name: 'Borgo', tz: 'Asia/Ho_Chi_Minh', hosts: ['borgotea.vn'] },
};

// Bảng đặt bàn (Google Apps Script của từng quán)
export const SHEETS = {
  gao: 'https://script.google.com/macros/s/AKfycbx3G1OafnxustiICBKEKAgOVbdZXK-ZGdzSgTITRnS5Am8ZdnfDM17u65dV0TuWP5O73Q/exec',
  may: 'https://script.google.com/macros/s/AKfycbxsO0FCPeQuNavylu3TAaNC0Z3XGr9k16r9t34fBrwj2YjcuqQPBasO-mKU6zQPIYhT7A/exec',
};

const env = (k) => process.env[k] || '';

/* ---------- Supabase (REST) ---------- */
export async function sb(path, { method = 'GET', body, prefer } = {}) {
  const url = env('SUPABASE_URL').replace(/\/$/, '') + '/rest/v1/' + path;
  const key = env('SUPABASE_SERVICE_KEY');
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  // Khóa kiểu cũ (service_role, dạng JWT) cần thêm Authorization; khóa mới sb_secret_ chỉ gửi ở apikey
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text();
  if (!r.ok) throw new Error('Supabase ' + r.status + ': ' + txt.slice(0, 300));
  return txt ? JSON.parse(txt) : null;
}
export const rpc = (fn, args) => sb('rpc/' + fn, { method: 'POST', body: args });

/* ---------- Khóa dùng chung với Apps Script và web Borgo ---------- */
export function keyOk(k) {
  const want = env('QUANTRI_KEY');
  if (!want || !k) return false;
  const a = Buffer.from(String(k)), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- Đăng nhập trang quản trị ---------- */
const sign = (v) => crypto.createHmac('sha256', env('APP_SECRET')).update(v).digest('base64url');
export function makeSession() {
  const exp = String(Date.now() + 30 * 864e5);
  return exp + '.' + sign(exp);
}
export function isAuthed(req) {
  const m = /(?:^|;\s*)qt=([^;]+)/.exec(req.headers.cookie || '');
  if (!m || !env('APP_SECRET')) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
export function passwordOk(p) {
  const want = env('ADMIN_PASSWORD');
  if (!want || typeof p !== 'string') return false;
  const a = crypto.createHash('sha256').update(p).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- Thông tin khách ---------- */
export function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || String(req.headers['x-real-ip'] || '') || req.socket?.remoteAddress || '';
}
export function geo(req) {
  const dec = (v) => { try { return v ? decodeURIComponent(String(v)) : null } catch { return String(v) } };
  return { country: dec(req.headers['x-vercel-ip-country']), city: dec(req.headers['x-vercel-ip-city']) };
}
export function device(ua = '') {
  ua = String(ua);
  if (/bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse/i.test(ua)) return 'bot';
  if (/ipad|tablet/i.test(ua)) return 'Máy tính bảng';
  if (/mobi|iphone|android/i.test(ua)) return 'Điện thoại';
  return 'Máy tính';
}
export function visitorHash(site, ip, ua, date) {
  const salt = crypto.createHash('sha256').update(env('APP_SECRET') + '|' + date).digest('hex');
  return crypto.createHash('sha256').update(salt + '|' + site + '|' + ip + '|' + ua).digest('base64url').slice(0, 16);
}

/* Phân loại nguồn khách từ link giới thiệu + tham số quảng cáo */
export function classify(refUrl, pageUrl, siteHosts = []) {
  let q = new URLSearchParams();
  try { q = new URL(pageUrl).searchParams } catch {}
  const us = (q.get('utm_source') || '').toLowerCase();
  const um = (q.get('utm_medium') || '').toLowerCase();
  const campaign = q.get('utm_campaign') || null;
  let host = '';
  try { host = new URL(refUrl).hostname.replace(/^www\./, '').toLowerCase() } catch {}
  if (host && siteHosts.some((h) => host === h || host.endsWith('.' + h))) host = '';

  const paid = q.has('gclid') || q.has('gbraid') || q.has('wbraid') || /cpc|ppc|paid|ads?$/.test(um);
  let source;
  if (q.has('gclid') || q.has('gbraid') || q.has('wbraid') || (paid && /google/.test(us))) source = 'Quảng cáo Google';
  else if (paid && /facebook|fb|instagram|ig|meta/.test(us)) source = 'Quảng cáo Facebook';
  else if (paid && /tiktok/.test(us)) source = 'Quảng cáo TikTok';
  else if (paid) source = 'Quảng cáo khác';
  else if (/maps|gmb|gbp|business/.test(um) || /maps|gmb|gbp/.test(us) || /^maps\.google\./.test(host) || /google\.[a-z.]+$/.test(host) && /\/maps/.test(refUrl)) source = 'Google Maps';
  else if (us === 'google' || /(^|\.)google\.[a-z.]+$/.test(host)) source = 'Google';
  else if (/facebook|fb/.test(us) || /(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/.test(host) || q.has('fbclid') && !/instagram/.test(host)) source = 'Facebook';
  else if (/instagram|ig/.test(us) || /instagram\.com$/.test(host)) source = 'Instagram';
  else if (/tiktok/.test(us) || /tiktok\.com$/.test(host)) source = 'TikTok';
  else if (/tripadvisor/.test(us + host)) source = 'Tripadvisor';
  else if (/zalo/.test(us + host)) source = 'Zalo';
  else if (/bing|duckduckgo|yahoo|yandex|ecosia|coccoc/.test(us + host)) source = 'Công cụ tìm kiếm khác';
  else if (us) source = 'Khác: ' + us.slice(0, 40);
  else if (host) source = 'Web khác: ' + host.slice(0, 60);
  else source = 'Gõ thẳng / không rõ';
  return { source, campaign, ref_host: host || null };
}

/* ---------- HTTP ---------- */
export function cors(req, res) {
  const origin = String(req.headers.origin || '');
  let ok = false;
  try {
    const h = new URL(origin).hostname.replace(/^www\./, '');
    ok = Object.values(SITES).some((s) => s.hosts.includes(h)) || h.endsWith('.vercel.app') || h === 'localhost';
  } catch {}
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  return ok;
}
export function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
export async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body) } catch { return {} } }
    if (Buffer.isBuffer(req.body)) { try { return JSON.parse(req.body.toString('utf8')) } catch { return {} } }
    return req.body;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { return {} }
}
export const clip = (v, n = 300) => (v == null ? null : String(v).slice(0, n));
export function todayIn(tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/* Danh sách IP bị chặn, nhớ tạm 60 giây để không hỏi kho dữ liệu mỗi lượt */
let blockCache = { at: 0, set: new Set() };
export async function blockedSet() {
  if (Date.now() - blockCache.at < 60e3) return blockCache.set;
  try {
    const rows = await sb('blocked_ips?select=ip');
    blockCache = { at: Date.now(), set: new Set(rows.map((r) => r.ip)) };
  } catch { blockCache.at = Date.now() }
  return blockCache.set;
}
export function resetBlockCache() { blockCache = { at: 0, set: new Set() } }

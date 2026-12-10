import { json, readBody, passwordOk, makeSession, isAuthed } from './_lib.js';

const tries = new Map(); // chống dò mật khẩu: tối đa 10 lần sai / 15 phút / IP

export default async function handler(req, res) {
  const a = new URL(req.url, 'http://x').searchParams.get('a');
  if (a === 'me') return json(res, 200, { ok: isAuthed(req) });
  if (a === 'logout') {
    res.setHeader('Set-Cookie', 'qt=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  if (a !== 'login' || req.method !== 'POST') return json(res, 400, { error: 'bad request' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const t = tries.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now() }
  if (t.n >= 10) return json(res, 429, { error: 'Sai quá nhiều lần, thử lại sau 15 phút.' });

  const b = await readBody(req);
  if (!passwordOk(b.password)) {
    t.n++; tries.set(ip, t);
    return json(res, 401, { error: 'Sai mật khẩu.' });
  }
  tries.delete(ip);
  res.setHeader('Set-Cookie', `qt=${encodeURIComponent(makeSession())}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`);
  return json(res, 200, { ok: true });
}

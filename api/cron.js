import { rpc, json } from './_lib.js';

// Vercel tự gọi mỗi ngày 1 lần (xem vercel.json): xóa dữ liệu quá 12 tháng, xóa IP quá 30 ngày.
export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== 'Bearer ' + secret) return json(res, 401, { error: 'cron' });
  try { return json(res, 200, await rpc('qt_cleanup', {})) }
  catch (e) { return json(res, 500, { error: String(e.message) }) }
}

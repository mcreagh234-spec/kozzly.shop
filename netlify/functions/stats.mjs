// Private numbers for analytics.html. Visits come from track.mjs; orders come live from Whop.
// Netlify environment variables:  ADMIN_PASSWORD (10+ characters, you choose it)  and  WHOP_API_KEY (already used by checkout).
import { getStore } from '@netlify/blobs';
import { WhopClient } from '@whop/sdk';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const STORE = 'kozzly', COOKIE = 'kz_admin', DAYS30 = 30 * 86400;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const sign = (exp, pw) => createHmac('sha256', pw).update(`${STORE}:${exp}`).digest('base64url');
const cents = (m) => Math.round(Number(m?.amount ?? 0) * 100) || 0;
const cookie = (v, age) => ({ 'Set-Cookie': `${COOKIE}=${v}; Path=/api/stats; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict` });
const RANK = { visit: 0, cart: 1, checkout: 2, order: 3 };

async function visits(from, to) {
  const store = getStore('analytics'), days = [];
  for (let t = Math.floor(from / 86400) * 86400; t < to; t += 86400) days.push(new Date(t * 1000).toISOString().slice(0, 10));
  const map = new Map();
  for (let i = 0; i < days.length; i += 20) {
    const lists = await Promise.all(days.slice(i, i + 20).map((d) => store.list({ prefix: `v1/${d}/` })));
    for (const { blobs } of lists) for (const { key } of blobs) {
      const [, , id, step, at, packed] = key.split('/');
      if (!(step in RANK)) continue;
      let d = {}; try { d = JSON.parse(Buffer.from(packed, 'base64url')); } catch {}
      const s = map.get(id) || { start: +at, last: 0, rank: 0 };
      s.start = Math.min(s.start, +at); s.rank = Math.max(s.rank, RANK[step]);
      if (step === 'visit') s.v = d;
      if (d.o) s.order = d.o;
      if (d.i && +at >= s.last) s.items = d.i;
      s.last = Math.max(s.last, +at);
      map.set(id, s);
    }
  }
  return [...map.values()].filter((s) => s.start >= from && s.start < to);
}

async function orders(from, to) {
  const key = (process.env.WHOP_API_KEY || '').replace(/["'\s]/g, '').replace(/^Bearer/i, '');
  if (!key) throw new Error('WHOP_API_KEY is missing');
  const page = await new WhopClient({ token: key }).payments.list({ created_after: new Date(from * 1000).toISOString(), created_before: new Date(to * 1000).toISOString(), first: 50 });
  const out = []; let seen = 0;
  for await (const p of page) {
    if (++seen > 2000) break;
    if (p.metadata?.store !== STORE) continue; // the Whop account may serve several stores
    const a = p.shipping_address || {};
    out.push({
      id: p.id, at: Math.floor(Date.parse(p.created_at) / 1000), paid: p.status === 'paid', status: p.status, sub: p.substatus,
      total: cents(p.usd_total || p.total), refunded: Math.min(cents(p.refunded_amount), cents(p.usd_total || p.total)), name: a.name || '', place: [a.city, a.state, a.country].filter(Boolean).join(', '),
      cart: String(p.metadata?.cart || ''), why: p.failure_message || '',
    });
  }
  return { list: out, capped: seen > 2000 };
}

const summary = (vs, os) => {
  const paid = os.filter((o) => o.paid), sales = paid.reduce((n, o) => n + o.total - o.refunded, 0), gross = paid.reduce((n, o) => n + o.total, 0);
  return { sessions: vs.length, carts: vs.filter((s) => s.rank >= 1).length, checkouts: vs.filter((s) => s.rank >= 2).length, orders: paid.length, sales, aov: paid.length ? Math.round(gross / paid.length) : 0 };
};
const top = (vs, f) => {
  const m = new Map();
  for (const s of vs) { const k = f(s); const r = m.get(k) || { name: k, n: 0, carts: 0 }; r.n++; if (s.rank >= 1) r.carts++; m.set(k, r); }
  return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 8);
};
const NAMES = [[/tiktok/, 'TikTok'], [/instagram/, 'Instagram'], [/facebook|^fb/, 'Facebook'], [/youtu/, 'YouTube'], [/google/, 'Google'], [/bing/, 'Bing'], [/pinterest/, 'Pinterest'], [/snapchat/, 'Snapchat'], [/^t\.co$|twitter|^x\.com/, 'X']];
const source = (s) => { const r = s.v?.s || s.v?.r || ''; return r ? NAMES.find(([re]) => re.test(r))?.[1] || r.replace(/^www\./, '') : 'Direct / unknown'; };

export default async (req) => {
  const pw = process.env.ADMIN_PASSWORD || '';
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  if (pw.length < 10) return json(503, { setup: true, error: 'Add ADMIN_PASSWORD (10 or more characters) in Netlify → Environment variables, then redeploy.' });
  let b; try { b = await req.json(); } catch { return json(400, { error: 'Bad request' }); }
  const now = Math.floor(Date.now() / 1000);

  if (b.logout) return json(200, { ok: true }, cookie('', 0));
  if (typeof b.password === 'string') {
    if (!same(b.password, pw)) return json(401, { error: 'Wrong password.' });
    const exp = now + DAYS30;
    return json(200, { ok: true }, cookie(`${exp}.${sign(exp, pw)}`, DAYS30));
  }
  const [exp, sig] = ((req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1] || '').split('.');
  if (!(Number(exp) > now) || !same(sig, sign(exp, pw))) return json(401, { login: true, error: 'Please log in.' });

  // bounds: start of each chart bar, plus the end. prev: the matching earlier period.
  const { bounds, prev } = b, nums = [...(Array.isArray(bounds) ? bounds : []), ...(Array.isArray(prev) ? prev : [])];
  if (!nums.every(Number.isInteger) || !(bounds?.length >= 2 && bounds.length <= 100) || prev?.length !== 2) return json(400, { error: 'Bad range' });
  const from = bounds[0], to = bounds.at(-1), start = Math.min(prev[0], from);
  if (to <= from || to - start > 200 * 86400 || bounds.some((x, i) => i && x <= bounds[i - 1])) return json(400, { error: 'Bad range' });

  const [v, o] = await Promise.allSettled([visits(start, to), orders(start, to)]);
  if (v.status === 'rejected') console.error('visits failed', v.reason);
  if (o.status === 'rejected') console.error('orders failed', o.reason?.statusCode, o.reason?.message);
  const allV = v.value || [], allO = o.value?.list || [];
  const inR = (t, a, z) => t >= a && t < z;
  const vs = allV.filter((s) => inR(s.start, from, to)), os = allO.filter((x) => inR(x.at, from, to));
  const paidIds = new Set(allO.filter((x) => x.paid).map((x) => x.id));

  return json(200, {
    visitsError: v.status === 'rejected' ? 'Visit data could not be loaded.' : null,
    ordersError: o.status === 'rejected' ? `Whop orders could not be loaded${o.reason?.statusCode ? ` (Whop ${o.reason.statusCode})` : ''}.` : null,
    capped: !!o.value?.capped,
    now: summary(vs, os),
    prev: summary(allV.filter((s) => inR(s.start, ...prev)), allO.filter((x) => inR(x.at, ...prev))),
    series: bounds.slice(0, -1).map((a, i) => { const z = bounds[i + 1], s = summary(vs.filter((x) => inR(x.start, a, z)), os.filter((x) => inR(x.at, a, z))); return { t: a, ...s }; }),
    sources: top(vs, source), countries: top(vs, (s) => s.v?.c || 'Unknown'), devices: top(vs, (s) => s.v?.d || 'Unknown'),
    visitors: vs.sort((a, z) => z.last - a.last).slice(0, 100).map((s) => ({ at: s.last, step: s.rank === 3 && !paidIds.has(s.order) ? 2 : s.rank, source: source(s), camp: s.v?.k || '', device: s.v?.d || '', place: [s.v?.y, s.v?.g, s.v?.c].filter(Boolean).join(', '), items: s.items || '' })),
    orders: os.sort((a, z) => z.at - a.at).slice(0, 100),
  });
};

export const config = { path: '/api/stats', rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

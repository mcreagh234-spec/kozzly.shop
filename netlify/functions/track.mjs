// Records one step of a visit. Everything is packed into the storage key, so the dashboard can read thousands of visits
// with a few "list" calls:  v1/<UTC day>/<visit id>/<step>/<unix seconds>/<base64url details>
import { getStore } from '@netlify/blobs';

const STEPS = ['visit', 'cart', 'checkout', 'order'];
const txt = (v, n) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} .,:_()&'+/-]/gu, '').trim().slice(0, n) : '');
const BOTS = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|curl|wget|python|axios|node-fetch/i;

export default async (req, context) => {
  const done = (why) => new Response(null, { status: 204, headers: why ? { 'X-Not-Counted': why } : {} });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const ua = req.headers.get('user-agent') || '';
  if (!ua || BOTS.test(ua)) return done('bot');
  // Only our own pages may report. The host can arrive under different names behind Netlify, so accept any that match.
  const hosts = [req.url, context?.site?.url, process.env.URL, process.env.DEPLOY_PRIME_URL, `https://${req.headers.get('host')}`, `https://${req.headers.get('x-forwarded-host')}`].map((u) => { try { return new URL(u).host; } catch { return ''; } });
  let from = ''; try { from = new URL(req.headers.get('origin') || req.headers.get('referer')).host; } catch {}
  if (req.headers.get('sec-fetch-site') !== 'same-origin' && !(from && hosts.includes(from))) return done('origin');

  let b;
  try { const raw = await req.text(); if (raw.length > 1000) return done('size'); b = JSON.parse(raw); } catch { return done('format'); }
  // Self-check from analytics.html: can we save and find a record? Adds nothing to the numbers.
  if (b?.step === 'ping') {
    try { const s = getStore('analytics'); await s.set('check/ping', '1'); return Response.json({ ok: (await s.list({ prefix: 'check/' })).blobs.length > 0 }); }
    catch (e) { console.error('ping failed', e); return Response.json({ ok: false, error: String(e?.message).slice(0, 200) }, { status: 500 }); }
  }
  if (!/^[0-9a-f]{18}$/.test(b?.id || '') || !STEPS.includes(b.step)) return done('format');

  const d = {};
  if (b.step === 'visit') {
    const g = context?.geo || {};
    // In-app browsers often hide the referrer, but name themselves in the user agent.
    const app = /musical_ly|tiktok|bytedance/i.test(ua) ? 'tiktok' : /instagram/i.test(ua) ? 'instagram' : /FBAN|FBAV/.test(ua) ? 'facebook' : '';
    d.s = txt(b.src, 40).toLowerCase() || app; d.r = txt(b.ref, 60).toLowerCase(); d.k = txt(b.camp, 40);
    d.c = txt(g.country?.name, 40); d.g = txt(g.subdivision?.code, 6); d.y = txt(g.city, 40);
    d.d = /ipad|tablet/i.test(ua) ? 'Tablet' : /mobi|iphone|android/i.test(ua) ? 'Phone' : 'Computer';
  } else if (b.step === 'order') d.o = /^pay_\w{1,56}$/.test(b.order || '') ? b.order : '';
  else d.i = txt(b.items, 80);
  for (const k in d) if (!d[k]) delete d[k];

  const now = new Date();
  let packed = Buffer.from(JSON.stringify(d)).toString('base64url');
  if (packed.length > 480) packed = Buffer.from(JSON.stringify({ s: d.s, d: d.d })).toString('base64url'); // storage keys max out at 600 bytes
  try { await getStore('analytics').set(`v1/${now.toISOString().slice(0, 10)}/${b.id}/${b.step}/${Math.floor(now / 1000)}/${packed}`, '1'); }
  catch (e) { console.error('track failed', e?.message); return new Response(null, { status: 500 }); }
  return done();
};

export const config = { path: '/api/track', rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

// Whop on-site checkout backend.
//   GET  → { ok, accountId, plans: { single, duo, trio, board } }  (plan per bundle/add-on, matched by real Whop price)
//   POST { items:[{tier,qty}], confirmationToken, ... } → charges the whole cart as Whop line items; returns { ok, id, status, clientSecret }
// Netlify environment variable (Site configuration → Environment variables):
//   WHOP_API_KEY   your Whop API key (secret — never put it in the site's code)
import { WhopClient } from '@whop/sdk';

// Plan IDs live in data/catalog.json: bundles.tiers[].whop_plan (one Whop "once" price per bundle).

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const clean = (v, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '') || undefined;
const errMsg = (e) => {
  const b = e?.body; const m = (b && (b.error?.message || b.message)) || e?.message || 'Payment failed.';
  return String(m).slice(0, 300);
};

let cache = null; // { at, accountId, plans, tax }
async function config(client, origin) {
  if (cache && Date.now() - cache.at < 5 * 60 * 1000) return cache;
  const cat = await (await fetch(`${origin}/data/catalog.json`)).json();
  const tiers = cat.products.flatMap((p) => p.bundles?.tiers || []);
  const PLAN_IDS = [...new Set(tiers.map((t) => t.whop_plan).filter((x) => /^plan_/.test(x || '')))];
  if (!PLAN_IDS.length) throw new Error('No whop_plan set on any bundle in catalog.json');
  const plans = {}, taxTypes = []; let accountId = null;
  for (const id of PLAN_IDS) {
    const p = await client.plans.retrieve({ id });
    accountId = accountId || p.account?.id;
    taxTypes.push(p.collect_tax === false ? 'none' : p.tax_type);
    const cents = Math.round(Number(p.initial_price) * 100);
    const t = tiers.find((x) => x.price_cents === cents);
    if (t) plans[t.id] = id;
    else console.warn(`Whop plan ${id} costs ${p.initial_price}, which matches no bundle price in catalog.json`);
  }
  // 'added' = Whop charges tax on top of our price; 'included' = the price shown is the full charge.
  const tax = taxTypes.includes('exclusive') ? 'added' : taxTypes.every((t) => t === 'inclusive') ? 'included' : 'none';
  cache = { at: Date.now(), accountId, plans, tax };
  return cache;
}

export default async (req) => {
  // Forgive common paste mistakes: quotes, spaces/line breaks, or a leading "Bearer ".
  const key = (process.env.WHOP_API_KEY || '').replace(/["'\s]/g, '').replace(/^Bearer/i, '');
  if (!key) return json(500, { ok: false, error: 'Checkout is not set up yet (WHOP_API_KEY missing).' });
  const client = new WhopClient({ token: key });
  const origin = new URL(req.url).origin;

  // Owner's key test: /.netlify/functions/whop-pay?check=1 — asks Whop for something private. Never shows the key or any data.
  // (Whop answers plan lookups even when the key is bad, so the card form loading does not prove the key works.)
  if (req.method === 'GET' && new URL(req.url).searchParams.has('check')) {
    try {
      await client.payments.list({ first: 1 });
      cache = null; // read the live tax setting, not a saved copy
      const { tax } = await config(client, origin);
      return json(200, { key_works: true, message: 'Whop accepts this key.', tax_setting: tax === 'added' ? 'Tax is ADDED ON TOP of your prices' : tax === 'included' ? 'Tax is INCLUDED in your prices' : 'Whop is not adding tax' });
    }
    catch (e) {
      const c = e?.statusCode;
      return json(200, { key_works: c === 403 ? 'yes, but missing permissions' : false, whop_status: c || null,
        message: c === 401 ? 'Whop does not recognise this key. Create a new Account API key, save it as WHOP_API_KEY in Netlify, then redeploy.'
          : c === 403 ? 'The key is real but is missing payment permissions.' : 'Could not reach Whop. Try again in a minute.' });
    }
  }

  let cfg;
  try { cfg = await config(client, origin); }
  catch (e) { console.error('Whop config failed', e?.statusCode, e?.body || e); return json(502, { ok: false, error: 'The payment provider is unavailable right now. Please try again.' }); }

  if (req.method === 'GET') return json(200, { ok: true, accountId: cfg.accountId, plans: cfg.plans, tax: cfg.tax });
  if (req.method !== 'POST') return json(405, { ok: false, error: 'Method not allowed' });

  let b;
  try { b = await req.json(); } catch { return json(400, { ok: false, error: 'Bad request' }); }
  // Cart: [{ tier, qty }] → Whop line items (one per bundle, quantities summed).
  const qty = {};
  for (const it of Array.isArray(b.items) ? b.items.slice(0, 20) : [{ tier: b.tier, qty: 1 }]) {
    const q = Math.max(1, Math.min(10, Math.floor(Number(it?.qty) || 1)));
    if (!cfg.plans[it?.tier]) return json(400, { ok: false, error: 'An item in your cart is unavailable. Please contact us.' });
    qty[it.tier] = Math.min(20, (qty[it.tier] || 0) + q);
  }
  const line_items = Object.entries(qty).map(([tier, quantity]) => ({ variant_id: cfg.plans[tier], quantity }));
  if (!line_items.length) return json(400, { ok: false, error: 'Your cart is empty.' });
  const summary = Object.entries(qty).map(([t, q]) => `${q}x ${t}`).join(', ');
  if (!clean(b.confirmationToken)) return json(400, { ok: false, error: 'Missing payment details.' });
  const a = b.address || {};
  if (!clean(a.line1) || !clean(a.country, 2) || !clean(b.email)) return json(400, { ok: false, error: 'Please provide your email and delivery address.' });

  try {
    const p = await client.payments.create({
      account_id: cfg.accountId,
      line_items,
      confirmation_token: clean(b.confirmationToken, 500),
      email: clean(b.email),
      shipping_address: { name: clean(b.name), line1: clean(a.line1), line2: clean(a.line2), city: clean(a.city), state: clean(a.state), postal_code: clean(a.postal_code, 20), country: clean(a.country, 2) },
      metadata: { store: 'kozzly', cart: summary.slice(0, 200), phone: clean(b.phone, 40) || null },
      return_url: `${origin}/thank-you.html`,
    });
    return json(200, { ok: true, id: p.id, status: p.status, clientSecret: p.client_secret || null });
  } catch (e) {
    console.error('Whop payment failed', e?.statusCode, JSON.stringify(e?.body || e?.message));
    let msg = errMsg(e);
    if (/one per order/i.test(msg)) msg = 'Only one of each bundle can be purchased per order right now. Please lower the quantity or contact us.';
    // 401/403 = our API key was refused (setup problem, not the shopper's card). Card never charged.
    if ([401, 403].includes(e?.statusCode)) msg = `We could not take the payment because of a store setup problem. Your card was not charged. (Whop key ${e.statusCode}: ${errMsg(e).slice(0, 160)})`;
    else msg = `${msg} (Whop ${e?.statusCode || 'error'})`;
    return json(402, { ok: false, error: msg });
  }
};

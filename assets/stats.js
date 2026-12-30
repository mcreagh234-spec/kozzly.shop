/* Store analytics: tells our own /api/track which step a visit reached (visit → cart → checkout → order).
   Uses a random visit ID that expires after 30 minutes idle. No name, email or IP address is sent or saved here. */
(() => {
  const KEY = 'kz_visit2', CART = 'tt_cart_v2', now = Date.now();
  let v, off = false;
  try {
    off = localStorage.getItem('kz_skip_me') === '1'; // the "Don't count this device" box on analytics.html
    v = JSON.parse(localStorage.getItem(KEY));
  } catch {}
  if (off || navigator.webdriver) return;
  if (!v?.id || now - v.at > 30 * 60e3) v = { id: Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join(''), sent: {} };
  const save = () => { v.at = Date.now(); try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  const send = (step, data) => {
    const mark = JSON.stringify(data || {});
    if (v.sent[step] === mark || (step === 'visit' && v.sent.visit)) return save();
    v.sent[step] = mark; save();
    const body = JSON.stringify({ id: v.id, step, ...data });
    const undo = () => { delete v.sent[step]; save(); }; // not recorded: try again on the next page
    fetch('/api/track', { method: 'POST', body, keepalive: true }).then((r) => { if (!r.ok) undo(); }).catch(undo);
  };
  const cart = () => { try { return JSON.parse(localStorage.getItem(CART)).map((l) => `${l.tier}:${l.qty || 1}`).join(',').slice(0, 80); } catch { return ''; } };

  const q = new URLSearchParams(location.search);
  let ref = '';
  try { const h = new URL(document.referrer).hostname; if (h !== location.hostname) ref = h; } catch {}
  const src = q.get('utm_source') || (q.has('ttclid') ? 'tiktok' : q.has('fbclid') ? 'facebook' : q.has('igsh') || q.has('igshid') ? 'instagram' : q.has('gclid') ? 'google' : '');
  send('visit', { src: src.slice(0, 40), ref: ref.slice(0, 60), camp: (q.get('utm_campaign') || '').slice(0, 40) });

  // The store already announces these steps to the ad pixel; listen in on the same calls.
  const px = (window.ttPixel = window.ttPixel || { track() {} }), old = px.track;
  px.track = function (name) {
    if (name === 'AddToCart') send('cart', { items: cart() });
    if (name === 'InitiateCheckout') send('checkout', { items: cart() });
    return old.apply(this, arguments);
  };
  if (/thank-you/.test(location.pathname)) { const o = q.get('order') || q.get('payment') || ''; if (/^pay_\w+$/.test(o)) send('order', { order: o.slice(0, 60) }); }
})();

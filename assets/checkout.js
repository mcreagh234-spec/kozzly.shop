/* Kozzly on-site checkout — our own Shopify-style form + Whop's secure card field (Whop Elements).
   Flow: the card field makes a single-use confirmation token in the browser; our Netlify function
   (/.netlify/functions/whop-pay) creates the payment with the secret API key. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const PH = 'images/placeholder.svg';
  const CART_KEY = 'tt_cart_v2';
  const FORM_KEY = 'tt_checkout_contact';
  const API = '/.netlify/functions/whop-pay';
  const ELEMENTS_SRC = 'https://cdn.whop.com/elements/amber/elements.js';
  // Used only if our payment server isn't reachable: send the shopper to the plan's own Whop checkout.
  let CAT, CFG, payments, totalCents = 0, busy = false, ready = false, LINE = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(c / 100);
  const readCart = () => { try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch { return []; } };
  const product = (h) => CAT.products.find((p) => p.handle === h);
  const optVal = (p, n, v) => p.options?.find((o) => o.name === n)?.values.find((x) => x.name === v);
  const lines = () => readCart().filter((l) => product(l.handle) && Array.isArray(l.units));
  const tierOf = (l) => product(l.handle).bundles?.tiers.find((x) => x.id === l.tier) || null;
  const linePrice = (l) => { const t = tierOf(l); return t ? t.price_cents : product(l.handle).price_cents; };

  const US_STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  const CA_PROVINCES = { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon' };
  // Swap the State field between a dropdown (US / Canada) and a free-text input (everywhere else).
  function renderState() {
    const wrap = $('#state')?.closest('.f'); if (!wrap) return;
    const country = $('#country')?.value || 'US';
    const cur = $('#state')?.value || '';
    const list = country === 'US' ? US_STATES : country === 'CA' ? CA_PROVINCES : null;
    const label = country === 'US' ? 'State' : country === 'CA' ? 'Province' : 'State / Province / County';
    if (list) {
      const opts = Object.entries(list).map(([a, n]) => `<option value="${a}" ${cur === a || cur === n ? 'selected' : ''}>${n}</option>`).join('');
      wrap.innerHTML = `<select id="state" name="state" autocomplete="address-level1" required><option value="" disabled ${cur ? '' : 'selected'}></option>${opts}</select><label for="state">${label}</label>`;
    } else {
      wrap.innerHTML = `<input id="state" name="state" autocomplete="address-level1" placeholder=" " value="${esc(cur)}"><label for="state">${label}</label>`;
    }
  }

  /* The whole cart is charged in one Whop payment: each bundle is a Whop plan, sent with its quantity. */
  function renderSummary() {
    const ls = lines();
    if (!ls.length) { $('.co-wrap').hidden = true; $('.co-sum-toggle').hidden = true; $('.co-empty').hidden = false; return false; }
    LINE = ls[0];
    $('.co-lines').innerHTML = ls.map((l) => {
      const p = product(l.handle), t = tierOf(l), q = Math.max(1, l.qty || 1);
      const thumb = optVal(p, 'Variant', l.units[0]?.Variant)?.thumb || p.images?.[0] || PH;
      return `<div class="co-line"><div class="co-thumb"><img src="${esc(thumb)}" alt="" onerror="this.src='${PH}'"><span>${q}</span></div>
        <div class="co-li"><b>${esc(p.title)}</b>${t ? `<small>${esc(t.title)}</small>` : ''}</div><b>${money(linePrice(l) * q)}</b></div>`;
    }).join('');
    $('.co-ships').innerHTML = `<label class="co-ship on"><input type="radio" name="ship" value="standard" checked><span class="rdo"></span>
      <span class="co-ship-name"><b>${esc(CAT.store.shipping_options?.[0]?.label || 'Free shipping')}</b><small>${esc(CAT.store.shipping_options?.[0]?.eta || '7–14 business days')}</small></span><b class="co-ship-price">FREE</b></label>`;
    totalCents = ls.reduce((n, l) => n + linePrice(l) * Math.max(1, l.qty || 1), 0);
    $('.co-sub-v').textContent = money(totalCents);
    $('.co-ship-v').textContent = 'FREE';
    $('.co-ship-lbl').textContent = 'Shipping';
    $('.co-total').textContent = money(totalCents);
    $('.co-total-sm').textContent = money(totalCents);
    $('#pay-btn').textContent = `Pay now · ${money(totalCents)}`;
    return true;
  }
  const cartItems = () => lines().map((l) => ({ tier: l.tier || 'single', qty: Math.max(1, Math.min(10, l.qty || 1)) }));
  const itemCount = () => cartItems().reduce((n, i) => n + i.qty, 0);
  const cartIds = () => [...new Set(lines().map((l) => l.handle))];

  const showError = (msg) => { const e = $('.co-error'); e.textContent = msg; e.hidden = !msg; if (msg) e.scrollIntoView({ behavior: 'smooth', block: 'center' }); };

  function customer() {
    const v = (id) => $('#' + id)?.value.trim() || '';
    return { email: v('email'), phone: v('phone'), firstName: v('firstName'), lastName: v('lastName'),
      address: { line1: v('line1'), line2: v('line2'), city: v('city'), state: v('state'), zip: v('zip'), country: v('country') } };
  }
  function validate() {
    for (const el of $$('input[required],select[required]', $('#co-form'))) {
      if (el.type === 'email') el.value = el.value.replace(/\s+/g, '');
      if (!el.value.trim() || (el.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(el.value.trim()))) {
        el.closest('.f')?.classList.add('bad'); el.focus();
        showError(el.type === 'email' ? 'Please enter a valid email address.' : 'Please fill in all required delivery fields.');
        return false;
      }
    }
    if (!ready) { showError('Please complete your card details.'); return false; }
    return true;
  }
  const saveForm = () => { try { localStorage.setItem(FORM_KEY, JSON.stringify(customer())); } catch {} };
  function restoreForm() {
    try {
      const c = JSON.parse(localStorage.getItem(FORM_KEY)); if (!c) return;
      for (const k of ['email', 'phone', 'firstName', 'lastName']) if (c[k]) $('#' + k).value = c[k];
      if (c.address) { $('#country').value = c.address.country || 'US'; renderState(); for (const k of ['line1', 'line2', 'city', 'state', 'zip']) if (c.address[k] && $('#' + k)) $('#' + k).value = c.address[k]; }
    } catch {}
  }

  function done(paymentId) {
    try { sessionStorage.setItem('tt_purchase', JSON.stringify({ value: totalCents / 100, ids: cartIds(), num: itemCount(), order: paymentId })); sessionStorage.removeItem('tt_pending'); } catch {}
    try { localStorage.removeItem(CART_KEY); } catch {}
    location.href = `thank-you.html?order=${encodeURIComponent(paymentId || '')}`;
  }
  const fail = (msg) => { busy = false; $('.co-overlay').hidden = true; $('#pay-btn').disabled = !ready; $('#pay-btn').textContent = `Pay now · ${money(totalCents)}`; showError(msg || ''); };

  const VERSION = 'v5';
  // Put Whop's branding on screen. Waits only if we had to scroll, so wallet sheets keep the shopper's tap.
  async function showBranding(force) {
    const el = $('#whop-branding'), b = el.getBoundingClientRect();
    if (!force && b.top >= 60 && b.bottom <= innerHeight - 10) return;
    document.activeElement?.blur?.();
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise((ok) => setTimeout(ok, force ? 500 : 250));
  }

  async function run() {
    if (busy) return;
    showError('');
    if (!validate()) return;
    saveForm();
    // Whop checks that its branding is visible while it creates the token, so nothing may cover the page yet.
    busy = true; $('#pay-btn').disabled = true; $('#pay-btn').textContent = 'Processing…';
    await showBranding(false);
    const c = customer(), name = `${c.firstName} ${c.lastName}`.trim();
    const address = { line1: c.address.line1, line2: c.address.line2 || undefined, city: c.address.city, state: c.address.state || undefined, postal_code: c.address.zip, country: c.address.country };
    try {
      let tok;
      try {
        const opts = { billingDetails: { email: c.email, name, phone: c.phone || undefined, address } };
        try { tok = await payments.createConfirmationToken(opts); }
        catch (e) {
          if (!String(e?.code || '').concat(e?.message || '').includes('BRANDING_HIDDEN')) throw e;
          await showBranding(true); // refused before anything was charged: show it and ask once more
          tok = await payments.createConfirmationToken(opts);
        }
      } catch (e) {
        if (String(e?.code || e?.message || '').includes('payment_request_cancelled')) return fail('');
        console.error('Whop token failed', e);
        throw new Error(/^\[[A-Z_]+\]/.test(e?.message || '') ? `We could not start the payment. Your card was not charged. Please refresh and try again. (${e.message.match(/[A-Z_]{3,}/)?.[0]} ${VERSION})` : e?.message ? `Please check your card details: ${e.message}` : 'Please check your card details.');
      }
      $('.co-overlay').hidden = false; // token is created: safe to cover the page now
      try { sessionStorage.setItem('tt_pending', JSON.stringify({ value: totalCents / 100, ids: cartIds(), num: itemCount() })); } catch {}
      const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: cartItems(), expectedTotal: totalCents, confirmationToken: tok.confirmationToken, email: c.email, phone: c.phone, name, address }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || 'Payment failed. Please try again.');
      if (j.status === 'paid') return done(j.id);
      if (!j.clientSecret) throw new Error('The payment could not be completed. Please try again.');
      $('.co-overlay').hidden = true; // keep any bank verification step uncovered
      const r = await window.WhopElements().payments.handleNextAction({ clientSecret: j.clientSecret, returnUrl: location.origin + '/thank-you.html' });
      if (r.redirected) return; // bank/3DS page; they come back to thank-you.html
      if (r.status === 'succeeded' || r.status === 'paid' || r.status === 'processing') return done(j.id);
      console.error('Whop next step not completed', r);
      const le = r.lastPaymentError;
      throw new Error(`Your bank did not approve the security check, so the payment did not go through. Please try again or use another card. (Bank step: ${[r.status, le?.code, le?.decline_code, le?.message].filter(Boolean).join(', ')} ${VERSION})`);
    } catch (e) {
      fail(e.message || 'Payment failed. Please try again.');
    }
  }

  const loadScript = (src) => new Promise((ok, bad) => {
    if (window.WhopElements) return ok();
    const s = document.createElement('script'); s.src = src; s.setAttribute('data-whop-elements', ''); s.onload = ok; s.onerror = bad; document.head.append(s);
  });

  async function initWhop() {
    const unavailable = (msg) => { $('#card-container').innerHTML = `<p class="co-loading">${esc(msg)}</p>`; };
    // Start loading Whop's script while we ask our server which plan to use.
    const scriptP = loadScript(ELEMENTS_SRC);
    try {
      const r = await fetch(API);
      CFG = await r.json();
      if (!r.ok || !CFG.ok) throw new Error(CFG.error || 'config');
    } catch (e) {
      console.error(e);
      return unavailable('Secure payment is temporarily unavailable. Please refresh in a moment or contact us.');
    }
    // Always tell the shopper what Whop will really do about tax.
    if (CFG.tax === 'included' || CFG.tax === 'added') { $('.co-tax-v').textContent = CFG.tax === 'included' ? 'Included' : 'Added at payment'; $('.co-tax').hidden = false; }
    const missing = cartItems().find((i) => !CFG.plans?.[i.tier]);
    if (missing) return unavailable('An item in your cart is unavailable right now. Please contact us.');
    const plan = CFG.plans[cartItems()[0].tier];
    try {
      await scriptP;
      payments = window.WhopElements().payments.create({ accountId: CFG.accountId, plan, returnUrl: location.origin + '/thank-you.html' });
      $('#card-container').innerHTML = '';
      // Hide Whop's own address/billing block — our Shopify-style form collects it and we pass it at confirm time.
      payments.create('payment', { fields: { billingDetails: 'never' }, onChange: (e) => { ready = !!e?.complete; $('#pay-btn').disabled = !ready || busy; } }).mount('#card-container');
      payments.create('branding').mount('#whop-branding');
    } catch (e) {
      console.error('Whop elements failed', e);
      unavailable('Secure payment could not load. Please refresh the page.');
    }
  }

  function applyTheme() {
    const t = CAT.store.theme; if (!t) return;
    const r = document.documentElement.style;
    if (t.primary) r.setProperty('--olive', t.primary);
    if (t.primary_dark) r.setProperty('--olive-dark', t.primary_dark);
    if (t.accent) r.setProperty('--accent', t.accent);
    if (t.font) r.setProperty('--font', t.font);
  }
  async function boot() {
    try { CAT = await (await fetch('data/catalog.json')).json(); }
    catch { showError('Store data failed to load. Please refresh.'); return; }
    applyTheme();
    renderState();
    restoreForm();
    if (!renderSummary()) return;
    window.ttPixel?.track('InitiateCheckout', { content_ids: cartIds(), content_type: 'product', value: totalCents / 100, currency: 'USD', num_items: itemCount() });
    const st = new URLSearchParams(location.search).get('status');
    if (st && st !== 'succeeded') showError(st === 'canceled' ? 'The payment was canceled. Please try again.' : 'Your payment did not go through. Please try again.');
        $('#co-form').addEventListener('input', (e) => e.target.closest('.f')?.classList.remove('bad'));
    $('#co-form').addEventListener('submit', (e) => { e.preventDefault(); if (payments) run(); });
    $('#country').addEventListener('change', renderState);
    const t = $('.co-sum-toggle');
    t.addEventListener('click', () => { const open = document.body.classList.toggle('sum-open'); t.setAttribute('aria-expanded', open); t.querySelector('span').firstChild.textContent = open ? 'Hide order summary ' : 'Show order summary '; });
    initWhop();
  }
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', boot) : boot();
})();

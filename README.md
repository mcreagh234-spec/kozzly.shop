# Kozzly — self-hosted store (English), Netlify + Whop

- `index.html` landing page · `assets/kozzly.css` / `assets/kozzly.js`
- `checkout.html` + `assets/checkout.js` own checkout with Whop card field; server: `netlify/functions/whop-pay.mjs`
- Prices, bundles and Whop plan IDs: `data/catalog.json` → `products[0].bundles.tiers[].whop_plan` (matched to tiers by USD price)
- Rating/review count + reviews: `data/catalog.json` → `store.rating`, `store.reviews_count`, `store.reviews`
- Legal pages: `refund.html`, `shipping.html`, `privacy.html`, `terms.html` — fill the highlighted `[please add]` fields
- Netlify env var: `WHOP_API_KEY`

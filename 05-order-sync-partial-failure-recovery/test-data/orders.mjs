// Shopify-shaped test orders (fake data) + a sender that signs them like Shopify does.
import crypto from 'crypto';
export const SECRET = 'shpss_demo_webhook_secret_not_real';
let n = 0;
export function order(id, over = {}) {
  return {
    id, name: '#' + (id - 5550000000000 + 1000), email: `buyer${id % 1000}@example.com`, currency: 'USD',
    created_at: '2026-12-03T10:00:00-05:00', total_price: '89.90', financial_status: 'paid',
    total_shipping_price_set: { shop_money: { amount: '9.90', currency_code: 'USD' } },
    line_items: [{ id: id * 10 + 1, sku: 'MUG-BLK-12', title: 'Ceramic mug, black, 12 oz', quantity: 2, price: '25.00' },
                 { id: id * 10 + 2, sku: 'TEE-NVY-M', title: 'Cotton tee, navy, M', quantity: 1, price: '30.00' }],
    shipping_address: { name: 'Jordan Lee', address1: '410 Pine St', city: 'Portland', zip: '97204', country_code: 'US' },
    ...over,
  };
}
export async function sendOrder(url, o, { badSignature = false, webhookId } = {}) {
  const raw = JSON.stringify(o);
  const hmac = crypto.createHmac('sha256', badSignature ? 'wrong-secret' : SECRET).update(raw).digest('base64');
  const t = Date.now();
  const r = await fetch(url, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-shopify-topic': 'orders/create',
    'x-shopify-hmac-sha256': hmac, 'x-shopify-webhook-id': webhookId || 'wh-' + o.id + '-' + (++n), 'x-shopify-shop-domain': 'demo-store.myshopify.com' } });
  let body = await r.text(); try { body = JSON.parse(body); } catch {}
  return { status: r.status, body, ms: Date.now() - t };
}

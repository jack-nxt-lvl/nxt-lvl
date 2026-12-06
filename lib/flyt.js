'use strict';

// Flyt card checkout: the server creates a Flyt payment for a priced order and
// the browser opens its checkout_url in Flyt's overlay (flyt.js). Only Flyt's
// signed webhook marks an order paid. API reference: the Flyt Merchant API docs
// on the vendor's Developers page.
const crypto = require('crypto');

const BASES = {
  live: 'https://pay.flyt-tech.com',
  test: 'https://flyt-vendor-app-staging.fly.dev',
};
const MIN_CENTS = 1500;
const MAX_CENTS = 150000;
const MAX_LINES = 10;
const PREFIX = 'nxt:flyt:v1:';

const fail = (message, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });

function flytMode() {
  const apiKey = String(process.env.FLYT_API_KEY || '');
  if (apiKey.startsWith('flyt_sk_live_')) return 'live';
  if (apiKey.startsWith('flyt_sk_test_')) return 'test';
  return null;
}

// Off unless switched on and fully configured; a test key never runs on the
// production site, so buyers there can only reach live Flyt.
function flytConfigured() {
  const mode = flytMode();
  if (process.env.FLYT_CHECKOUT_ENABLED !== 'true' || !mode) return false;
  if (!String(process.env.FLYT_WEBHOOK_SECRET || '').startsWith('flyt_whsec_')) return false;
  if (process.env.VERCEL_ENV === 'production' && mode !== 'live') return false;
  return true;
}

function flytBase() {
  const mode = flytMode();
  return mode ? BASES[mode] : null;
}

const money = cents => (cents / 100).toFixed(2);

// Flyt shows item lines to the buyer. With a discount, or too many lines for
// Flyt's 10-line limit, the order goes as one amount with a description.
function paymentLines(priced) {
  const lines = priced.normalizedItems.map(item => ({
    name: `${item.name} — ${item.label}`.slice(0, 120),
    quantity: item.quantity,
    unit_price: money(item.unitCents),
  }));
  if (priced.shippingCents > 0) lines.push({ name: 'Shipping', quantity: 1, unit_price: money(priced.shippingCents) });
  const sum = lines.reduce((total, line) => total + Math.round(Number(line.unit_price) * 100) * line.quantity, 0);
  if (!(priced.discountCents > 0) && lines.length <= MAX_LINES && sum === priced.totalCents) return { items: lines };
  const description = priced.normalizedItems.map(item => `${item.name} (${item.label}) x ${item.quantity}`).join(', ');
  return { amount: money(priced.totalCents), description: `NXT LVL Research order: ${description}`.slice(0, 200) };
}

function assertAmountInRange(totalCents) {
  if (totalCents < MIN_CENTS) throw fail('Card checkout needs an order total of at least $15.00. Add an item, or choose another payment method.');
  if (totalCents > MAX_CENTS) throw fail('Card checkout takes up to $1,500.00 per order. Split the order, or choose another payment method.');
}

async function createPayment({ orderId, priced, returnUrl, cancelUrl }) {
  const response = await fetch(`${flytBase()}/api/v1/payments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.FLYT_API_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `nxt-${orderId}`,
    },
    body: JSON.stringify({
      ...paymentLines(priced),
      currency: 'USD',
      order_id: orderId,
      order_type: 'shipped',
      return_url: returnUrl,
      cancel_url: cancelUrl,
      metadata: { source: 'nxt_flyt_checkout', fulfillment: priced.mode },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data.id !== 'string' || typeof data.checkout_url !== 'string') {
    const message = data && data.error && data.error.message;
    console.error('Flyt payment creation failed', { status: response.status, type: data && data.error && data.error.type, param: data && data.error && data.error.param });
    // A refused key or an account Flyt hasn't approved is the shop's to fix, not the buyer's.
    if (response.status === 401 || response.status === 403) throw fail('Card checkout is temporarily unavailable. Choose another payment method, or text or call 754-290-7210.', 503);
    throw fail(message ? `Card checkout could not start: ${message}` : 'Card checkout could not start. Please try again or choose another payment method.', response.status >= 500 || !response.status ? 502 : 400);
  }
  if (!data.checkout_url.startsWith(`${flytBase()}/`)) throw fail('Card checkout returned an unexpected address. Choose another payment method.', 502);
  if (Math.round(Number(data.amount) * 100) !== priced.totalCents || data.currency !== 'USD') {
    throw fail('Card checkout returned a different amount. Choose another payment method.', 502);
  }
  return data;
}

function verifySignature(payload, header, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const parts = String(header || '').split(',').map(part => part.trim().split('='));
  const timestamp = Number((parts.find(([name]) => name === 't') || [])[1]);
  const signatures = parts.filter(([name]) => name === 'v1').map(([, value]) => value);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > 300 || !signatures.length) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${payload.toString('utf8')}`).digest();
  return signatures.some(value => {
    if (!/^[a-f0-9]{64}$/i.test(value || '')) return false;
    const supplied = Buffer.from(value, 'hex');
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  });
}

module.exports = {
  BASES, MIN_CENTS, MAX_CENTS, PREFIX,
  fail, flytMode, flytConfigured, flytBase, paymentLines, assertAmountInRange, createPayment, verifySignature,
};

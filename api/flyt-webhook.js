'use strict';
const crypto = require('crypto');
const fulfillmentRates = require('../fulfillment-rates');
const { escapeHtml, sendEmail } = require('../lib/email');
const { redisCommand } = require('../lib/payment-ledger');
const flyt = require('../lib/flyt');

const RECORD_TTL_SECONDS = 90 * 24 * 60 * 60;
const MAX_BODY_BYTES = 1024 * 1024;
const merchantEmail = () => process.env.ORDER_NOTIFICATION_EMAIL || 'payment@nxtlvl-research.com';
const dollars = cents => (cents / 100).toFixed(2);

async function rawBody(req) {
  if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body);
    if (body.length > MAX_BODY_BYTES) throw new Error('Payload too large');
    return body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error('Payload too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function acquire(name) {
  const key = flyt.PREFIX + 'event:' + name;
  const owner = crypto.randomUUID();
  if (await redisCommand(['SET', key, owner, 'NX', 'EX', '300']) === 'OK') return { key, owner, acquired: true };
  return { key, acquired: false, done: String(await redisCommand(['GET', key]) || '') === 'DONE' };
}

async function release(lease) {
  const script = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
  await redisCommand(['EVAL', script, '1', lease.key, lease.owner]).catch(() => {});
}

async function complete(lease) {
  const script = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], 'DONE', 'EX', ARGV[2]); return 1 end return 0";
  if (Number(await redisCommand(['EVAL', script, '1', lease.key, lease.owner, String(RECORD_TTL_SECONDS)])) !== 1) {
    throw new Error('Notification lease expired');
  }
}

async function sendOnce({ idempotencyKey, ...message }) {
  const key = flyt.PREFIX + 'notification:' + idempotencyKey;
  if (await redisCommand(['GET', key]) === 'DONE') return;
  await sendEmail({ ...message, idempotencyKey });
  await redisCommand(['SET', key, 'DONE', 'EX', String(RECORD_TTL_SECONDS)]);
}

function itemsHtml(order) {
  return (order.items || []).map(item => `<li>${escapeHtml(item.name)} — ${escapeHtml(item.label)} × ${Number(item.quantity)}: $${dollars(item.lineCents)}</li>`).join('');
}

function addressHtml(order) {
  const b = order.buyer || {};
  if (order.fulfillment === 'pickup') return 'Pickup';
  return [b.address, b.unit, `${b.city || ''}, ${b.state || ''} ${b.zip || ''}`].filter(Boolean).map(escapeHtml).join('<br>');
}

async function notifyPaid(order, payment) {
  const b = order.buyer || {};
  const total = dollars(order.totalCents);
  const deliveryLabel = Object.hasOwn(fulfillmentRates.OPTIONS, order.fulfillment) ? fulfillmentRates.label(order.fulfillment) : 'fulfillment';
  await sendOnce({
    to: merchantEmail(),
    subject: `CARD PAYMENT CONFIRMED (Flyt) — ${order.id} — $${total}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#111;"><h2>CARD PAYMENT CONFIRMED</h2><p><strong>Order:</strong> ${escapeHtml(order.id)}<br><strong>Total:</strong> $${total}<br><strong>Flyt payment:</strong> ${escapeHtml(payment.id)}<br><strong>Customer:</strong> ${escapeHtml(b.name)}<br><strong>Email:</strong> ${escapeHtml(b.email)}<br><strong>Phone:</strong> ${escapeHtml(b.phone)}<br><strong>${escapeHtml(deliveryLabel)}:</strong><br>${addressHtml(order)}</p><ul>${itemsHtml(order)}</ul><p><strong>When it ships, add the tracking number to this payment on the Flyt dashboard (Payments). The payout for it waits until then.</strong></p></div>`,
    idempotencyKey: `nxt-flyt-paid-merchant-${order.id}`,
  });
  if (b.email) {
    await sendOnce({
      to: b.email,
      subject: `Payment received — ${order.id}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#111;"><h2>Payment received</h2><p>Hello ${escapeHtml(b.name || '')},</p><p>Your card payment for order <strong>${escapeHtml(order.id)}</strong> ($${total} plus the card handling fee shown at checkout) was confirmed.</p><ul>${itemsHtml(order)}</ul><p>We will send you tracking details for ${escapeHtml(deliveryLabel)}. Questions: text or call 754-290-7210.</p></div>`,
      idempotencyKey: `nxt-flyt-paid-customer-${order.id}`,
    });
  }
}

async function notifyReview(order, payment, reason) {
  await sendOnce({
    to: merchantEmail(),
    subject: `FLYT PAYMENT NEEDS REVIEW — ${order ? order.id : String(payment.order_id || 'unknown order')}`,
    html: `<h2>Do not dispatch yet</h2><p>Flyt reported payment <strong>${escapeHtml(payment.id)}</strong> as paid for order <strong>${escapeHtml(String(payment.order_id || ''))}</strong>, but it does not match the order on this site: ${escapeHtml(reason)}.</p><p>Compare the payment on the Flyt dashboard (Payments) with the order before shipping, and refund it there if it is wrong.</p>`,
    idempotencyKey: `nxt-flyt-review-${payment.id}`,
  });
}

async function notifyRefunded(order, payment) {
  await sendOnce({
    to: merchantEmail(),
    subject: `CARD PAYMENT REFUNDED (Flyt) — ${order.id}`,
    html: `<h2>Payment refunded</h2><p>Flyt refunded payment <strong>${escapeHtml(payment.id)}</strong> for order <strong>${escapeHtml(order.id)}</strong> ($${dollars(order.totalCents)}). Do not ship this order; if it has shipped, arrange the return with the customer.</p>`,
    idempotencyKey: `nxt-flyt-refunded-merchant-${order.id}`,
  });
}

function mismatch(order, payment, mode) {
  if (order.paymentId && order.paymentId !== payment.id) return 'the Flyt payment id differs';
  if (payment.currency !== 'USD') return 'the currency is not USD';
  if (Math.round(Number(payment.amount) * 100) !== order.totalCents) return `the amount is $${payment.amount}, the order is $${dollars(order.totalCents)}`;
  if (payment.livemode !== (mode === 'live')) return 'the payment is from the other Flyt mode (test vs live)';
  return null;
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end('Method not allowed');
  const secret = String(process.env.FLYT_WEBHOOK_SECRET || '');
  const mode = flyt.flytMode();
  if (!secret || !mode) return res.status(503).end('Webhook is not configured');
  let payload;
  try { payload = await rawBody(req); }
  catch (_) { return res.status(400).end('Invalid payload'); }
  if (!flyt.verifySignature(payload, req.headers['flyt-signature'], secret)) return res.status(400).end('Invalid signature');
  let event;
  try { event = JSON.parse(payload.toString('utf8')); }
  catch (_) { return res.status(400).end('Invalid payload'); }
  const payment = event && event.data && event.data.payment;
  if (!event || typeof event.type !== 'string' || !payment || typeof payment.id !== 'string') return res.status(400).end('Invalid event');
  if (event.type !== 'payment.paid' && event.type !== 'payment.refunded') return res.status(200).end('Ignored');

  const orderId = String(payment.order_id || '');
  const key = flyt.PREFIX + 'order:' + orderId;
  let lease;
  try {
    const stored = /^NXT-[A-Z0-9]+-[A-F0-9]{6}$/.test(orderId) ? await redisCommand(['GET', key]) : null;
    const order = stored ? JSON.parse(stored) : null;
    const outcome = event.type === 'payment.paid' ? 'paid' : 'refunded';
    lease = await acquire(`${payment.id}:${outcome}`);
    if (!lease.acquired) return res.status(lease.done ? 200 : 503).end(lease.done ? 'Already processed' : 'Retry later');
    const problem = !order ? 'no such order was created by this site' : mismatch(order, payment, mode);
    if (problem) {
      if (outcome === 'paid') await notifyReview(order, payment, problem);
    } else if (outcome === 'paid') {
      order.status = 'paid';
      order.paymentId = payment.id;
      order.paidAt = payment.paid_at || new Date().toISOString();
      await redisCommand(['SET', key, JSON.stringify(order), 'XX', 'KEEPTTL']);
      await notifyPaid(order, payment);
    } else {
      order.status = 'refunded';
      order.refundedAt = payment.refunded_at || new Date().toISOString();
      await redisCommand(['SET', key, JSON.stringify(order), 'XX', 'KEEPTTL']);
      await notifyRefunded(order, payment);
    }
    await complete(lease);
    return res.status(200).end('Received');
  } catch (error) {
    if (lease && lease.acquired) await release(lease);
    console.error('Flyt webhook handling failed:', error.name, error.message);
    return res.status(500).end('Notification failed');
  }
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };

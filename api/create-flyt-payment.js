'use strict';
const { priceForEmail } = require('../lib/email-offer');
const { POLICY_VERSION } = require('../lib/crypto-checkout-access');
const { applyCors, assertAvailableProducts, cleanCustomer, json, normalizeOrder, randomOrderId } = require('../lib/direct-payment');
const { checkoutBaseUrl, enforceRateLimit } = require('../lib/hosted-card-link');
const { redisCommand } = require('../lib/payment-ledger');
const flyt = require('../lib/flyt');

const RECORD_TTL_SECONDS = 90 * 24 * 60 * 60;
const REGIONS = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI AA AE AP'.split(' '));

async function prepare(body) {
  if (!flyt.flytConfigured()) throw flyt.fail('Card checkout is currently unavailable. Choose another payment method.', 503);
  if (body.researchConsent?.attestation !== true || body.researchConsent.policyVersion !== POLICY_VERSION) {
    throw flyt.fail('Accept the research-use and ordering terms.');
  }
  let base;
  try { base = normalizeOrder(body.items, body.fulfillment); }
  catch (error) { throw flyt.fail(error.message); }
  // Flyt requires parcel tracking for physical goods and has no pickup order type.
  if (base.mode === 'pickup') throw flyt.fail('Card checkout requires a shipped order. Choose another payment method for local pickup.');
  const buyer = cleanCustomer(body.customer, base.mode);
  buyer.state = buyer.state.toUpperCase();
  if (!REGIONS.has(buyer.state) || !/^\d{5}(?:-\d{4})?$/.test(buyer.zip)) {
    throw flyt.fail('Enter a valid U.S. state and ZIP code.');
  }
  const priced = await priceForEmail(base, buyer.email, body.promoCode);
  try { assertAvailableProducts(priced.normalizedItems); }
  catch (error) { throw flyt.fail(error.message); }
  if (body.confirmedTotalCents !== priced.totalCents) {
    throw flyt.fail('The order total changed. Review your cart before paying.', 409);
  }
  flyt.assertAmountInRange(priced.totalCents);
  return { buyer, priced };
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    if (!applyCors(req, res)) return json(res, 403, { error: 'Origin not allowed.' });
    return res.status(204).end();
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
  if (!applyCors(req, res)) return json(res, 403, { error: 'Origin not allowed.' });
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { buyer, priced } = await prepare(body);
    await enforceRateLimit(req, buyer);
    const orderId = randomOrderId();
    const record = {
      id: orderId, provider: 'flyt', status: 'awaiting_payment', mode: flyt.flytMode(),
      totalCents: priced.totalCents, itemDigest: priced.itemDigest, items: priced.normalizedItems,
      fulfillment: priced.mode, shippingCents: priced.shippingCents, discountCents: priced.discountCents || 0,
      buyer, consentVersion: POLICY_VERSION, consentAt: Date.now(), createdAt: Date.now(),
    };
    const key = flyt.PREFIX + 'order:' + orderId;
    if (await redisCommand(['SET', key, JSON.stringify(record), 'NX', 'EX', String(RECORD_TTL_SECONDS)]) !== 'OK') {
      throw flyt.fail('Unable to prepare the card payment. Please try again.', 503);
    }
    const site = checkoutBaseUrl();
    const payment = await flyt.createPayment({
      orderId, priced,
      returnUrl: `${site}/?flyt_payment=complete&order_id=${encodeURIComponent(orderId)}`,
      cancelUrl: `${site}/?cart=review`,
    });
    record.paymentId = payment.id;
    await redisCommand(['SET', key, JSON.stringify(record), 'XX', 'KEEPTTL']);
    return json(res, 200, { orderId, checkoutUrl: payment.checkout_url, flytBase: flyt.flytBase(), totalCents: priced.totalCents });
  } catch (error) {
    if (!error.httpStatus) console.error('Flyt checkout error:', error.name, error.message);
    const status = Number(error.httpStatus) || (/not configured|ledger/i.test(String(error.message)) ? 503 : 400);
    return json(res, status, { error: error.message || 'Unable to start card checkout.' });
  }
}

module.exports = handler;
module.exports.prepare = prepare;

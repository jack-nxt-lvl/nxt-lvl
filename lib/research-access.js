const crypto = require('node:crypto');
const { redisCommand } = require('./payment-ledger');
const { customerDigest, cleanCustomer, normalizeOrder } = require('./direct-payment');
const { priceForEmail } = require('./email-offer');
const { payoutConfiguration, checkoutConnection } = require('./paygate');

const POLICY_VERSION = '2026-10-16';
const RECORD_TTL = 90 * 24 * 60 * 60;
const PREFIX = 'nxt:research:v1:';
class ResearchAccessError extends Error {
  constructor(message, status = 403) { super(message); this.httpStatus = status; }
}
function hash(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
function key(reference) {
  if (!/^RR-[a-f0-9]{32}$/.test(String(reference))) throw new ResearchAccessError('Invalid review reference.', 400);
  return PREFIX + reference;
}
function enabled() { return process.env.RESEARCH_COMMERCE_ENABLED === 'true'; }
function normalizeApplication(body) {
  const source = body.research || {};
  const take = (name, min, max) => {
    const text = String(source[name] || '').trim();
    if (text.length < min || text.length > max || /[\u0000-\u001f]/.test(text)) {
      throw new ResearchAccessError('Complete the research organization, role, website, and intended-use fields.', 400);
    }
    return text;
  };
  const organization = take('organization', 3, 160);
  const role = take('role', 2, 120);
  const website = take('website', 6, 240);
  let url;
  try { url = new URL(website); } catch (_) { throw new ResearchAccessError('Enter the public organization website, starting with https://.', 400); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) {
    throw new ResearchAccessError('Enter the public organization website, starting with https://.', 400);
  }
  const purpose = take('purpose', 30, 1200);
  if (source.attestation !== true || source.authorizedPurchaser !== true || source.researchOnly !== true || source.policyVersion !== POLICY_VERSION) {
    throw new ResearchAccessError('Confirm purchasing authority, research-only use, and acceptance of the review policies.', 400);
  }
  // These are applicant statements, never evidence of eligibility or automatic approval.
  return { organization, role, website: url.href, purpose, authorizedPurchaser: true, researchOnly: true, attestation: true, policyVersion: POLICY_VERSION };
}
async function rateLimit(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'unknown').split(',')[0].trim();
  const bucket = Math.floor(Date.now() / 3600000);
  const count = await redisCommand(['INCR', PREFIX + 'rate:' + hash(ip) + ':' + bucket]);
  await redisCommand(['EXPIRE', PREFIX + 'rate:' + hash(ip) + ':' + bucket, '7200']);
  if (Number(count) > 5) throw new ResearchAccessError('Too many requests. Please try again later or call our support number.', 429);
}
async function createApplication({ req, body, order, customer }) {
  const research = normalizeApplication(body);
  await rateLimit(req);
  const reference = 'RR-' + crypto.randomBytes(16).toString('hex');
  const record = {
    reference, status: 'pending', policyVersion: POLICY_VERSION, createdAt: Date.now(),
    customer, research, items: body.items, fulfillment: order.mode, offerVersion: order.offerVersion || null,
    promoCode: order.offerVersion ? body.promoCode : null,
    customerDigest: customerDigest(customer), itemDigest: order.itemDigest, totalCents: order.totalCents,
  };
  await redisCommand(['SET', key(reference), JSON.stringify(record), 'EX', String(RECORD_TTL)]);
  return record;
}
async function readApplication(reference) {
  const value = await redisCommand(['GET', key(reference)]);
  return value ? JSON.parse(value) : null;
}
function assertApproved(record, order, customer) {
  if (!record || record.status !== 'approved' || record.policyVersion !== POLICY_VERSION || !Number.isFinite(record.expiresAt) || record.expiresAt <= Date.now()) {
    throw new ResearchAccessError('An active, independently reviewed research approval is required. Request a review before payment.');
  }
  if (record.customerDigest !== customerDigest(customer) || record.itemDigest !== order.itemDigest || record.totalCents !== order.totalCents || record.fulfillment !== order.mode) {
    throw new ResearchAccessError('These buyer, material, quantity, or fulfillment details differ from the reviewed request. Please request a new review.');
  }
  return record;
}
async function claimPaymentRoute(record, channel) {
  const routeKey = PREFIX + 'route:' + record.reference;
  const route = await redisCommand(['SET', routeKey, channel, 'NX', 'EX', String(RECORD_TTL)]);
  if (route !== 'OK' && await redisCommand(['GET', routeKey]) !== channel) {
    throw new ResearchAccessError('A different payment route was already started for this request. Contact support before paying again.');
  }
}

function resolveCheckoutLink(value) {
  return resolvePrivateLink(value, 'checkoutLinkDigest');
}

async function reviewedOrderSummary(value) {
  const { approval, priced } = await resolvePrivateLink(value, 'viewLinkDigest');
  const config = payoutConfiguration();
  if (config && !approval.paygatePayout) {
    const updated = { ...approval, paygatePayout: { chainId: 137, address: config.address } };
    // Pin the recipient to this reviewed order. Concurrent opens are idempotent,
    // and a concurrent revocation or reissue must never be overwritten.
    const saved = await redisCommand(['EVAL', `-- PAYGATE_BIND_PAYOUT
local current = redis.call('GET', KEYS[1])
if current == ARGV[2] then return 1 end
if current ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1`, '1', key(approval.reference), JSON.stringify(approval), JSON.stringify(updated)]);
    if (saved !== 1) throw new ResearchAccessError('This order changed. Reopen your current private link.', 409);
    approval.paygatePayout = updated.paygatePayout;
  }
  const matches = config && approval.paygatePayout?.chainId === 137 && approval.paygatePayout.address === config.address;
  return {
    paygate: checkoutConnection(matches ? config : null),
    orderId: approval.orderId,
    items: priced.normalizedItems.map(({ name, label, quantity }) => ({ name, label, quantity })),
    mode: priced.mode, shippingCents: priced.shippingCents, discountCents: priced.discountCents || 0,
    totalCents: priced.totalCents, expiresAt: approval.expiresAt
  };
}

async function resolvePrivateLink(value, digestField) {
  const invalid = () => new ResearchAccessError('This checkout link is invalid or has expired. Contact support for help.');
  const match = typeof value === 'string' && /^(RR-[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(value);
  if (!match || (digestField === 'checkoutLinkDigest' && !enabled())) throw invalid();
  const record = await readApplication(match[1]);
  const storedDigest = record?.[digestField];
  if (!/^[a-f0-9]{64}$/.test(storedDigest || '') ||
    !crypto.timingSafeEqual(Buffer.from(storedDigest, 'hex'), Buffer.from(hash(match[2]), 'hex')) ||
    record.status !== 'approved' || !Number.isFinite(record.expiresAt) || record.expiresAt <= Date.now()) throw invalid();
  let order;
  let buyer;
  try {
    const base = normalizeOrder(record.items, record.fulfillment);
    buyer = cleanCustomer(record.customer, base.mode);
    order = await priceForEmail(base, buyer.email, record.promoCode);
  } catch (error) {
    if (error.httpStatus === 503) throw error;
    throw new ResearchAccessError('Order details or pricing have changed. Contact support to request a new review.', 409);
  }
  assertApproved(record, order, buyer);
  if ((order.offerVersion || null) !== (record.offerVersion || null)) {
    throw new ResearchAccessError('Order pricing has changed. Contact support to request a new review.', 409);
  }
  return { approval: record, priced: order, buyer };
}

async function requireApproval(body, order, customer, channel) {
  if (!enabled()) throw new ResearchAccessError('Payment is not open while business and payment-provider review is being completed. You can submit a research inquiry without paying.');
  if (channel === 'card' && process.env.STRIPE_RESEARCH_APPROVED !== 'true') {
    throw new ResearchAccessError('Card payments are not available. Provider review is required.');
  }
  const code = String(body.researchApprovalCode || '').trim();
  if (!/^[a-f0-9]{64}$/.test(code)) throw new ResearchAccessError('A private research approval code is required before payment.');
  const reference = await redisCommand(['GET', PREFIX + 'code:' + hash(code)]);
  const record = assertApproved(reference ? await readApplication(reference) : null, order, customer);
  if (record.checkoutLinkDigest || record.viewLinkDigest) throw new ResearchAccessError('Use the private checkout link for this order.');
  await claimPaymentRoute(record, channel);
  return record;
}
module.exports = { POLICY_VERSION, RECORD_TTL, PREFIX, ResearchAccessError, hash, key, enabled, normalizeApplication, createApplication, readApplication, assertApproved, requireApproval, resolveCheckoutLink, reviewedOrderSummary, claimPaymentRoute };

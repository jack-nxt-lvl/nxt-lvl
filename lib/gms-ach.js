'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const { XMLParser, XMLValidator } = require('fast-xml-parser');
const { redisCommand, ledgerConfigured } = require('./payment-ledger');
const { normalizeOrder, cleanCustomer, assertAvailableProducts, randomOrderId } = require('./direct-payment');
const { requireApproval, resolveCheckoutLink, claimPaymentRoute, readApplication, assertApproved, enabled: researchEnabled } = require('./research-access');
const { priceForEmail } = require('./email-offer');
const { POLICY_VERSION } = require('./crypto-checkout-access');
const { escapeHtml, sendEmail } = require('./email');

const PREFIX = 'nxt:gms:{production}:';
const AUTH_VERSION = 'gms-single-debit-2026-11-28';
const RECORD_TTL = 3 * 366 * 86400;
const MONITOR_MS = (2 * 366 + 95) * 86400000;
const PREPARE_MS = 30 * 60000;
const ROOT = 'https://soap.gms-operations.com/ACHPayorService.asmx/';
const STATES = { Pending: 'pending', Approved: 'approved', Declined: 'declined', Error: 'failed' };
const US_STATES = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI').split(' '));
const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false,
  parseAttributeValue: false, trimValues: true, processEntities: false, ignoreDeclaration: true });

// One durable submission claim is written with the authorization BEFORE calling GMS.
// It never expires: a timeout, crash or later retry cannot originate another debit.
const CLAIM_SUBMISSION = `-- GMS_CLAIM_SUBMISSION_V1
if redis.call('GET', KEYS[1]) then return 0 end
if redis.call('GET', KEYS[2]) ~= ARGV[1] then return -1 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
redis.call('ZADD', KEYS[3], ARGV[5], ARGV[6])
return 1`;
const RELEASE_LOCK = `-- GMS_RELEASE_LOCK_V1
if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end
return 0`;

const key = name => PREFIX + name;
const amount = cents => (cents / 100).toFixed(2);
const fail = (message, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });
const integrityFailure = () => Object.assign(fail('Bank payment requires reconciliation.', 502), { integrityFailure: true });
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
function configured() {
  return process.env.VERCEL_ENV === 'production' && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' &&
    Boolean(process.env.GMS_API_ID && process.env.GMS_ID && process.env.GMS_API_KEY) &&
    String(process.env.CRYPTO_QUOTE_SECRET || '').length >= 32 && ledgerConfigured();
}
async function available() {
  if (!configured() || process.env.GMS_ACH_ENABLED !== 'true' ||
    !(researchEnabled() || process.env.GMS_DIRECT_CHECKOUT_ENABLED === 'true') || !process.env.RESEND_API_KEY ||
    String(process.env.CRON_SECRET || '').length < 32) return false;
  try { return await redisCommand(['PING']) === 'PONG'; } catch (_) { return false; }
}

function directEnabled() {
  return process.env.GMS_DIRECT_CHECKOUT_ENABLED === 'true' &&
    Boolean(String(process.env.GMS_DIRECT_PRODUCT_IDS || '').trim());
}
async function publicAvailable() {
  return directEnabled() && await available();
}
// Merchant-maintained allowlist: only products explicitly cleared for direct ACH
// under the applicable merchant agreement may use the unreviewed order path.
// A research-use checkbox alone never establishes product or purchaser eligibility.
function assertDirectEligibleItems(items) {
  const allowed = new Set(String(process.env.GMS_DIRECT_PRODUCT_IDS || '')
    .split(',').map(value => value.trim()).filter(Boolean));
  if (!allowed.size || !Array.isArray(items) || !items.length ||
    items.some(item => {
      const ids = item.components?.length ? item.components.map(part => part.productId) : [item.productId];
      return !ids.length || ids.some(id => !allowed.has(id));
    })) throw fail('One or more materials in this cart are not enabled for direct bank checkout.', 403);
}
function validOrderId(id) { return typeof id === 'string' && /^NXT-[A-Z0-9]+-[A-F0-9]{6}$/.test(id); }
async function readOrder(id) {
  if (!validOrderId(id)) return null;
  const raw = await redisCommand(['GET', key('order:' + id)]);
  return raw ? JSON.parse(raw) : null;
}
async function saveOrder(order) {
  await redisCommand(['SET', key('order:' + order.id), JSON.stringify(order), 'EX', String(RECORD_TTL)]);
}
function publicOrder(order, includeReceipt = false) {
  return {
    orderId: order.id, totalCents: order.totalCents, status: order.status,
    ...(order.lastCheckedAt ? { lastCheckedAt: order.lastCheckedAt } : {}),
    ...(order.lastCheckFailedAt ? { statusCheckUnavailable: true } : {}),
    ...(includeReceipt ? { receipt: order.receipt } : {}),
    ...(order.providerId ? { providerReference: order.providerId } : {}),
    ...(order.authorization ? { authorization: {
      version: order.authorization.version, text: order.authorization.text,
      acceptedAt: order.authorization.acceptedAt, accountType: order.authorization.accountType,
      accountMask: order.authorization.accountMask
    } } : {})
  };
}
function authorizationText(order) {
  return 'I hereby authorize Gulf Management Systems, Inc., the ACH service provider for this shopping cart, ' +
    'to initiate a one-time debit entry, as well as any necessary credit entries, to the above bank account pursuant to this order. ' +
    'The debit is $' + amount(order.totalCents) + ' USD for NXT LVL Research order ' + order.id +
    ', and will be submitted when I select Authorize and pay. I confirm that I am the account holder or am authorized to act for the account holder. ' +
    'This authorization is for this payment only. Before submitting, I can cancel by closing this form. ' +
    'For cancellation requests after submission, contact payment@nxtlvl-research.com or +1 754-290-7210 promptly; ' +
    'a debit already sent for processing may not be cancellable. A copy of this authorization will be provided with my bank-payment receipt.';
}
function checkReceipt(order, receipt) {
  if (!order || typeof receipt !== 'string' || !/^[a-f0-9]{64}$/.test(receipt) ||
    !crypto.timingSafeEqual(Buffer.from(order.receipt), Buffer.from(receipt))) throw fail('Bank payment status is unavailable.', 404);
}
function safeText(value, label, min, max) {
  if (typeof value !== 'string') throw fail('Enter a valid ' + label + '.');
  const text = value.trim();
  if (text.length < min || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) throw fail('Enter a valid ' + label + '.');
  return text;
}
function validateBank(source) {
  if (!source || typeof source !== 'object') throw fail('Complete the bank-account fields.');
  const routing = source.routingNumber;
  if (typeof routing !== 'string' || !/^\d{9}$/.test(routing) || /^0+$/.test(routing) ||
    [...routing].reduce((sum, n, i) => sum + Number(n) * [3, 7, 1][i % 3], 0) % 10 !== 0) {
    throw fail('Enter a valid nine-digit U.S. routing number.');
  }
  const account = source.accountNumber;
  if (typeof account !== 'string' || !/^\d{3,17}$/.test(account) || /^0+$/.test(account)) throw fail('Enter a valid bank account number.');
  if (typeof source.confirmAccountNumber !== 'string' || account !== source.confirmAccountNumber) throw fail('The account numbers must match.');
  if (!['C', 'S'].includes(source.accountType)) throw fail('Select checking or savings.');
  const state = typeof source.state === 'string' ? source.state.trim().toUpperCase() : '';
  const zip = typeof source.zip === 'string' ? source.zip.trim() : '';
  if (!US_STATES.has(state) || !/^\d{5}(?:-\d{4})?$/.test(zip)) throw fail('Enter a valid U.S. billing state and ZIP code.');
  return { accountHolder: safeText(source.accountHolder, 'account-holder name', 2, 120), routingNumber: routing,
    accountNumber: account, accountType: source.accountType, address: safeText(source.address, 'billing address', 3, 160),
    city: safeText(source.city, 'billing city', 2, 80), state, zip };
}
function responseCents(value) {
  if (typeof value !== 'string' || !/^\d{1,10}(?:\.\d{1,8})?$/.test(value)) throw integrityFailure();
  const [whole, decimal = ''] = value.split('.');
  if (/[1-9]/.test(decimal.slice(2))) throw integrityFailure();
  const cents = Number(whole) * 100 + Number((decimal + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) throw integrityFailure();
  return cents;
}
function parseTransaction(xml) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > 65536 || /<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) {
    throw integrityFailure();
  }
  let document;
  try { document = parser.parse(xml); } catch (_) { throw integrityFailure(); }
  const record = document.OneTimeTransaction;
  if (!record || typeof record !== 'object' || Array.isArray(record) || Object.keys(document).length !== 1) {
    throw integrityFailure();
  }
  const take = name => typeof record[name] === 'string' ? record[name].trim() : '';
  const providerId = take('transaction_id');
  const reference = take('reference_id');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(providerId) || !/^\d{10}$/.test(reference)) {
    throw integrityFailure();
  }
  const state = take('transaction_state');
  return { providerId, reference, totalCents: responseCents(take('transaction_amount')),
    status: Object.hasOwn(STATES, state) ? STATES[state] : 'needs_review' };
}
async function gms(method, params) {
  if (!configured() || !['InstantResponseACH', 'InstantTransactionResponseByID'].includes(method)) throw fail('Bank payments are not configured.', 503);
  const body = new URLSearchParams({ api_id: process.env.GMS_API_ID, api_key: process.env.GMS_API_KEY,
    gms_id: process.env.GMS_ID, ...params });
  // Never retry an origination, follow a redirect, or log request/response bodies.
  const response = await fetch(ROOT + method, { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/xml,text/xml' },
    body: body.toString(), signal: AbortSignal.timeout(method === 'InstantResponseACH' ? 15000 : 8000) });
  if (!response.ok || Number(response.headers?.get('content-length') || 0) > 65536) throw fail('Bank payment requires reconciliation.', 502);
  return parseTransaction(await response.text());
}
function validateTransaction(transaction, order) {
  if (transaction.reference !== order.merchantReference || transaction.totalCents !== order.totalCents ||
    (order.providerId && transaction.providerId !== order.providerId)) throw integrityFailure();
  return transaction;
}
async function newReference(id) {
  for (let i = 0; i < 5; i++) {
    const reference = String(crypto.randomInt(1000000000, 10000000000));
    if (await redisCommand(['SET', key('reference:' + reference), id, 'NX']) === 'OK') return reference;
  }
  throw fail('Unable to prepare bank payment. Please try again later.', 503);
}
async function legacyApproval(body) {
  let base;
  try { base = normalizeOrder(body.items, body.fulfillment); }
  catch (error) { throw fail(error.message); }
  const buyer = cleanCustomer(body.customer, base.mode);
  const priced = await priceForEmail(base, buyer.email, body.promoCode);
  if (body.confirmedTotalCents !== priced.totalCents) throw fail('The order total changed. Review your cart before paying.', 409);
  const approval = await requireApproval(body, priced, buyer, 'gms-ach');
  return { approval, priced, buyer };
}


async function directPreparation(body) {
  if (!await publicAvailable()) throw fail('Direct bank checkout is currently unavailable.', 503);
  let base;
  try { base = normalizeOrder(body.items, body.fulfillment); }
  catch (error) { throw fail(error.message); }
  const buyer = cleanCustomer(body.customer, base.mode);
  buyer.state = buyer.state.toUpperCase();
  if (base.mode !== 'pickup' && (!US_STATES.has(buyer.state) || !/^\d{5}(?:-\d{4})?$/.test(buyer.zip))) {
    throw fail('Enter a valid U.S. state and ZIP code.');
  }
  const priced = await priceForEmail(base, buyer.email, body.promoCode);
  assertAvailableProducts(priced.normalizedItems);
  assertDirectEligibleItems(priced.normalizedItems);
  if (body.confirmedTotalCents !== priced.totalCents) {
    throw fail('The order total changed. Review your cart before paying.', 409);
  }
  const id = randomOrderId();
  const created = {
    id, receipt: crypto.randomBytes(32).toString('hex'), checkoutMode: 'direct',
    consentVersion: POLICY_VERSION, consentAt: Date.now(),
    totalCents: priced.totalCents, itemDigest: priced.itemDigest,
    items: priced.normalizedItems, mode: priced.mode,
    shippingCents: priced.shippingCents, discountCents: priced.discountCents || 0,
    buyer, merchantReference: await newReference(id), status: 'awaiting_authorization',
    createdAt: Date.now(), expiresAt: Date.now() + PREPARE_MS
  };
  created.authorizationVersion = AUTH_VERSION;
  created.authorizationText = authorizationText(created);
  const stored = await redisCommand(['SET', key('order:' + id), JSON.stringify(created), 'NX', 'EX', String(RECORD_TTL)]);
  if (stored !== 'OK') throw fail('Unable to prepare a new bank payment. Please try again.', 503);
  return { ...publicOrder(created, true), accountHolder: buyer.name,
    authorization: { version: AUTH_VERSION, text: created.authorizationText } };
}

async function reviewCheckout(body) {
  if (!await available()) throw fail('Bank payments are currently unavailable.', 503);
  const { approval, priced } = await resolveCheckoutLink(body.checkoutLink);
  return {
    orderId: approval.orderId,
    items: priced.normalizedItems.map(({ name, label, quantity }) => ({ name, label, quantity })),
    mode: priced.mode,
    shippingCents: priced.shippingCents,
    discountCents: priced.discountCents || 0,
    totalCents: priced.totalCents
  };
}

async function prepare(body) {
  if (!await available()) throw fail('Bank payments are currently unavailable.', 503);
  if (body.researchConsent?.attestation !== true || body.researchConsent.policyVersion !== POLICY_VERSION) throw fail('Accept the research-use and ordering terms.');
  if (body.checkoutLink === undefined && !body.researchApprovalCode) return directPreparation(body);
  const { approval, priced, buyer } = body.checkoutLink === undefined
    ? await legacyApproval(body)
    : await resolveCheckoutLink(body.checkoutLink);
  if (body.confirmedTotalCents !== priced.totalCents) throw fail('The order total changed. Contact support before paying.', 409);
  if (body.checkoutLink !== undefined) await claimPaymentRoute(approval, 'gms-ach');
  if (!validOrderId(approval.orderId)) throw fail('The reviewed order could not be verified.', 409);
  let order = await readOrder(approval.orderId);
  if (!order) {
    const created = { id: approval.orderId, receipt: crypto.randomBytes(32).toString('hex'),
      approvalReference: approval.reference, totalCents: priced.totalCents, itemDigest: priced.itemDigest,
      items: priced.normalizedItems, mode: priced.mode, shippingCents: priced.shippingCents,
      discountCents: priced.discountCents || 0, buyer, merchantReference: await newReference(approval.orderId),
      status: 'awaiting_authorization', createdAt: Date.now(), expiresAt: Date.now() + PREPARE_MS };
    created.authorizationVersion = AUTH_VERSION;
    created.authorizationText = authorizationText(created);
    await redisCommand(['SET', key('order:' + created.id), JSON.stringify(created), 'NX', 'EX', String(RECORD_TTL)]);
    order = await readOrder(created.id);
  }
  if (!order || order.approvalReference !== approval.reference || order.totalCents !== priced.totalCents || order.itemDigest !== priced.itemDigest) {
    throw fail('This bank order requires review. Contact support before paying.', 409);
  }
  if (order.status === 'awaiting_authorization' && order.expiresAt <= Date.now()) throw fail('This bank-payment session expired. Contact support for a new reviewed order.', 409);
  return { ...publicOrder(order, true), accountHolder: order.buyer.name,
    authorization: order.authorization ? publicOrder(order).authorization : { version: order.authorizationVersion || AUTH_VERSION, text: order.authorizationText } };
}
function authorizationEvidence(order, bank, req) {
  const address = String(req?.headers?.['x-forwarded-for'] || req?.headers?.['x-real-ip'] || '').split(',')[0].trim();
  const suffixLength = Math.min(4, Math.max(1, bank.accountNumber.length - 1));
  return { version: order.authorizationVersion || AUTH_VERSION, text: order.authorizationText, textHash: digest(order.authorizationText),
    accepted: true, acceptedAt: new Date().toISOString(), totalCents: order.totalCents, currency: 'USD',
    accountHolder: bank.accountHolder, accountType: bank.accountType, accountMask: '••••' + bank.accountNumber.slice(-suffixLength),
    bankFingerprint: crypto.createHmac('sha256', process.env.CRYPTO_QUOTE_SECRET)
      .update('gms-authorization\0' + bank.routingNumber + '\0' + bank.accountNumber + '\0' + bank.accountType).digest('hex'),
    billingAddress: { address: bank.address, city: bank.city, state: bank.state, zip: bank.zip },
    ip: net.isIP(address) ? address : null, userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 500) };
}
async function notifyOrder(order) {
  if (!order.authorization || order.status === 'submitting' || order.status === 'awaiting_authorization') return;
  const notice = key('notice:' + order.id + ':' + order.status);
  const a = order.authorization;
  const state = { pending: 'Bank payment submitted — processing', approved: 'GMS reports bank payment approved',
    declined: 'Bank payment declined', failed: 'Bank payment failed', needs_review: 'Bank payment requires review' }[order.status];
  const description = order.status === 'approved' ? 'GMS reports approval. Order fulfillment remains subject to review.' :
    order.status === 'pending' ? 'Your bank payment has been submitted. It is still processing; this is not a settlement confirmation.' :
    'Contact support before attempting another payment. No automatic debit retry will be made.';
  const authorization = '<h3>One-time ACH authorization</h3><p>' + escapeHtml(a.text) + '</p><p>Accepted: ' + escapeHtml(a.acceptedAt) +
    '<br>Account holder: ' + escapeHtml(a.accountHolder) + '<br>' + (a.accountType === 'C' ? 'Checking' : 'Savings') + ' account ' + escapeHtml(a.accountMask) +
    '<br>Authorization version: ' + escapeHtml(a.version) + '</p>';
  const summary = '<h2>' + escapeHtml(state) + '</h2><p>Order ' + escapeHtml(order.id) + ' · $' + amount(order.totalCents) + ' USD</p>' +
    (order.providerId ? '<p>GMS reference: ' + escapeHtml(order.providerId) + '</p>' : '') +
    '<p>' + escapeHtml(description) + '</p>' +
    (order.mode === 'pickup' ? '<p>Free local pickup. Confirm the pickup time and location before arrival.</p>' : '');
  const contact = '<p>Questions or cancellation requests: payment@nxtlvl-research.com · +1 754-290-7210.</p>';
  const items = '<ul>' + order.items.map(i => '<li>' + escapeHtml(i.quantity) + ' × ' + escapeHtml(i.name) + ' (' + escapeHtml(i.label) + ')</li>').join('') + '</ul>';
  let failed = false;
  for (const audience of ['buyer', 'merchant']) {
    try {
    const sent = notice + ':' + audience;
    if (await redisCommand(['GET', sent])) continue;
    await sendEmail({ to: audience === 'buyer' ? order.buyer.email : (process.env.ORDER_NOTIFICATION_EMAIL || 'payment@nxtlvl-research.com'),
      subject: state + ' — ' + order.id, html: summary + items + authorization + contact + (audience === 'merchant'
        ? '<p>Buyer: ' + escapeHtml(order.buyer.name) + ' · ' + escapeHtml(order.buyer.email) + '<br>Phone: ' + escapeHtml(order.buyer.phone || '') +
          '<br>Fulfillment: ' + escapeHtml(order.mode) + (order.mode === 'pickup' ? '' : '<br>Order address: ' +
            escapeHtml([order.buyer.address, order.buyer.unit, order.buyer.city, order.buyer.state, order.buyer.zip].filter(Boolean).join(', '))) +
          '<br>Merchant reference: ' + escapeHtml(order.merchantReference) + '</p><p>Confirm eligibility and current GMS reporting before fulfillment. Check GMS reporting for returns and reversals.</p>' : ''),
      idempotencyKey: 'gms-' + order.id + '-' + order.status + '-' + audience });
    await redisCommand(['SET', sent, '1', 'EX', String(RECORD_TTL)]);
    } catch (_) { failed = true; }
  }
  if (failed) throw fail('A bank-payment notification is awaiting delivery.', 503);
}
async function safeNotify(order) {
  try { await notifyOrder(order); return true; } catch (_) { return false; }
}
async function schedule(order, mailComplete = false) {
  if (mailComplete && order.submittedAt && Date.now() - order.submittedAt > MONITOR_MS) {
    await redisCommand(['ZREM', key('due'), order.id]); return;
  }
  const delay = !mailComplete || order.status === 'needs_review' ? 15 * 60000 : order.status === 'approved' ? 86400000 : 3600000;
  await redisCommand(['ZADD', key('due'), String(Date.now() + delay), order.id]);
}
async function submit(body, req) {
  if (!await available()) throw fail('Bank payments are currently unavailable.', 503);
  const order = await readOrder(body.orderId);
  checkReceipt(order, body.receipt);
  // A retry can only read the original attempt, even when its result is uncertain.
  if (order.status !== 'awaiting_authorization' || await redisCommand(['GET', key('attempt:' + order.id)])) return publicOrder(order);
  // A prepared authorization must not originate a new debit for a retired product.
  try { assertAvailableProducts(order.items); }
  catch (error) { throw fail(error.message, 409); }
  if (order.expiresAt <= Date.now()) throw fail('The bank-payment session expired. Contact support before paying.', 409);
  if (body.authorization?.accepted !== true || body.authorization.version !== (order.authorizationVersion || AUTH_VERSION)) throw fail('Read and accept the one-time ACH authorization.');
  const bank = validateBank(body.bank);
  if (order.checkoutMode === 'direct') {
    if (!await publicAvailable() || order.consentVersion !== POLICY_VERSION) {
      throw fail('Direct bank checkout is not available for this order.', 403);
    }
    assertDirectEligibleItems(order.items);
  } else {
    const approval = await readApplication(order.approvalReference);
    assertApproved(approval, { itemDigest: order.itemDigest, totalCents: order.totalCents, mode: order.mode }, order.buyer);
    if (approval.orderId !== order.id) throw fail('The reviewed order has changed. Contact support before paying.', 403);
    if (!researchEnabled() || await redisCommand(['GET', 'nxt:research:v1:route:' + order.approvalReference]) !== 'gms-ach') {
      throw fail('The research approval is not available for this bank payment.', 403);
    }
  }
  const original = JSON.stringify(order);
  order.status = 'submitting'; order.submittedAt = Date.now(); order.authorization = authorizationEvidence(order, bank, req);
  const claimed = Number(await redisCommand(['EVAL', CLAIM_SUBMISSION, '3', key('attempt:' + order.id), key('order:' + order.id), key('due'),
    original, order.merchantReference, JSON.stringify(order), String(RECORD_TTL), String(Date.now()), order.id]));
  if (claimed !== 1) {
    const current = await readOrder(order.id);
    if (!current) throw fail('Bank payment requires review. Contact support before retrying.', 409);
    return publicOrder(current);
  }
  try {
    const result = validateTransaction(await gms('InstantResponseACH', { name: bank.accountHolder, bank_route: bank.routingNumber,
      bank_acct: bank.accountNumber, account_type: bank.accountType, trans_type: 'D', amount: amount(order.totalCents),
      address: bank.address, city: bank.city, state: bank.state, zip: bank.zip, transaction_id: order.merchantReference }), order);
    order.providerId = result.providerId;
    // The supplied plugin accepts only Pending on initial submission. Other replies are held for review.
    order.status = result.status === 'pending' || result.status === 'failed' || result.status === 'declined' ? result.status : 'needs_review';
    if (order.status === 'needs_review') order.reviewHold = 'unexpected_initial_state';
    order.lastCheckedAt = Date.now();
  } catch (_) { order.status = 'needs_review'; order.reviewHold = 'unconfirmed_submission'; }
  // If this write fails, the permanent attempt claim still prevents another debit.
  await saveOrder(order);
  const delivered = await safeNotify(order);
  await schedule(order, delivered);
  return publicOrder(order);
}
async function reconcileOrder(id, force = false) {
  let order = await readOrder(id);
  if (!order || order.status === 'awaiting_authorization') return order;
  if (order.status === 'submitting' && Date.now() - order.submittedAt < 90000) return order;
  if (!force && order.providerId && Date.now() - (order.lastCheckedAt || 0) < 30000) return order;
  const token = crypto.randomUUID(), lock = key('sync-lock:' + id);
  // Outlive the function's 60-second execution budget so a stale worker cannot
  // overwrite another worker's newer result after a short lease expires.
  if (await redisCommand(['SET', lock, token, 'NX', 'PX', '120000']) !== 'OK') return order;
  try {
    order = await readOrder(id);
    if (!order) return null;
    if (order.status === 'submitting') { order.status = 'needs_review'; order.reviewHold = 'unconfirmed_submission'; }
    if (order.providerId) {
      try {
        const result = validateTransaction(await gms('InstantTransactionResponseByID', { id: order.providerId, type: 'ACH' }), order);
        // A terminal failure or approval must not silently regress to Pending.
        if ((['approved', 'declined', 'failed'].includes(order.status) && result.status === 'pending') ||
          (['declined', 'failed'].includes(order.status) && result.status === 'approved')) order.reviewHold = 'unexpected_state_transition';
        if (result.status === 'needs_review') order.reviewHold = 'unrecognized_provider_state';
        // A later apparently successful reply cannot erase an earlier integrity warning.
        order.lastProviderStatus = result.status;
        order.status = order.reviewHold ? 'needs_review' : result.status;
        order.lastCheckedAt = Date.now();
        delete order.lastCheckFailedAt;
      } catch (error) {
        order.lastCheckFailedAt = Date.now();
        if (error.integrityFailure) { order.reviewHold = 'provider_response_mismatch'; order.status = 'needs_review'; }
      }
    }
    await saveOrder(order);
    const delivered = await safeNotify(order);
    await schedule(order, delivered);
    return order;
  } finally { await redisCommand(['EVAL', RELEASE_LOCK, '1', lock, token]).catch(() => {}); }
}
async function receiptStatus(body) {
  if (!configured()) throw fail('Bank payment status is temporarily unavailable.', 503);
  const order = await readOrder(body.orderId);
  checkReceipt(order, body.receipt);
  const current = await reconcileOrder(order.id);
  return publicOrder(current || order);
}
async function reconcileDue({ limit = 12 } = {}) {
  if (!configured()) throw fail('Bank payments are not configured.', 503);
  const ids = await redisCommand(['ZRANGEBYSCORE', key('due'), '-inf', String(Date.now()), 'LIMIT', '0', String(Math.min(24, Math.max(1, limit)))]);
  let processed = 0, failed = 0;
  const pending = [...(ids || [])];
  const started = Date.now();
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (pending.length && Date.now() - started < 35000) {
      const id = pending.shift();
      try {
        const order = await reconcileOrder(id, true);
        if (!order) await redisCommand(['ZREM', key('due'), id]);
        processed++;
      } catch (_) { failed++; }
    }
  }));
  return { processed, failed, remaining: Number(await redisCommand(['ZCOUNT', key('due'), '-inf', String(Date.now())])) };
}
async function verifyLedger() {
  if (!configured()) throw fail('Bank payments are not configured.', 503);
  // Private, nonpayment readiness probe: exercise the exact claim script and
  // sorted-set permissions without an order, customer, bank account or GMS call.
  const prefix = key('health:' + crypto.randomUUID() + ':');
  const keys = [prefix + 'attempt', prefix + 'order', prefix + 'due'];
  const before = JSON.stringify({ status: 'probe_ready' });
  const after = JSON.stringify({ status: 'probe_claimed' });
  try {
    await redisCommand(['SET', keys[1], before, 'EX', '60']);
    const command = ['EVAL', CLAIM_SUBMISSION, '3', ...keys, before, 'probe', after, '60', String(Date.now()), 'probe'];
    const first = Number(await redisCommand(command));
    const duplicate = Number(await redisCommand(command));
    const saved = await redisCommand(['GET', keys[1]]);
    const queued = await redisCommand(['ZRANGEBYSCORE', keys[2], '-inf', '+inf']);
    if (first !== 1 || duplicate !== 0 || saved !== after || !Array.isArray(queued) || queued.length !== 1 || queued[0] !== 'probe') {
      throw fail('Bank ledger readiness check failed.', 503);
    }
    return { ledger: 'ok', atomicClaim: true, duplicateBlocked: true, queue: true };
  } finally { await redisCommand(['DEL', ...keys]); }
}
function validCronAuthorization(header) {
  const secret = process.env.CRON_SECRET;
  if (typeof secret !== 'string' || secret.length < 32 || typeof header !== 'string') return false;
  const expected = Buffer.from('Bearer ' + secret), provided = Buffer.from(header);
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}
async function rateLimit(req, action) {
  const ip = String(req?.headers?.['x-forwarded-for'] || req?.headers?.['x-real-ip'] || 'unknown').split(',')[0].trim();
  const bucket = Math.floor(Date.now() / 60000), rateKey = key('rate:' + digest(ip) + ':' + action + ':' + bucket);
  const count = Number(await redisCommand(['INCR', rateKey]));
  await redisCommand(['EXPIRE', rateKey, '120']);
  if (count > (action === 'status' ? 30 : 10)) throw fail('Too many bank-payment requests. Please wait a minute and check the existing payment.', 429);
}

module.exports = { AUTH_VERSION, RECORD_TTL, CLAIM_SUBMISSION, PREFIX, key, configured, available, publicAvailable, assertDirectEligibleItems, reviewCheckout, prepare, submit,
  receiptStatus, reconcileDue, reconcileOrder, verifyLedger, validCronAuthorization, rateLimit, validateBank, parseTransaction,
  validateTransaction, readOrder, authorizationText, publicOrder, notifyOrder, fail };

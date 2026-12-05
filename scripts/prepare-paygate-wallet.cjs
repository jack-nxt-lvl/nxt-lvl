'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const { getAddress, ZeroAddress } = require('ethers');
const { payoutConfiguration } = require('../lib/paygate');
const { registrationUrl } = require('../lib/paygate-receipt');
const { redisCommand } = require('../lib/payment-ledger');
const { key, readApplication, assertApproved, hash, enabled } = require('../lib/research-access');
const { normalizeOrder, cleanCustomer } = require('../lib/direct-payment');
const { priceForEmail } = require('../lib/email-offer');

// An operator may prepare a receiving wallet after processor and purchaser
// review. This operation never creates or returns a buyer payment link.
async function prepare(reference, proof, io = { readApplication, redisCommand, fetch }) {
  const config = payoutConfiguration();
  if (!enabled() || !config) throw new Error('Active research commerce and PayGate configuration are required.');
  if (!/^[a-z0-9_-]{2,64}$/.test(proof?.providerId || '') ||
      typeof proof.catalogApproval !== 'string' || proof.catalogApproval.trim().length < 15) {
    throw new Error('Record the eligible provider ID and its approval for this catalog.');
  }
  const order = await io.readApplication(reference);
  if (!order || order.reference !== reference || !order.review?.productEligibility || !order.viewLinkDigest ||
      order.checkoutLinkDigest || !order.orderId) throw new Error('A separately reviewed PayGate order is required.');
  const priced = normalizeOrder(order.items, order.fulfillment);
  const customer = cleanCustomer(order.customer, priced.mode);
  const final = await priceForEmail(priced, customer.email, order.promoCode);
  assertApproved(order, final, customer);
  if ((final.offerVersion || null) !== (order.offerVersion || null) ||
      (order.paygatePayout && order.paygatePayout.address !== config.address)) throw new Error('The approved order or wallet has changed.');

  const save = async (before, after) => {
    const changed = await io.redisCommand(['EVAL', `-- PAYGATE_PREPARE_WALLET
local current = redis.call('GET', KEYS[1])
if current == ARGV[2] then return 1 end
if current ~= ARGV[1] then return 0 end
local time = redis.call('TIME')
if tonumber(time[1])*1000 + math.floor(tonumber(time[2])/1000) >= tonumber(ARGV[3]) then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1`, '1', key(reference), before, JSON.stringify(after), String(order.expiresAt)]);
    if (changed !== 1) throw new Error('The order changed or expired. Inspect the current review before retrying.');
  };
  let session = order.paygateSession;
  if (!session) {
    const before = JSON.stringify(order);
    const nonce = crypto.randomBytes(32).toString('hex');
    session = { providerId: proof.providerId, catalogApproval: proof.catalogApproval.trim(),
      orderId: order.orderId, customerDigest: order.customerDigest, itemDigest: order.itemDigest,
      totalCents: order.totalCents, fulfillment: order.fulfillment, expiresAt: order.expiresAt,
      payoutAddress: config.address, apiOrigin: config.origin, nonce, nonceDigest: hash(nonce) };
    order.paygatePayout ||= { chainId: 137, address: config.address };
    order.paygateSession = session;
    await save(before, order);
  }
  if (session.providerId !== proof.providerId || session.catalogApproval !== proof.catalogApproval.trim() ||
      session.payoutAddress !== config.address || session.apiOrigin !== config.origin ||
      ['orderId','customerDigest','itemDigest','totalCents','fulfillment','expiresAt'].some(field => session[field] !== order[field])) {
    throw new Error('The reserved provider or payout destination differs from this configuration.');
  }
  if (session.receivingAddress && session.encryptedAddress) return;
  const url = registrationUrl(config, reference, session.nonce);
  const response = await io.fetch(url, {
    headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('PayGate registration is unavailable. Retrying uses the same reserved callback.');
  const data = await response.json();
  if (data.callback_url !== url.searchParams.get('callback') ||
      typeof data.address_in !== 'string' || data.address_in.length < 16 || data.address_in.length > 2048) {
    throw new Error('PayGate returned an unexpected registration.');
  }
  const receivingAddress = getAddress(data.polygon_address_in);
  if (receivingAddress === ZeroAddress || receivingAddress === session.payoutAddress) throw new Error('Invalid order receiving wallet.');
  const before = JSON.stringify(order);
  session.receivingAddress = receivingAddress;
  session.encryptedAddress = data.address_in;
  delete session.nonce;
  await save(before, order);
}

if (require.main === module) {
  const [reference, proofFile] = process.argv.slice(2);
  Promise.resolve().then(() => prepare(reference, JSON.parse(fs.readFileSync(proofFile, 'utf8'))))
    .then(() => console.log('Order wallet prepared. Card checkout has not been opened.'))
    .catch(() => { console.error('Wallet preparation did not finish. Check the private review, configuration and provider status before retrying.'); process.exitCode = 1; });
}
module.exports = { prepare };

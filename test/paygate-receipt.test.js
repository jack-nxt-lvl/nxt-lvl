'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { cleanCustomer, customerDigest, normalizeOrder } = require('../lib/direct-payment');
const { POLICY_VERSION } = require('../lib/research-access');
const { registrationUrl, verifiedNotice, matchReceipt } = require('../lib/paygate-receipt');
const { recordNotice } = require('../api/paygate-receipt');
const { prepare } = require('../scripts/prepare-paygate-wallet.cjs');

const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const config = { origin: 'https://api-example.paygate.to', address: '0x' + '1'.repeat(40) };
const receiving = '0x' + '2'.repeat(40);
const ref = 'RR-' + '3'.repeat(32);
const proof = { providerId: 'mock', catalogApproval: 'Fictional processor approval for this mock test.' };

function fixture() {
  const items = [{ key: 'bac-water-10ml::0', qty: 1 }];
  const order = normalizeOrder(items, 'shipping');
  const customer = cleanCustomer({ name:'Example Lab', email:'lab@example.invalid', phone:'2025550100',
    address:'100 Example Rd', city:'Miami', state:'FL', zip:'33101' }, 'shipping');
  return { reference: ref, orderId: 'NXT-MOCK', status:'approved', policyVersion: POLICY_VERSION,
    expiresAt: Date.now() + 60000, viewLinkDigest:'a'.repeat(64), items, customer,
    customerDigest:customerDigest(customer), itemDigest:order.itemDigest, totalCents:order.totalCents,
    fulfillment:order.mode, review: { productEligibility:'Fictional product eligibility review.' } };
}

function noticePath(callback) {
  const url = new URL(callback);
  for (const [name, value] of Object.entries({
    address_in: receiving, coin:'polygon_usdt', txid_in:'0x'+'4'.repeat(64), txid_out:'0x'+'5'.repeat(64),
    value_coin:'10.50', value_forwarded_coin:'10.10', address_out:JSON.stringify({[config.address]:'1.0000'})
  })) url.searchParams.set(name, value);
  return url.pathname + url.search;
}

function sign(path) {
  const signature = crypto.sign('RSA-SHA256', Buffer.from('https://www.nxtlvl-research.com' + path), keys.privateKey);
  return { 'x-paygate-key-id':'v1', 'x-paygate-signature':signature.toString('base64') };
}

test('private preparation retries the same order wallet, records final receipts once, and never fulfills from a crypto amount', async t => {
  t.mock.method(global, 'fetch', () => assert.fail('unexpected network access'));
  process.env.RESEARCH_COMMERCE_ENABLED = 'true';
  process.env.PAYGATE_API_ORIGIN = config.origin;
  process.env.PAYGATE_POLYGON_PAYOUT_ADDRESS = config.address;
  let order = fixture();
  const calls = [];
  const io = {
    readApplication: async () => structuredClone(order),
    redisCommand: async ([cmd, script, count, key, before, after]) => {
      assert.equal(cmd, 'EVAL');
      if (before !== JSON.stringify(order)) return 0;
      order = JSON.parse(after);
      return 1;
    },
    fetch: async (url, options) => {
      assert.equal(url.origin, config.origin);
      assert.equal(url.pathname, '/control/wallet.php');
      assert.equal(options.redirect, 'error');
      const callback = url.searchParams.get('callback');
      calls.push(callback);
      if (calls.length === 1) throw Error('mock timeout after provider received request');
      return Response.json({ callback_url:callback, address_in:'encrypted-wallet-test-value', polygon_address_in:receiving });
    }
  };
  await assert.rejects(prepare(ref, {}, io));
  assert.equal(calls.length, 0);
  await assert.rejects(prepare(ref, proof, io), /mock timeout/);
  await prepare(ref, proof, io);
  await prepare(ref, proof, io);
  assert.deepEqual(calls, [calls[0], calls[0]]);
  assert.equal(order.paygateSession.nonce, undefined);
  assert.equal(order.paygateSession.totalCents, order.totalCents);
  assert.equal(order.checkoutLinkDigest, undefined);

  const path = noticePath(calls[0]);
  const headers = sign(path);
  const notice = verifiedNotice(path, headers, keys.publicKey);
  assert.throws(() => verifiedNotice(path, headers), /receipt/);
  assert.throws(() => verifiedNotice(path.replace('10.50','10.51'), headers, keys.publicKey), /receipt/);
  assert.throws(() => verifiedNotice(path, { ...headers, 'x-paygate-key-id':'unknown' }, keys.publicKey), /receipt/);
  const duplicateParam = path + '&value_coin=10.50';
  assert.throws(() => verifiedNotice(duplicateParam, sign(duplicateParam), keys.publicKey), /receipt/);
  for (const updates of [{reference:'RR-'+'8'.repeat(32)}, {nonceDigest:'9'.repeat(64)}, {receivingAddress:config.address}, {payouts:new Map()}]) {
    assert.throws(() => matchReceipt({...notice,...updates},order), /receipt/);
  }
  assert.equal(matchReceipt({...notice,pending:true},order), null);
  const receipts = new Map();
  const store = async ([cmd,key,value,nx]) => {
    if (cmd === 'GET') return receipts.get(key);
    assert.equal(nx,'NX');
    if (receipts.has(key)) return null;
    receipts.set(key,value);
    return 'OK';
  };
  await Promise.all([recordNotice(notice, io.readApplication, store),recordNotice(notice, io.readApplication, store)]);
  assert.equal(receipts.size,1);
  const receipt = JSON.parse([...receipts.values()][0]);
  assert.equal(receipt.disposition,'needs_reconciliation');
  assert.equal(receipt.coin,'polygon_usdt');
  assert.equal(order.status,'approved');
  await assert.rejects(recordNotice({...notice,forwarded:'11.00'},io.readApplication,store), {httpStatus:409});
  for (const change of [{status:'revoked'}, {expiresAt:Date.now()-1}, {totalCents:order.totalCents+1}]) {
    await assert.rejects(prepare(ref,proof,{...io,readApplication:async()=>({...order,...change})}));
  }
  assert.equal(calls.length,2);
});

test('the provider wallet registration uses a fixed merchant callback and rejects other upstreams', () => {
  const nonce = 'a'.repeat(64);
  const url = registrationUrl(config, ref, nonce);
  assert.equal(url.searchParams.get('callback'), 'https://www.nxtlvl-research.com/api/paygate-receipt?review='+ref+'&receipt='+nonce);
  assert.throws(() => registrationUrl({...config, origin:'https://example.invalid'},ref,nonce));
  assert.throws(() => registrationUrl(config,ref,'short'));
});

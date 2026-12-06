'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const file = path.join(__dirname, '../lib/gms-ach.js');
const source = fs.readFileSync(file, 'utf8');
const accessFile = path.join(__dirname, '../lib/research-access.js');
const accessSource = fs.readFileSync(accessFile, 'utf8');
const native = createRequire(file);
const { customerDigest, assertAvailableProducts, normalizeOrder, cleanCustomer } = native('./direct-payment');
const { escapeHtml } = native('./email');

const id = 'NXT-TESTORDER-ABC123';
const reference = 'RR-' + 'b'.repeat(32);
const approvalCode = 'a'.repeat(64);
const buyer = { name: 'Example Lab Buyer', email: 'buyer@lab.example', phone: '5555550100',
  address: '100 Laboratory Street', city: 'Miami', state: 'FL', zip: '33101' };
const order = { mode: 'shipping', totalCents: 10200, itemDigest: 'server-catalog-digest',
  normalizedItems: [{ productId: 'bpc157-10', quantity: 1, name: 'Example reference material', label: '1 vial' }], shippingCents: 1200 };
const prepareBody = { items: [{ key: 'example::0', qty: 1 }], fulfillment: 'shipping', customer: buyer,
  confirmedTotalCents: 10200, researchApprovalCode: approvalCode,
  researchConsent: { attestation: true, policyVersion: 'test-research-consent' } };
const bank = { accountHolder: 'Example Lab Buyer', routingNumber: '021000021',
  accountNumber: '00000123456789012', confirmAccountNumber: '00000123456789012', accountType: 'C',
  address: '100 Laboratory Street', city: 'Miami', state: 'FL', zip: '33101' };
const request = { headers: { 'x-forwarded-for': '203.0.113.7', 'user-agent': 'GMS unit-test browser' } };

function transactionXml({ state = 'Pending', providerId = 'GMS-TEST-001', merchantReference = '1234567890',
  amount = '102.00', reason = 'Provider detail is deliberately not public' } = {}) {
  return '<?xml version="1.0" encoding="utf-8"?>' +
    '<OneTimeTransaction xmlns="https://soap.gms-operations.com/">' +
    '<transaction_id>' + providerId + '</transaction_id><reference_id>' + merchantReference + '</reference_id>' +
    '<transaction_amount>' + amount + '</transaction_amount><transaction_state>' + state + '</transaction_state>' +
    '<transaction_type>ACH</transaction_type><state_reason>' + reason + '</state_reason></OneTimeTransaction>';
}

function fixture({ normalize = () => ({ ...order }), clean = () => ({ ...buyer }) } = {}) {
  const cache = new Map(), sorted = new Map(), commands = [], requests = [], emails = [];
  const state = { ledger: true, ping: 'PONG', originationState: 'Pending', pollState: 'Pending',
    providerId: 'GMS-TEST-001', overrideReference: null, overrideAmount: null, failOrigination: null,
    failPoll: null, failRedis: null, failEmail: false, onOrigination: null, rawResponse: null };
  const env = { VERCEL_ENV: 'production', GMS_API_ID: 'test-api-id', GMS_ID: 'TST',
    GMS_API_KEY: 'test-api-secret-never-public', GMS_ACH_ENABLED: 'true',
    CRYPTO_QUOTE_SECRET: 'test-only-quote-secret-'.repeat(3), RESEARCH_COMMERCE_ENABLED: 'true',
    RESEND_API_KEY: 'test-email-secret', CRON_SECRET: 'test-cron-secret-'.repeat(3) };
  const zset = k => { if (!sorted.has(k)) sorted.set(k, new Map()); return sorted.get(k); };
  const score = value => value === '-inf' ? -Infinity : value === '+inf' ? Infinity : Number(value);
  async function redis(command) {
    commands.push(command);
    if (state.failRedis?.(command)) throw new Error('Simulated ledger outage');
    const [cmd, k, v, ...args] = command;
    if (cmd === 'PING') return state.ping;
    if (cmd === 'GET') return cache.get(k) ?? null;
    if (cmd === 'SET') {
      if (args.includes('NX') && cache.has(k)) return null;
      cache.set(k, v); return 'OK';
    }
    if (cmd === 'DEL') {
      let removed = 0;
      for (const target of command.slice(1)) {
        if (cache.has(target) || sorted.has(target)) removed++;
        cache.delete(target); sorted.delete(target);
      }
      return removed;
    }
    if (cmd === 'EXPIRE') return 1;
    if (cmd === 'INCR') { const next = Number(cache.get(k) || 0) + 1; cache.set(k, next); return next; }
    if (cmd === 'ZADD') { zset(k).set(args[0], Number(v)); return 1; }
    if (cmd === 'ZREM') return zset(k).delete(v) ? 1 : 0;
    if (cmd === 'ZCOUNT') return [...zset(k).values()].filter(n => n >= score(v) && n <= score(args[0])).length;
    if (cmd === 'ZRANGEBYSCORE') {
      const matches = [...zset(k)].filter(([, n]) => n >= score(v) && n <= score(args[0]))
        .sort((a, b) => a[1] - b[1]).map(([member]) => member);
      return args[1] === 'LIMIT' ? matches.slice(Number(args[2]), Number(args[2]) + Number(args[3])) : matches;
    }
    if (cmd === 'EVAL') {
      const count = Number(v), keys = args.slice(0, count), values = args.slice(count);
      if (k.includes('GMS_CLAIM_SUBMISSION_V1')) {
        // Emulate the documented atomic claim as one synchronous operation.
        if (cache.has(keys[0])) return 0;
        if (cache.get(keys[1]) !== values[0]) return -1;
        cache.set(keys[0], values[1]); cache.set(keys[1], values[2]);
        zset(keys[2]).set(values[5], Number(values[4])); return 1;
      }
      if (k.includes('GMS_RELEASE_LOCK_V1')) {
        return cache.get(keys[0]) === values[0] && cache.delete(keys[0]) ? 1 : 0;
      }
    }
    throw new Error('Unexpected mock Redis command: ' + cmd);
  }
  const ledger = { redisCommand: redis, ledgerConfigured: () => state.ledger };
  const accessModule = { exports: {} };
  new Function('module', 'require', 'process', accessSource)(accessModule,
    name => name === './payment-ledger' ? ledger : name === './direct-payment' ? { customerDigest, normalizeOrder: normalize, cleanCustomer: () => ({ ...buyer }) } :
      name === './email-offer' ? { priceForEmail: async value => value } : native(name), { env });
  const access = accessModule.exports;
  const approved = { reference, orderId: id, status: 'approved', policyVersion: access.POLICY_VERSION,
    expiresAt: Date.now() + 3600000, customerDigest: customerDigest(buyer), itemDigest: order.itemDigest,
    totalCents: order.totalCents, fulfillment: order.mode };
  cache.set(access.PREFIX + 'code:' + access.hash(approvalCode), reference);
  cache.set(access.key(reference), JSON.stringify(approved));
  const deps = { './payment-ledger': ledger, './research-access': access,
    './direct-payment': { normalizeOrder: normalize, cleanCustomer: clean, assertAvailableProducts, randomOrderId: () => id },
    './crypto-checkout-access': { POLICY_VERSION: 'test-research-consent' },
    './email-offer': { priceForEmail: async value => value },
    './email': { escapeHtml, sendEmail: async message => {
      if (state.failEmail === true || (typeof state.failEmail === 'function' && state.failEmail(message))) {
        throw new Error('Simulated email outage');
      }
      emails.push(message); return { id: 'email-' + emails.length };
    } } };
  const fetch = async (url, options) => {
    const endpoint = new URL(url).pathname.split('/').pop();
    assert.ok(['InstantResponseACH', 'InstantTransactionResponseByID'].includes(endpoint), 'Unexpected provider operation');
    assert.equal(new URL(url).origin, 'https://soap.gms-operations.com');
    const payload = Object.fromEntries(new URLSearchParams(options.body));
    requests.push({ endpoint, options, payload });
    if (endpoint === 'InstantResponseACH') {
      if (state.onOrigination) await state.onOrigination();
      if (state.failOrigination) throw state.failOrigination;
    } else if (state.failPoll) throw state.failPoll;
    const saved = JSON.parse(cache.get('nxt:gms:{production}:order:' + id));
    return new Response(state.rawResponse ?? transactionXml({
      state: endpoint === 'InstantResponseACH' ? state.originationState : state.pollState,
      providerId: state.providerId,
      merchantReference: state.overrideReference ?? saved.merchantReference,
      amount: state.overrideAmount ?? '102.00',
      reason: 'Do not expose ' + bank.accountNumber + ' or ' + env.GMS_API_KEY
    }), { status: 200, headers: { 'content-type': 'text/xml; charset=utf-8' } });
  };
  const mod = { exports: {} };
  new Function('module', 'require', 'fetch', 'process', source)(mod, name => deps[name] || native(name), fetch, { env });
  const ach = mod.exports;
  const submission = receipt => ({ action: 'submit', orderId: receipt.orderId, receipt: receipt.receipt,
    bank: { ...bank }, authorization: { accepted: true, version: ach.AUTH_VERSION } });
  return { ach, access, env, state, cache, sorted, commands, requests, emails, submission,
    saved: () => JSON.parse(cache.get(ach.key('order:' + id))),
    setSaved: value => cache.set(ach.key('order:' + id), JSON.stringify(value)),
    alterApproval: changes => cache.set(access.key(reference), JSON.stringify({ ...approved, ...changes })) };
}

test('GMS fails closed without the production secrets, active switches, TLS, and responding ledger', async () => {
  const f = fixture();
  assert.equal(await f.ach.available(), true);
  for (const name of ['GMS_API_ID', 'GMS_ID', 'GMS_API_KEY', 'CRYPTO_QUOTE_SECRET', 'GMS_ACH_ENABLED',
    'RESEARCH_COMMERCE_ENABLED', 'RESEND_API_KEY', 'CRON_SECRET']) {
    const value = f.env[name]; delete f.env[name];
    assert.equal(await f.ach.available(), false, name);
    await assert.rejects(f.ach.prepare(prepareBody));
    f.env[name] = value;
  }
  const cronSecret = f.env.CRON_SECRET; f.env.CRON_SECRET = 'too-short';
  assert.equal(await f.ach.available(), false); f.env.CRON_SECRET = cronSecret;
  for (const environment of ['preview', 'development']) {
    f.env.VERCEL_ENV = environment; assert.equal(f.ach.configured(), false);
  }
  f.env.VERCEL_ENV = 'production'; f.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  assert.equal(f.ach.configured(), false); delete f.env.NODE_TLS_REJECT_UNAUTHORIZED;
  f.state.ledger = false; assert.equal(await f.ach.available(), false); f.state.ledger = true;
  f.state.ping = 'not-ready'; assert.equal(await f.ach.available(), false);
  assert.equal(f.requests.length, 0);
});

test('a retired new cart returns HTTP400 before approval lookup, order writes, or provider calls', async () => {
  const apiFile = path.join(__dirname, '../api/gms-ach.js');
  const apiSource = fs.readFileSync(apiFile, 'utf8');
  const apiRequire = createRequire(apiFile);
  for (const productId of ['semaglutide', 'tirzepatide', 'retatrutide-10', 'retatrutide-20']) {
    const f = fixture({ normalize: normalizeOrder });
    const mod = { exports: {} };
    new Function('module', 'require', apiSource)(mod,
      name => name === '../lib/gms-ach' ? f.ach : apiRequire(name));
    const res = { statusCode: 0, body: null,
      setHeader() {}, status(value) { this.statusCode = value; return this; },
      end(value) { this.body = JSON.parse(value); return this; } };
    await mod.exports({ method: 'POST', headers: { ...request.headers,
      origin: 'https://www.nxtlvl-research.com', 'content-type': 'application/json' },
      body: { ...prepareBody, action: 'prepare', items: [{ key: `${productId}::0`, qty: 1 }] } }, res);
    assert.equal(res.statusCode, 400, productId);
    assert.match(res.body.error, /invalid product/);
    assert.doesNotMatch(res.body.error, /uncertain/i);
    assert.equal(f.commands.some(([operation, key]) => operation === 'GET' && key.startsWith(f.access.PREFIX)), false);
    assert.equal(f.commands.some(([operation]) => ['SET', 'EVAL'].includes(operation)), false);
    assert.equal(f.cache.has(f.ach.key('order:' + id)), false);
    assert.equal(f.requests.length, 0);
    assert.equal(f.emails.length, 0);
  }
});

test('submission requires approval for this exact order and the authorization version actually displayed', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  assert.equal(f.saved().authorizationVersion, receipt.authorization.version);
  f.alterApproval({ orderId: 'NXT-DIFFERENT-ABC123' });
  await assert.rejects(f.ach.submit(f.submission(receipt), request), error => error.httpStatus === 403);
  assert.equal(f.requests.length, 0); assert.equal(f.cache.has(f.ach.key('attempt:' + id)), false);
  f.alterApproval({ orderId: id });
  const displayedVersion = 'gms-previously-displayed-version';
  f.setSaved({ ...f.saved(), authorizationVersion: displayedVersion });
  await assert.rejects(f.ach.submit(f.submission(receipt), request), /authorization/);
  assert.equal(f.requests.length, 0);
  const result = await f.ach.submit({ ...f.submission(receipt), authorization: { accepted: true, version: displayedVersion } }, request);
  assert.equal(result.status, 'pending');
  assert.equal(f.saved().authorization.version, displayedVersion);
  assert.equal(result.authorization.version, displayedVersion);
});

test('prepare binds the server total and independent approval to the distinct GMS payment route', async () => {
  const f = fixture();
  for (const update of [{ researchConsent: {} }, { confirmedTotalCents: 1 }, { researchApprovalCode: 'f'.repeat(64) }]) {
    await assert.rejects(f.ach.prepare({ ...prepareBody, ...update }));
  }
  f.cache.set(f.access.PREFIX + 'route:' + reference, 'ach');
  await assert.rejects(f.ach.prepare(prepareBody), /different payment route/);
  f.cache.delete(f.access.PREFIX + 'route:' + reference);
  const [first, second] = await Promise.all([f.ach.prepare(prepareBody), f.ach.prepare(prepareBody)]);
  assert.equal(first.receipt, second.receipt);
  assert.equal(f.cache.get(f.access.PREFIX + 'route:' + reference), 'gms-ach');
  assert.equal(first.totalCents, 10200); assert.equal(first.status, 'awaiting_authorization');
  assert.match(first.authorization.text, /\$102\.00 USD/);
  assert.match(first.authorization.text, /one-time debit entry/);
  assert.match(f.saved().merchantReference, /^\d{10}$/);
  assert.equal(f.requests.length, 0, 'Preparing a form must not contact GMS');
});

test('private links load only the exact approved order and replay cannot start a second debit', async () => {
  const f = fixture();
  const token = 'd'.repeat(64);
  const checkoutLink = reference + '.' + token;
  const body = { checkoutLink, researchConsent: prepareBody.researchConsent, confirmedTotalCents: order.totalCents };
  const linkApproval = { checkoutLinkDigest: f.access.hash(token), customer: buyer, items: prepareBody.items };
  for (const changes of [{ status: 'pending' }, { status: 'revoked' }, { expiresAt: Date.now() - 1 }]) {
    f.alterApproval({ ...linkApproval, ...changes });
    await assert.rejects(f.ach.reviewCheckout(body), /invalid or has expired/);
  }
  for (const changes of [{ itemDigest: 'changed' }, { customerDigest: 'changed' }, { totalCents: 1 }]) {
    f.alterApproval({ ...linkApproval, ...changes });
    await assert.rejects(f.ach.prepare(body), /differ from the reviewed request/);
  }
  f.alterApproval(linkApproval);
  await assert.rejects(f.ach.reviewCheckout({ checkoutLink: reference + '.' + 'e'.repeat(64) }), /invalid or has expired/);
  await assert.rejects(f.ach.prepare(prepareBody), /private checkout link/);
  await assert.rejects(f.ach.prepare({ ...body, confirmedTotalCents: 1 }), /order total changed/);
  await assert.rejects(f.ach.prepare({ ...body, researchConsent: {} }), /Accept the research-use/);
  const summary = await f.ach.reviewCheckout(body);
  assert.equal(summary.orderId, id);
  assert.equal(summary.totalCents, order.totalCents);
  assert.deepEqual(Object.keys(summary).sort(), ['discountCents', 'items', 'mode', 'orderId', 'shippingCents', 'totalCents']);
  assert.equal(f.requests.length, 0);
  assert.equal(f.cache.has(f.ach.key('order:' + id)), false);

  const [first, second] = await Promise.all([f.ach.prepare(body), f.ach.prepare(body)]);
  assert.equal(first.receipt, second.receipt);
  assert.equal(first.orderId, id);
  assert.equal(f.requests.length, 0);
  await Promise.all([f.ach.submit(f.submission(first), request), f.ach.submit(f.submission(second), request)]);
  assert.equal(f.requests.filter(call => call.endpoint === 'InstantResponseACH').length, 1);
  assert.equal((await f.ach.prepare(body)).status, 'pending');
});

test('consent, bank validation, expiry, and revoked approval are checked before a debit claim', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  for (const authorization of [{ accepted: false, version: f.ach.AUTH_VERSION }, { accepted: true, version: 'old' }]) {
    await assert.rejects(f.ach.submit({ ...f.submission(receipt), authorization }, request), /authorization/);
  }
  const invalid = [
    { routingNumber: 21000021 }, { routingNumber: '000000000' }, { routingNumber: '021000022' },
    { accountNumber: 12345 }, { accountNumber: '00' }, { accountNumber: '0'.repeat(8) },
    { accountNumber: '1'.repeat(18) }, { confirmAccountNumber: 'different' }, { accountType: 'CCD' },
    { accountHolder: 'A' }, { address: '' }, { city: '' }, { state: 'XX' }, { zip: '331' }
  ];
  for (const change of invalid) await assert.rejects(f.ach.submit({ ...f.submission(receipt), bank: { ...bank, ...change } }, request));
  f.alterApproval({ status: 'revoked' });
  await assert.rejects(f.ach.submit(f.submission(receipt), request), /approval/);
  f.alterApproval({ expiresAt: Date.now() - 1 });
  await assert.rejects(f.ach.submit(f.submission(receipt), request), /approval/);
  f.alterApproval({ expiresAt: Date.now() + 60000 });
  f.setSaved({ ...f.saved(), expiresAt: Date.now() - 1 });
  await assert.rejects(f.ach.submit(f.submission(receipt), request), /expired/);
  assert.equal(f.cache.has(f.ach.key('attempt:' + id)), false);
  assert.equal(f.requests.length, 0);
});

test('a submitted debit uses trusted totals and preserves leading zeros without persisting banking secrets', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  const result = await f.ach.submit({ ...f.submission(receipt), amount: '0.01', confirmedTotalCents: 1 }, request);
  assert.equal(result.status, 'pending'); assert.equal(result.totalCents, 10200);
  assert.equal(result.paid, undefined); assert.equal(result.receipt, undefined);
  assert.equal(f.requests.length, 1);
  const sent = f.requests[0];
  assert.equal(sent.endpoint, 'InstantResponseACH'); assert.equal(sent.options.redirect, 'error');
  assert.equal(sent.options.method, 'POST');
  assert.equal(sent.payload.amount, '102.00'); assert.equal(sent.payload.trans_type, 'D');
  assert.equal(sent.payload.bank_route, bank.routingNumber); assert.equal(sent.payload.bank_acct, bank.accountNumber);
  assert.equal(sent.payload.account_type, 'C'); assert.equal(sent.payload.api_key, f.env.GMS_API_KEY);
  assert.equal(sent.payload.transaction_id, f.saved().merchantReference);
  const saved = f.saved();
  assert.equal(saved.authorization.accepted, true); assert.equal(saved.authorization.totalCents, 10200);
  assert.equal(saved.authorization.ip, '203.0.113.7');
  assert.match(saved.authorization.bankFingerprint, /^[a-f0-9]{64}$/);
  assert.match(saved.authorization.textHash, /^[a-f0-9]{64}$/);
  assert.equal(saved.authorization.accountMask, '••••9012');
  assert.ok(Number.isFinite(Date.parse(saved.authorization.acceptedAt)));
  assert.equal(f.emails.length, 2);
  assert.match(f.emails[0].html, /one-time debit entry/);
  assert.match(f.emails[0].html, /not a settlement confirmation/);
  const durableAndPublic = JSON.stringify([...f.cache]) + JSON.stringify(result) + JSON.stringify(f.emails);
  for (const secret of [bank.routingNumber, bank.accountNumber, f.env.GMS_API_KEY, f.env.CRYPTO_QUOTE_SECRET]) {
    assert.equal(durableAndPublic.includes(secret), false, 'Raw banking details or secrets must not escape the request');
  }
});

test('simultaneous and repeated submit requests originate at most one bank debit', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  f.state.onOrigination = async () => { entered(); await gate; };
  const first = f.ach.submit(f.submission(receipt), request);
  await started;
  const second = await f.ach.submit(f.submission(receipt), request);
  assert.equal(second.status, 'submitting'); assert.equal(f.requests.length, 1);
  release(); assert.equal((await first).status, 'pending');
  assert.equal((await f.ach.submit(f.submission(receipt), request)).status, 'pending');
  assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
  assert.equal(f.cache.get(f.ach.key('attempt:' + id)), f.saved().merchantReference);
});

test('a previously prepared authorization cannot originate a debit for a retired product', async () => {
  for (const productId of ['semaglutide', 'tirzepatide', 'retatrutide-10', 'retatrutide-20']) {
    const f = fixture(), receipt = await f.ach.prepare(prepareBody);
    f.setSaved({ ...f.saved(), items: [{ ...order.normalizedItems[0], productId }] });
    await assert.rejects(f.ach.submit(f.submission(receipt), request), error =>
      error.httpStatus === 409 && /no longer available/.test(error.message));
    assert.equal(f.requests.length, 0); assert.equal(f.emails.length, 0);
    assert.equal(f.cache.has(f.ach.key('attempt:' + id)), false);
    assert.equal((await f.ach.receiptStatus(receipt)).status, 'awaiting_authorization');

    // An existing durable attempt remains readable; retirement must never cause a new submission.
    f.cache.set(f.ach.key('attempt:' + id), f.saved().merchantReference);
    assert.equal((await f.ach.submit(f.submission(receipt), request)).status, 'awaiting_authorization');
    assert.equal(f.requests.length, 0);
  }
});

test('retired items do not block receipts or reconciliation of a payment already submitted', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  await f.ach.submit(f.submission(receipt), request);
  f.setSaved({ ...f.saved(), items: [{ ...order.normalizedItems[0], productId: 'semaglutide' }] });
  assert.equal((await f.ach.submit(f.submission(receipt), request)).status, 'pending');
  assert.equal((await f.ach.receiptStatus(receipt)).status, 'pending');
  f.state.pollState = 'Approved';
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'approved');
  assert.equal((await f.ach.receiptStatus(receipt)).status, 'approved');
  assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
});

test('an ambiguous timeout enters review and can never be automatically resubmitted', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  f.state.failOrigination = new DOMException('Simulated provider timeout', 'TimeoutError');
  const result = await f.ach.submit(f.submission(receipt), request);
  assert.equal(result.status, 'needs_review'); assert.equal(result.providerReference, undefined);
  f.state.failOrigination = null;
  assert.equal((await f.ach.submit(f.submission(receipt), request)).status, 'needs_review');
  assert.equal((await f.ach.receiptStatus(receipt)).status, 'needs_review');
  assert.equal(f.requests.length, 1);
  assert.ok(f.cache.has(f.ach.key('attempt:' + id)));
});

test('a ledger failure after provider submission does not permit another debit', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  f.state.failRedis = command => command[0] === 'SET' && command[1] === f.ach.key('order:' + id) &&
    String(command[2]).includes('"providerId"');
  await assert.rejects(f.ach.submit(f.submission(receipt), request), /ledger outage/);
  assert.equal(f.requests.length, 1); assert.equal(f.saved().status, 'submitting');
  f.state.failRedis = null;
  assert.equal((await f.ach.submit(f.submission(receipt), request)).status, 'submitting');
  f.setSaved({ ...f.saved(), submittedAt: Date.now() - 100000 });
  assert.equal((await f.ach.receiptStatus(receipt)).status, 'needs_review');
  assert.equal(f.requests.length, 1);
});

test('unmatched amounts, references, malformed XML and unexpected initial states never become paid', async () => {
  const cases = [
    state => { state.overrideAmount = '101.99'; },
    state => { state.overrideReference = '9999999999'; },
    state => { state.rawResponse = '<html>upstream error</html>'; },
    state => { state.originationState = 'Approved'; },
    state => { state.originationState = 'Undocumented'; }
  ];
  for (const change of cases) {
    const f = fixture(), receipt = await f.ach.prepare(prepareBody); change(f.state);
    const result = await f.ach.submit(f.submission(receipt), request);
    assert.equal(result.status, 'needs_review'); assert.equal(result.paid, undefined);
    await f.ach.submit(f.submission(receipt), request);
    assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
  }
});

test('known initial declines are recorded without retrying or exposing raw provider errors', async () => {
  for (const [providerState, expected] of [['Declined', 'declined'], ['Error', 'failed']]) {
    const f = fixture(), receipt = await f.ach.prepare(prepareBody); f.state.originationState = providerState;
    const result = await f.ach.submit(f.submission(receipt), request);
    assert.equal(result.status, expected); assert.equal(result.state_reason, undefined);
    await f.ach.submit(f.submission(receipt), request);
    assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
  }
});

test('receipt access is private and remains available when new ACH payments are disabled', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  await f.ach.submit(f.submission(receipt), request);
  for (const badReceipt of [undefined, 'f'.repeat(64), 'a'.repeat(63), {}, 123]) {
    await assert.rejects(f.ach.receiptStatus({ orderId: id, receipt: badReceipt }), e => e.httpStatus === 404);
  }
  await assert.rejects(f.ach.receiptStatus({ ...receipt, orderId: 'NXT-UNKNOWN-ABC123' }), e => e.httpStatus === 404);
  f.env.GMS_ACH_ENABLED = 'false'; f.env.RESEARCH_COMMERCE_ENABLED = 'false';
  assert.equal(await f.ach.available(), false);
  assert.equal((await f.ach.receiptStatus(receipt)).status, 'pending');
  assert.equal(f.requests.length, 1);
});

test('status polling binds provider identity and can detect later failure after approval', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  await f.ach.submit(f.submission(receipt), request);
  f.state.pollState = 'Approved';
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'approved');
  const poll = f.requests.at(-1);
  assert.equal(poll.endpoint, 'InstantTransactionResponseByID');
  assert.equal(poll.payload.id, 'GMS-TEST-001'); assert.equal(poll.payload.type, 'ACH');
  assert.equal(f.emails.length, 4);
  assert.match(f.emails[2].html, /fulfillment remains subject to review/);
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'approved');
  assert.equal(f.emails.length, 4, 'Repeated states must not resend notices');
  f.state.pollState = 'Declined';
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'declined');
  assert.equal(f.emails.length, 6);
  f.state.pollState = 'Approved';
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'needs_review', 'A terminal failure cannot silently turn into approval');
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'needs_review', 'Repeated approval must not clear the review hold');
  assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
});

test('mismatched status responses create a persistent hold even if later polling returns approval', async () => {
  for (const change of [state => { state.providerId = 'OTHER-PAYMENT'; },
    state => { state.overrideReference = '9999999999'; }, state => { state.overrideAmount = '1.00'; }]) {
    const f = fixture(), receipt = await f.ach.prepare(prepareBody);
    await f.ach.submit(f.submission(receipt), request); f.state.pollState = 'Approved'; change(f.state);
    const reconciled = await f.ach.reconcileOrder(id, true);
    assert.equal(reconciled.status, 'needs_review'); assert.ok(reconciled.lastCheckFailedAt);
    assert.ok(reconciled.reviewHold);
    f.state.providerId = 'GMS-TEST-001'; f.state.overrideReference = null; f.state.overrideAmount = null;
    assert.equal((await f.ach.reconcileOrder(id, true)).status, 'needs_review');
    assert.equal((await f.ach.receiptStatus(receipt)).status, 'needs_review');
    assert.equal(f.emails.length, 4, 'A later response must not send an approval notice while review is required');
    assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
  }
});

test('unknown states, terminal regressions and unexpected initial approval require persistent manual review', async () => {
  for (const scenario of ['unknown', 'regression', 'initial-approval']) {
    const f = fixture(), receipt = await f.ach.prepare(prepareBody);
    if (scenario === 'initial-approval') f.state.originationState = 'Approved';
    await f.ach.submit(f.submission(receipt), request);
    if (scenario === 'regression') {
      f.state.pollState = 'Approved';
      assert.equal((await f.ach.reconcileOrder(id, true)).status, 'approved');
    }
    if (scenario !== 'initial-approval') {
      f.state.pollState = scenario === 'unknown' ? 'Undocumented' : 'Pending';
      assert.equal((await f.ach.reconcileOrder(id, true)).status, 'needs_review');
    }
    f.state.pollState = 'Approved';
    assert.equal((await f.ach.reconcileOrder(id, true)).status, 'needs_review', scenario);
    assert.equal((await f.ach.receiptStatus(receipt)).status, 'needs_review', scenario);
    assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
  }
});

test('a transient status transport error preserves the last verified state without making a review hold', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  await f.ach.submit(f.submission(receipt), request);
  f.state.pollState = 'Approved';
  assert.equal((await f.ach.reconcileOrder(id, true)).status, 'approved');
  f.state.failPoll = new DOMException('Simulated status timeout', 'TimeoutError');
  const stale = await f.ach.reconcileOrder(id, true);
  assert.equal(stale.status, 'approved'); assert.ok(stale.lastCheckFailedAt);
  assert.equal(stale.reviewHold, undefined);
  assert.equal((await f.ach.receiptStatus(receipt)).statusCheckUnavailable, true);
  f.state.failPoll = null;
  const recovered = await f.ach.reconcileOrder(id, true);
  assert.equal(recovered.status, 'approved'); assert.equal(recovered.lastCheckFailedAt, undefined);
  assert.equal(f.emails.length, 4, 'Recovering transport must not repeat the approval notice');
});

test('email recovery and due reconciliation never re-originate an accepted payment', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  f.state.failEmail = true; await f.ach.submit(f.submission(receipt), request);
  assert.equal(f.emails.length, 0);
  f.state.failEmail = false; f.state.pollState = 'Approved';
  f.sorted.get(f.ach.key('due')).set(id, Date.now() - 1);
  const summary = await f.ach.reconcileDue();
  assert.equal(summary.processed, 1); assert.equal(summary.failed, 0); assert.equal(summary.remaining, 0);
  assert.equal(f.emails.length, 2);
  assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
});

test('a buyer email failure does not suppress the merchant notice and retries only the missing delivery', async () => {
  const f = fixture(), receipt = await f.ach.prepare(prepareBody);
  f.state.failEmail = message => message.to === buyer.email;
  assert.equal((await f.ach.submit(f.submission(receipt), request)).status, 'pending');
  assert.equal(f.emails.length, 1); assert.equal(f.emails[0].to, 'payment@nxtlvl-research.com');
  assert.equal(f.cache.has(f.ach.key('notice:' + id + ':pending:buyer')), false);
  assert.equal(f.cache.get(f.ach.key('notice:' + id + ':pending:merchant')), '1');
  f.state.failEmail = false;
  f.sorted.get(f.ach.key('due')).set(id, Date.now() - 1);
  assert.equal((await f.ach.reconcileDue()).processed, 1);
  assert.equal(f.emails.length, 2); assert.equal(f.emails[1].to, buyer.email);
  assert.equal(f.emails[1].idempotencyKey, 'gms-' + id + '-pending-buyer');
  assert.equal(f.requests.filter(r => r.endpoint === 'InstantResponseACH').length, 1);
});

test('XML parsing rejects external entities, duplicate identity fields and non-cent amounts', () => {
  const f = fixture();
  assert.equal(f.ach.parseTransaction(transactionXml({ amount: '102.0000' })).totalCents, 10200);
  const invalid = [
    '<!DOCTYPE OneTimeTransaction [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + transactionXml().replace(/^<\?xml[^>]*>/, ''),
    transactionXml({ amount: '102.001' }), transactionXml({ amount: '1e2' }),
    transactionXml().replace('</OneTimeTransaction>', '<transaction_id>SECOND</transaction_id></OneTimeTransaction>'),
    transactionXml().replace('</OneTimeTransaction>', ''), transactionXml({ merchantReference: 'abc' }),
    '<OneTimeTransaction>' + 'a'.repeat(65537) + '</OneTimeTransaction>'
  ];
  for (const xml of invalid) assert.throws(() => f.ach.parseTransaction(xml), /reconciliation/);
});

test('cron authorization and action-specific rate limits fail closed', async () => {
  const f = fixture();
  assert.equal(f.ach.validCronAuthorization('Bearer ' + f.env.CRON_SECRET), true);
  for (const header of [undefined, '', f.env.CRON_SECRET, 'Bearer wrong', 'Bearer ' + f.env.CRON_SECRET + 'x']) {
    assert.equal(f.ach.validCronAuthorization(header), false);
  }
  f.env.CRON_SECRET = 'short'; assert.equal(f.ach.validCronAuthorization('Bearer short'), false);
  for (let i = 0; i < 10; i++) await f.ach.rateLimit(request, 'submit');
  await assert.rejects(f.ach.rateLimit(request, 'submit'), e => e.httpStatus === 429);
  for (let i = 0; i < 30; i++) await f.ach.rateLimit(request, 'status');
  await assert.rejects(f.ach.rateLimit(request, 'status'), e => e.httpStatus === 429);
  assert.equal(f.requests.length, 0);
});

test('private ledger readiness checks the payment claim and duplicate guard without payments and cleans up its probe', async () => {
  const f = fixture(), originalCache = [...f.cache];
  const readiness = await f.ach.verifyLedger();
  assert.deepEqual(readiness, { ledger: 'ok', atomicClaim: true, duplicateBlocked: true, queue: true });
  const claims = f.commands.filter(command => command[0] === 'EVAL');
  assert.equal(claims.length, 2); assert.equal(claims[0][1], f.ach.CLAIM_SUBMISSION);
  assert.deepEqual(claims[0], claims[1], 'The same claim must be tested twice to detect duplicate submissions');
  const keys = claims[0].slice(3, 6);
  for (const key of keys) assert.ok(key.startsWith(f.ach.key('health:')), 'The probe must use an isolated namespace');
  assert.deepEqual(f.commands.at(-1), ['DEL', ...keys]);
  assert.deepEqual([...f.cache], originalCache); assert.equal(f.sorted.size, 0);
  assert.equal(f.requests.length, 0); assert.equal(f.emails.length, 0);

  f.state.failRedis = command => command[0] === 'ZRANGEBYSCORE';
  await assert.rejects(f.ach.verifyLedger(), /ledger outage/);
  assert.deepEqual([...f.cache], originalCache); assert.equal(f.sorted.size, 0);
  assert.equal(f.requests.length, 0); assert.equal(f.emails.length, 0);
});

test('direct ACH preparation works for explicitly enabled materials without purchaser application', async () => {
  const f = fixture();
  f.env.GMS_DIRECT_CHECKOUT_ENABLED = 'true';
  f.env.GMS_DIRECT_PRODUCT_IDS = 'bpc157-10';
  const direct = { ...prepareBody };
  delete direct.researchApprovalCode;
  assert.equal(await f.ach.publicAvailable(), true);
  const receipt = await f.ach.prepare(direct);
  assert.equal(receipt.orderId, id);
  assert.equal(receipt.status, 'awaiting_authorization');
  assert.equal(f.saved().checkoutMode, 'direct');
  assert.equal(f.saved().approvalReference, undefined);
  assert.equal(f.requests.length, 0);
  assert.match(receipt.authorization.text, /one-time debit entry/);
  await assert.rejects(f.ach.prepare({ ...direct, confirmedTotalCents: 999 }), /order total changed/);
  f.env.GMS_DIRECT_PRODUCT_IDS = 'some-other-product';
  await assert.rejects(f.ach.prepare(direct), error => error.httpStatus === 403);
  await assert.rejects(f.ach.submit(f.submission(receipt), request), error => error.httpStatus === 403);
  f.env.GMS_DIRECT_PRODUCT_IDS = 'bpc157-10';
  const result = await f.ach.submit(f.submission(receipt), request);
  assert.equal(result.status, 'pending');
  assert.equal(f.requests.filter(request => request.endpoint === 'InstantResponseACH').length, 1);
  await f.ach.submit(f.submission(receipt), request);
  assert.equal(f.requests.filter(request => request.endpoint === 'InstantResponseACH').length, 1);
});

test('direct ACH pickup skips the shipping address and still validates the bank billing address', async () => {
  const f = fixture({ normalize: normalizeOrder, clean: cleanCustomer });
  f.env.GMS_DIRECT_CHECKOUT_ENABLED = 'true';
  f.env.GMS_DIRECT_PRODUCT_IDS = 'bac-water-10ml';
  const { name, email, phone } = buyer;
  const receipt = await f.ach.prepare({
    items:[{ key:'bac-water-10ml::0', qty:1 }], fulfillment:'pickup', customer:{ name, email, phone },
    confirmedTotalCents:900, researchConsent:prepareBody.researchConsent
  });
  assert.equal(receipt.totalCents, 900);
  assert.equal(f.saved().shippingCents, 0);
  assert.equal(f.saved().mode, 'pickup');
  assert.equal(f.saved().buyer.address, '');
  const submission = f.submission(receipt);
  await assert.rejects(f.ach.submit({ ...submission, bank:{ ...bank, address:'' } }, request), /billing address/);
  assert.equal(f.requests.length, 0);
  f.state.overrideAmount = '9.00';
  assert.equal((await f.ach.submit(submission, request)).status, 'pending');
  assert.equal(f.requests.length, 1);
  for (const email of f.emails) assert.match(email.html, /Free local pickup/);
  assert.equal(f.emails.length, 2);
});

test('direct ACH is not public without explicit merchant eligibility configuration', async () => {
  const f = fixture();
  assert.equal(await f.ach.publicAvailable(), false);
  f.env.GMS_DIRECT_CHECKOUT_ENABLED = 'true';
  assert.equal(await f.ach.publicAvailable(), false);
  f.env.GMS_DIRECT_PRODUCT_IDS = 'bpc157-10';
  assert.equal(await f.ach.publicAvailable(), true);
  const direct = { ...prepareBody };
  delete direct.researchApprovalCode;
  delete f.env.GMS_DIRECT_CHECKOUT_ENABLED;
  await assert.rejects(f.ach.prepare(direct), /unavailable/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.VERCEL_ENV = 'preview';
process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.test';
process.env.UPSTASH_REDIS_REST_TOKEN = 'fixture';
process.env.RESEND_API_KEY = 'fixture';
process.env.FLYT_CHECKOUT_ENABLED = 'true';
process.env.FLYT_API_KEY = 'flyt_sk_test_fixture_not_a_real_credential';
process.env.FLYT_WEBHOOK_SECRET = 'flyt_whsec_fixture_not_a_real_credential';

const flyt = require('../lib/flyt');
const create = require('../api/create-flyt-payment');
const webhook = require('../api/flyt-webhook');
const config = require('../api/card-payment-link-config');
const { POLICY_VERSION } = require('../lib/crypto-checkout-access');

const STAGING = 'https://flyt-vendor-app-staging.fly.dev';
const buyer = { name:'Research Buyer', email:'buyer@example.com', phone:'5555550100',
  address:'100 Laboratory Street', unit:'', city:'Miami', state:'fl', zip:'33137' };
const body = (changes = {}) => ({ items:[{ key:'bpc157-10::0', qty:1 }], fulfillment:'shipping', customer:buyer,
  researchConsent:{ attestation:true, policyVersion:POLICY_VERSION }, confirmedTotalCents:6700, ...changes });

function response() {
  return { code:200, headers:{}, status(code) { this.code = code; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    end(value) { this.body = value; return this; },
    json() { return JSON.parse(this.body); } };
}

async function withServices(run, { flytReply } = {}) {
  const original = global.fetch;
  const state = { values:new Map(), emails:[], flyt:[] };
  global.fetch = async (url, options) => {
    if (url === process.env.UPSTASH_REDIS_REST_URL) {
      const [command, key, value, ...rest] = JSON.parse(options.body);
      let result = null;
      if (command === 'GET') result = state.values.get(key) || null;
      else if (command === 'SET') {
        if (rest.includes('NX') && state.values.has(key)) result = null;
        else if (rest.includes('XX') && !state.values.has(key)) result = null;
        else { state.values.set(key, value); result = 'OK'; }
      } else if (command === 'EVAL') {
        if (key.includes("'INCR'")) result = 1;
        else {
          const [leaseKey, owner] = rest;
          if (state.values.get(leaseKey) !== owner) result = 0;
          else if (key.includes("redis.call('DEL'")) { state.values.delete(leaseKey); result = 1; }
          else { state.values.set(leaseKey, 'DONE'); result = 1; }
        }
      } else throw new Error(`Unexpected ledger operation ${command}`);
      return { ok:true, json:async () => ({ result }) };
    }
    if (url === `${STAGING}/api/v1/payments`) {
      const sent = { headers:options.headers, body:JSON.parse(options.body) };
      state.flyt.push(sent);
      const reply = flytReply ? flytReply(sent) : null;
      if (reply) return reply;
      const amount = sent.body.amount || sent.body.items.reduce((t, l) => t + Number(l.unit_price) * l.quantity, 0).toFixed(2);
      return { ok:true, status:201, json:async () => ({ id:'pay_fixture_1', object:'payment', status:'pending', amount,
        currency:'USD', order_id:sent.body.order_id, checkout_url:`${STAGING}/pay/pay_fixture_1`, livemode:false }) };
    }
    assert.equal(url, 'https://api.resend.com/emails');
    state.emails.push(JSON.parse(options.body));
    return { ok:true, json:async () => ({ id:'email' }) };
  };
  try { return await run(state); } finally { global.fetch = original; }
}

async function startPayment(requestBody = body()) {
  const res = response();
  await create({ method:'POST', body:requestBody, headers:{ origin:'https://www.nxtlvl-research.com' } }, res);
  return res;
}

function signed(event, secret = process.env.FLYT_WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)) {
  const raw = Buffer.from(JSON.stringify(event));
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  return { method:'POST', body:raw, headers:{ 'flyt-signature':`t=${timestamp},v1=${signature}` } };
}
const paidEvent = (orderId, changes = {}, type = 'payment.paid') => ({ id:'evt_1', type, created_at:new Date().toISOString(),
  data:{ payment:{ id:'pay_fixture_1', object:'payment', status:'paid', order_id:orderId, amount:'67.00', currency:'USD',
    livemode:false, paid_at:'2026-12-06T10:00:00.000Z', ...changes } } });
async function deliver(event, secret) { const res = response(); await webhook(signed(event, secret), res); return res; }

test('Flyt checkout is off unless switched on with a matching key and signing secret', () => {
  assert.equal(flyt.flytConfigured(), true);
  assert.equal(flyt.flytBase(), STAGING);
  process.env.FLYT_CHECKOUT_ENABLED = 'false';
  assert.equal(flyt.flytConfigured(), false);
  process.env.FLYT_CHECKOUT_ENABLED = 'true';
  process.env.VERCEL_ENV = 'production';
  assert.equal(flyt.flytConfigured(), false, 'a test key never serves the production site');
  process.env.FLYT_API_KEY = 'flyt_sk_live_fixture';
  assert.equal(flyt.flytConfigured(), true);
  assert.equal(flyt.flytBase(), 'https://pay.flyt-tech.com');
  process.env.FLYT_API_KEY = 'flyt_sk_test_fixture_not_a_real_credential';
  process.env.VERCEL_ENV = 'preview';
  const saved = process.env.FLYT_WEBHOOK_SECRET; delete process.env.FLYT_WEBHOOK_SECRET;
  assert.equal(flyt.flytConfigured(), false);
  process.env.FLYT_WEBHOOK_SECRET = saved;
});

test('item lines go to Flyt when they add up; a discount sends one amount', () => {
  const priced = { normalizedItems:[{ name:'BPC-157 10mg', label:'1 Vial', quantity:2, unitCents:5500 }], shippingCents:1200, totalCents:12200, discountCents:0 };
  assert.deepEqual(flyt.paymentLines(priced).items, [
    { name:'BPC-157 10mg — 1 Vial', quantity:2, unit_price:'55.00' }, { name:'Shipping', quantity:1, unit_price:'12.00' }]);
  const discounted = flyt.paymentLines({ ...priced, discountCents:1100, totalCents:11100 });
  assert.equal(discounted.items, undefined);
  assert.equal(discounted.amount, '111.00');
  assert.ok(discounted.description.length <= 200);
});

test('totals outside Flyt’s $15 to $1,500 per payment are refused with a way out', () => {
  assert.throws(() => flyt.assertAmountInRange(1499), /at least \$15\.00.*another payment method/);
  assert.doesNotThrow(() => flyt.assertAmountInRange(1500));
  assert.doesNotThrow(() => flyt.assertAmountInRange(150000));
  assert.throws(() => flyt.assertAmountInRange(150001), /up to \$1,500\.00.*another payment method/);
});

test('signatures: valid, wrong secret and stale timestamps', () => {
  const raw = Buffer.from('{"a":1}'), now = 1_800_000_000;
  const sig = crypto.createHmac('sha256', 's').update(`${now}.${raw}`).digest('hex');
  assert.equal(flyt.verifySignature(raw, `t=${now},v1=${sig}`, 's', now), true);
  assert.equal(flyt.verifySignature(raw, `t=${now},v1=${sig}`, 'other', now), false);
  assert.equal(flyt.verifySignature(raw, `t=${now},v1=${sig}`, 's', now + 301), false);
  assert.equal(flyt.verifySignature(raw, '', 's', now), false);
});

test('the config endpoint offers card checkout with its Flyt address only when configured', async () => {
  await withServices(async () => {
    const res = response(); await config({ method:'GET' }, res);
    assert.equal(res.json().flytAvailable, true);
    assert.equal(res.json().flytBase, STAGING);
    process.env.FLYT_CHECKOUT_ENABLED = 'false';
    const off = response(); await config({ method:'GET' }, off);
    process.env.FLYT_CHECKOUT_ENABLED = 'true';
    assert.equal(off.json().flytAvailable, false);
    assert.equal(off.json().flytBase, null);
  });
});

test('a priced cart creates one Flyt payment and stores the order before the buyer pays', async () => {
  await withServices(async state => {
    const res = await startPayment();
    assert.equal(res.code, 200, res.body);
    const data = res.json();
    assert.match(data.orderId, /^NXT-[A-Z0-9]+-[A-F0-9]{6}$/);
    assert.equal(data.checkoutUrl, `${STAGING}/pay/pay_fixture_1`);
    assert.equal(data.flytBase, STAGING);
    assert.equal(state.flyt.length, 1);
    const sent = state.flyt[0];
    assert.equal(sent.headers.Authorization, `Bearer ${process.env.FLYT_API_KEY}`);
    assert.equal(sent.headers['Idempotency-Key'], `nxt-${data.orderId}`);
    assert.equal(sent.body.currency, 'USD');
    assert.equal(sent.body.order_id, data.orderId);
    assert.equal(sent.body.order_type, 'shipped');
    assert.deepEqual(sent.body.items.map(l => l.unit_price), ['55.00', '12.00']);
    assert.match(sent.body.return_url, /^https:\/\/www\.nxtlvl-research\.com\/\?flyt_payment=complete&order_id=NXT-/);
    const stored = JSON.parse(state.values.get(`nxt:flyt:v1:order:${data.orderId}`));
    assert.equal(stored.status, 'awaiting_payment');
    assert.equal(stored.paymentId, 'pay_fixture_1');
    assert.equal(stored.totalCents, 6700);
    assert.equal(stored.buyer.state, 'FL');
  });
});

test('local pickup never starts a Flyt shipped payment or records a pending card order', async () => {
  await withServices(async state => {
    const { name, email, phone } = buyer;
    const res = await startPayment(body({ fulfillment:'pickup', customer:{ name, email, phone }, confirmedTotalCents:5500 }));
    assert.equal(res.code, 400);
    assert.match(res.json().error, /another payment method for local pickup/i);
    assert.equal(state.flyt.length, 0);
    assert.equal(state.values.size, 0);
  });
});

test('an order is refused before Flyt is called when terms, total or range are wrong', async () => {
  await withServices(async state => {
    const noConsent = await startPayment(body({ researchConsent:{ attestation:false, policyVersion:POLICY_VERSION } }));
    assert.equal(noConsent.code, 400); assert.match(noConsent.json().error, /terms/);
    const changed = await startPayment(body({ confirmedTotalCents:6600 }));
    assert.equal(changed.code, 409);
    const large = await startPayment(body({ items:[{ key:'bpc157-10::0', qty:20 }, { key:'bpc157-10::0', qty:10 }], confirmedTotalCents:165000 }));
    assert.equal(large.code, 400); assert.match(large.json().error, /\$1,500\.00/);
    const badZip = await startPayment(body({ customer:{ ...buyer, zip:'ABC' } }));
    assert.equal(badZip.code, 400);
    assert.equal(state.flyt.length, 0);
  });
});

test('card checkout answers 503 while switched off, and Flyt’s refusal reaches the buyer', async () => {
  await withServices(async () => {
    process.env.FLYT_CHECKOUT_ENABLED = 'false';
    const off = await startPayment();
    process.env.FLYT_CHECKOUT_ENABLED = 'true';
    assert.equal(off.code, 503);
  });
  await withServices(async () => {
    const refused = await startPayment();
    assert.equal(refused.code, 400);
    assert.match(refused.json().error, /amount is above the maximum/);
  }, { flytReply:() => ({ ok:false, status:400, json:async () => ({ error:{ type:'invalid_request_error', param:'amount', message:'amount is above the maximum of 500.00 per payment.' } }) }) });
});

test('an account Flyt refuses shows the buyer a way out, not Flyt’s account message', async () => {
  await withServices(async () => {
    const res = await startPayment();
    assert.equal(res.code, 503);
    assert.match(res.json().error, /temporarily unavailable.*another payment method/);
    assert.doesNotMatch(res.json().error, /Business details/);
  }, { flytReply:() => ({ ok:false, status:403, json:async () => ({ error:{ type:'account_error', code:'kyb_required', message:'This Flyt account cannot create payments until Flyt has approved what it sells. Finish the business details in the Flyt dashboard (Business details)' } }) }) });
});

test('a signed payment.paid marks the order paid and emails merchant and buyer exactly once', async () => {
  await withServices(async state => {
    const { orderId } = (await startPayment()).json();
    const first = await deliver(paidEvent(orderId));
    assert.equal(first.code, 200, first.body);
    const stored = JSON.parse(state.values.get(`nxt:flyt:v1:order:${orderId}`));
    assert.equal(stored.status, 'paid');
    assert.deepEqual(state.emails.map(e => e.to[0]), ['payment@nxtlvl-research.com', 'buyer@example.com']);
    assert.match(state.emails[0].subject, new RegExp(`CARD PAYMENT CONFIRMED \\(Flyt\\) — ${orderId} — \\$67\\.00`));
    assert.match(state.emails[0].html, /tracking number/);
    const again = await deliver(paidEvent(orderId));
    assert.equal(again.code, 200);
    assert.equal(state.emails.length, 2, 'a duplicate delivery sends nothing more');
  });
});

test('a paid event that does not match the order asks the merchant to review instead of confirming', async () => {
  await withServices(async state => {
    const { orderId } = (await startPayment()).json();
    const res = await deliver(paidEvent(orderId, { amount:'15.00' }));
    assert.equal(res.code, 200);
    assert.equal(JSON.parse(state.values.get(`nxt:flyt:v1:order:${orderId}`)).status, 'awaiting_payment');
    assert.equal(state.emails.length, 1);
    assert.match(state.emails[0].subject, /NEEDS REVIEW/);
    const unknown = await deliver(paidEvent('NXT-UNKNOWN-ABCDEF', { id:'pay_other' }));
    assert.equal(unknown.code, 200);
    assert.match(state.emails[1].html, /no such order/);
  });
});

test('refunds tell the merchant; bad signatures and unknown events change nothing', async () => {
  await withServices(async state => {
    const { orderId } = (await startPayment()).json();
    await deliver(paidEvent(orderId));
    const refunded = await deliver(paidEvent(orderId, { status:'refunded', refunded_at:'2026-12-07T10:00:00.000Z' }, 'payment.refunded'));
    assert.equal(refunded.code, 200);
    assert.equal(JSON.parse(state.values.get(`nxt:flyt:v1:order:${orderId}`)).status, 'refunded');
    assert.match(state.emails.at(-1).subject, /REFUNDED/);
    const count = state.emails.length;
    assert.equal((await deliver(paidEvent(orderId), 'flyt_whsec_wrong')).code, 400);
    assert.equal((await deliver(paidEvent(orderId, {}, 'payment.paid_out'))).code, 200);
    const stale = response();
    await webhook(signed(paidEvent(orderId), undefined, Math.floor(Date.now() / 1000) - 600), stale);
    assert.equal(stale.code, 400);
    assert.equal(state.emails.length, count);
  });
});

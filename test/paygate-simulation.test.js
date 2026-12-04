'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture, createCheckout, createMockProvider } = require('../scripts/paygate-simulation/server.cjs');

function setup(provider) {
  const { record, link } = createFixture();
  const checkout = createCheckout(record, provider);
  const request = (action, input = {}) => checkout(action, { link, ...input });
  return { record, link, request };
}

test('order-specific link opens a priced test order without network access', async t => {
  t.mock.method(global, 'fetch', () => assert.fail('No network access allowed'));
  const { request, record } = setup();
  const order = await request('status');
  assert.equal(order.status, 'ready');
  assert.equal(order.orderId, record.orderId);
  assert.equal(order.totalCents, record.totalCents);
  assert.equal(order.items[0].productId, 'bac-water-10ml');
  assert.equal(order.currency, 'USD');
  assert.equal(order.sessionId, undefined);
  assert.equal(order.customer, undefined);
  await assert.rejects(request('start', { terms: false }), /Confirm/);
  const pending = await request('start', { terms: true });
  const result = await request('finish', { sessionId: pending.sessionId, outcome: 'succeeded' });
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(await request('status'), result);
});

test('missing, incorrect and cross-order links fail even when terms are accepted', async () => {
  const { request, link } = setup();
  const { link: different } = createFixture();
  for (const value of ['', null, different, link.split('.')[0] + '.' + different.split('.')[1]]) {
    await assert.rejects(request('start', { link: value, terms: true }), { httpStatus: 403 });
  }
});

test('a buyer declaration cannot turn an unapproved fixture into an approved one', async () => {
  for (const status of ['pending', 'rejected', 'revoked']) {
    const { record, request } = setup();
    record.status = status;
    await assert.rejects(request('start', { terms: true, approved: true }), { httpStatus: 403 });
  }
});

test('expiry and revocation are rechecked between entering checkout and finishing', async () => {
  for (const change of [r => { r.expiresAt = Date.now() - 1; }, r => { r.status = 'revoked'; }]) {
    const { record, request } = setup();
    const pending = await request('start', { terms: true });
    change(record);
    await assert.rejects(request('finish', { sessionId: pending.sessionId, outcome: 'succeeded' }), { httpStatus: 403 });
  }
});

test('changes to the reviewed quantity, total, purchaser or fulfillment block checkout', async () => {
  const changes = [
    r => { r.items[0].qty = 2; }, r => { r.totalCents++; },
    r => { r.customer.email = 'different@example.invalid'; }, r => { r.fulfillment = 'overnight'; }
  ];
  for (const change of changes) {
    const { request, record } = setup();
    change(record);
    await assert.rejects(request('start', { terms: true }), { httpStatus: 403 });
  }
});

test('concurrent starts reuse one session and a completed simulation can never be paid twice', async t => {
  const provider = createMockProvider();
  const openings = t.mock.method(provider, 'open');
  const { request } = setup(provider);
  const [one, two] = await Promise.all([request('start', { terms: true }), request('start', { terms: true })]);
  assert.equal(one.sessionId, two.sessionId);
  assert.equal(openings.mock.callCount(), 1);
  const finish = outcome => request('finish', { sessionId: one.sessionId, outcome });
  await assert.rejects(request('finish', { sessionId: 'other', outcome: 'succeeded' }), { httpStatus: 409 });
  const [paid, duplicate] = await Promise.all([finish('succeeded'), finish('succeeded')]);
  assert.deepEqual(paid, duplicate);
  assert.equal((await finish('declined')).status, 'succeeded');
  assert.deepEqual(await request('start', { terms: true }), paid);
  assert.equal(openings.mock.callCount(), 1);
});

test('a decline is terminal and customer-supplied receipt data cannot mark an order paid', async () => {
  const { request } = setup();
  const pending = await request('start', { terms: true });
  assert.equal((await request('status', { paid: true, amountCents: 1, status: 'succeeded' })).status, 'pending');
  const result = await request('finish', { sessionId: pending.sessionId, outcome: 'declined' });
  assert.equal(result.status, 'declined');
  assert.equal((await request('finish', { sessionId: pending.sessionId, outcome: 'succeeded' })).status, 'declined');
});

test('reconciliation rejects a mismatched reference, amount, currency or provider status', async () => {
  for (const override of [{ orderId: 'other' }, { amountCents: 1 }, { currency: 'EUR' }, { status: 'unknown' }]) {
    const provider = createMockProvider();
    const lookup = provider.lookup;
    provider.lookup = id => ({ ...lookup(id), ...override });
    const { request } = setup(provider);
    await assert.rejects(request('start', { terms: true }), { httpStatus: 409 });
  }
});

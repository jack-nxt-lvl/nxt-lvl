const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/reviewed-order');
const { payoutConfiguration } = require('../lib/paygate');

const address = '0x' + '1'.repeat(40);
const origin = 'https://api-test-012345.paygate.to';
const req = { method: 'GET', headers: {}, query: { connection: '1' } };
function response() {
  return { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
}

test('PayGate status checks only the dedicated provider directory and reports a masked payout destination', async t => {
  process.env.PAYGATE_POLYGON_PAYOUT_ADDRESS = address;
  process.env.PAYGATE_API_ORIGIN = origin;
  const fetch = t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, origin + '/control/provider-status/');
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, 'error');
    return Response.json({ providers: [{ id: 'mock' }] });
  });
  const res = response();
  await handler(req, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { paymentsEnabled: false, payoutNetwork: 'Polygon', payoutWalletEnding: '1111', providerReachable: true });
  assert.equal(fetch.mock.callCount(), 1);
});

test('invalid payout configuration makes no upstream calls and reports a disabled connection', async t => {
  t.mock.method(global, 'fetch', () => assert.fail('A misconfigured endpoint must not be called'));
  for (const [wallet, endpoint] of [
    ['', origin], ['0x' + '0'.repeat(40), origin], ['0x123', origin],
    [address, origin + '.example.com'], [address, 'http://api-test.paygate.to'], [address, origin + '/other']
  ]) {
    process.env.PAYGATE_POLYGON_PAYOUT_ADDRESS = wallet;
    process.env.PAYGATE_API_ORIGIN = endpoint;
    assert.equal(payoutConfiguration(), null);
    const res = response();
    await handler(req, res);
    assert.equal(res.code, 503);
    assert.equal(res.body.paymentsEnabled, false);
    assert.equal(res.body.payoutWalletEnding, null);
  }
});

test('a failed provider check keeps payment processing disabled', async t => {
  process.env.PAYGATE_POLYGON_PAYOUT_ADDRESS = address;
  process.env.PAYGATE_API_ORIGIN = origin;
  t.mock.method(global, 'fetch', async () => new Response('unavailable', { status: 503 }));
  const res = response();
  await handler(req, res);
  assert.equal(res.code, 503);
  assert.equal(res.body.providerReachable, false);
  assert.equal(res.body.paymentsEnabled, false);
});

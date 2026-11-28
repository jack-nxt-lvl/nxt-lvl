'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function fixture(kind = 'checkout') {
  const calls = [], state = { configured: true, error: null };
  const fail = (message, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });
  const ach = { fail, configured: () => state.configured, rateLimit: async (_req, action) => calls.push(['rate', action]),
    validCronAuthorization: header => header === 'Bearer unit-test-cron',
    verifyLedger: async () => { calls.push(['verifyLedger']); if (state.error) throw state.error; return { ledger: 'ok', duplicateBlocked: true }; },
    reconcileDue: async () => { calls.push(['reconcile']); if (state.error) throw state.error; return { processed: 1, failed: 0, remaining: 0 }; } };
  for (const [action, method] of [['prepare', 'prepare'], ['submit', 'submit'], ['status', 'receiptStatus']]) {
    ach[method] = async (body, req) => {
      calls.push([action, body, req]); if (state.error) throw state.error;
      return { orderId: 'NXT-TESTORDER-ABC123', status: 'pending' };
    };
  }
  const direct = {
    applyCors: req => req.headers.origin === 'https://www.nxtlvl-research.com',
    json: (res, code, body) => res.status(code).end(JSON.stringify(body))
  };
  const mod = { exports: {} };
  const filename = kind === 'cron' ? 'gms-ach-reconcile.js' : 'gms-ach.js';
  new Function('module', 'require', fs.readFileSync(path.join(__dirname, '../api/', filename), 'utf8'))(mod,
    name => name === '../lib/gms-ach' ? ach : direct);
  const req = changes => ({ method: 'POST', headers: { origin: 'https://www.nxtlvl-research.com', 'content-type': 'application/json' },
    body: { action: 'prepare' }, ...changes });
  const res = () => ({ code: 200, headers: {}, status(n) { this.code = n; return this; },
    setHeader(k, v) { this.headers[k] = v; return this; }, end(value) { this.body = value ? JSON.parse(value) : null; return this; } });
  return { handler: mod.exports, calls, state, req, res };
}

test('GMS checkout rejects unsupported methods, origins and non-JSON requests before processing', async () => {
  const f = fixture();
  const cases = [
    [f.req({ method: 'GET' }), 405],
    [f.req({ headers: { origin: 'https://attacker.example', 'content-type': 'application/json' } }), 403],
    [f.req({ headers: { origin: 'https://www.nxtlvl-research.com', 'content-type': 'application/x-www-form-urlencoded' } }), 415],
    [f.req({ method: 'OPTIONS', headers: { origin: 'https://attacker.example' } }), 403]
  ];
  for (const [req, expected] of cases) { const res = f.res(); await f.handler(req, res); assert.equal(res.code, expected); }
  assert.equal(f.calls.length, 0);
  const preflight = f.res(); await f.handler(f.req({ method: 'OPTIONS' }), preflight); assert.equal(preflight.code, 204);
});

test('GMS checkout bounds raw request bodies and rejects malformed actions', async () => {
  const f = fixture();
  for (const [body, code] of [['{', 400], ['null', 400], ['[]', 400], [{ action: 'refund' }, 400],
    [{ action: 'prepare', text: 'x'.repeat(17000) }, 413], [Buffer.alloc(17000), 413]]) {
    const res = f.res(); await f.handler(f.req({ body }), res); assert.equal(res.code, code);
  }
  const streamed = f.req({ body: undefined });
  streamed[Symbol.asyncIterator] = async function* () { yield Buffer.alloc(9000); yield Buffer.alloc(9000); };
  const output = f.res(); await f.handler(streamed, output); assert.equal(output.code, 413);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.handler.config, { api: { bodyParser: false } });
});

test('GMS actions are rate limited, use private no-store responses, and retain the submission request for evidence', async () => {
  const f = fixture();
  for (const action of ['prepare', 'submit', 'status']) {
    const req = f.req({ body: JSON.stringify({ action }) }), res = f.res();
    await f.handler(req, res); assert.equal(res.code, 200);
    assert.match(res.headers['Cache-Control'], /no-store/);
    assert.equal(f.calls.at(-2)[0], 'rate'); assert.equal(f.calls.at(-2)[1], action);
    assert.equal(f.calls.at(-1)[0], action);
    if (action === 'submit') assert.equal(f.calls.at(-1)[2], req);
  }
});

test('GMS configuration and server errors do not disclose provider messages or bank data', async () => {
  const f = fixture(); f.state.configured = false;
  const unavailable = f.res(); await f.handler(f.req(), unavailable); assert.equal(unavailable.code, 503);
  assert.equal(f.calls.length, 0);
  f.state.configured = true; f.state.error = new Error('upstream contained SECRET-BANK-ACCOUNT');
  const failed = f.res(); await f.handler(f.req(), failed); assert.equal(failed.code, 503);
  assert.doesNotMatch(JSON.stringify(failed.body), /SECRET-BANK-ACCOUNT/);
  assert.match(failed.body.error, /check the existing payment/);
});

test('scheduled GMS reconciliation requires the exact cron authorization and never accepts a body-triggered debit', async () => {
  const f = fixture('cron');
  for (const [req, code] of [
    [{ method: 'POST', headers: { authorization: 'Bearer unit-test-cron' } }, 405],
    [{ method: 'GET', headers: {} }, 401],
    [{ method: 'GET', headers: { authorization: 'Bearer wrong' } }, 401]
  ]) { const res = f.res(); await f.handler(req, res); assert.equal(res.code, code); }
  assert.equal(f.calls.length, 0);
  const valid = f.res(); await f.handler({ method: 'GET', headers: { authorization: 'Bearer unit-test-cron' } }, valid);
  assert.equal(valid.code, 200); assert.equal(valid.body.processed, 1); assert.deepEqual(f.calls, [['reconcile']]);
  f.state.error = new Error('SECRET-CRON-DATA'); const failed = f.res();
  await f.handler({ method: 'GET', headers: { authorization: 'Bearer unit-test-cron' } }, failed);
  assert.equal(failed.code, 503); assert.doesNotMatch(JSON.stringify(failed.body), /SECRET-CRON-DATA/);
});

test('the ledger readiness query dispatches only after cron authentication and never reconciles payments', async () => {
  const f = fixture('cron');
  for (const [method, authorization, expected] of [
    ['GET', undefined, 401], ['GET', 'Bearer wrong', 401], ['POST', 'Bearer unit-test-cron', 405]
  ]) {
    const res = f.res();
    await f.handler({ method, headers: { authorization }, query: { check: 'ledger' } }, res);
    assert.equal(res.code, expected);
  }
  assert.deepEqual(f.calls, []);
  const req = { method: 'GET', headers: { authorization: 'Bearer unit-test-cron' }, query: { check: 'ledger' } };
  const res = f.res(); await f.handler(req, res);
  assert.equal(res.code, 200); assert.match(res.headers['Cache-Control'], /no-store/);
  assert.deepEqual(res.body, { ledger: 'ok', duplicateBlocked: true });
  assert.deepEqual(f.calls, [['verifyLedger']]);
  f.state.error = new Error('SECRET-LEDGER-DATA');
  const failed = f.res(); await f.handler(req, failed);
  assert.equal(failed.code, 503); assert.doesNotMatch(JSON.stringify(failed.body), /SECRET-LEDGER-DATA/);
  assert.deepEqual(f.calls, [['verifyLedger'], ['verifyLedger']]);
});

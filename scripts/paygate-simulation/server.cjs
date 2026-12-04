'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeOrder, cleanCustomer, customerDigest } = require('../../lib/direct-payment');
const { hash, POLICY_VERSION, verifyReviewedOrder } = require('../../lib/research-access');
const rates = require('../../fulfillment-rates');

const id = bytes => crypto.randomBytes(bytes).toString('hex');
function fail(message, httpStatus = 400) {
  return Object.assign(new Error(message), { httpStatus });
}

// Only this fictional, previously reviewed order exists in the simulator.
function createFixture() {
  const items = [{ key: 'bac-water-10ml::0', qty: 1 }];
  const priced = normalizeOrder(items, 'shipping');
  const customer = cleanCustomer({
    name: 'Example Lab Buyer', email: 'buyer@example.invalid', phone: '2025550100',
    address: '100 Example Street', city: 'Miami', state: 'FL', zip: '33101'
  }, priced.mode);
  const reference = 'RR-' + id(16);
  const token = id(32);
  const record = {
    reference, status: 'approved', orderId: 'TEST-' + id(5).toUpperCase(),
    checkoutLinkDigest: hash(token), expiresAt: Date.now() + 60 * 60 * 1000,
    policyVersion: POLICY_VERSION, customer, customerDigest: customerDigest(customer),
    items, itemDigest: priced.itemDigest, totalCents: priced.totalCents, fulfillment: priced.mode
  };
  return { link: reference + '.' + token, record };
}

// A provider double has its own order data. The browser can choose a test
// outcome, but never supplies the amount, currency, receipt or merchant status.
function createMockProvider() {
  const sessions = new Map();
  return {
    open(orderId, amountCents) {
      const sessionId = id(16);
      sessions.set(sessionId, { orderId, amountCents, currency: 'USD', status: 'pending' });
      return sessionId;
    },
    finish(sessionId, outcome) {
      const session = sessions.get(sessionId);
      if (session.status === 'pending') session.status = outcome;
    },
    lookup(sessionId) { return sessions.get(sessionId); }
  };
}

function createCheckout(record, provider = createMockProvider()) {
  let sessionId;
  return async function checkout(action, input) {
    if (!input || typeof input !== 'object') throw fail('Invalid test request.');
    const parts = typeof input.link === 'string' && /^(RR-[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(input.link);
    if (!parts || parts[1] !== record.reference) throw fail('Open the private simulation link.', 403);
    const { priced } = await verifyReviewedOrder(record, parts[2]);
    if (action === 'start') {
      if (input.terms !== true) throw fail('Confirm the research-use terms to continue.');
      if (!sessionId) sessionId = provider.open(record.orderId, priced.totalCents);
    } else if (action === 'finish') {
      if (!sessionId || input.sessionId !== sessionId) throw fail('This test session is unavailable.', 409);
      if (!['succeeded', 'declined'].includes(input.outcome)) throw fail('Choose a test outcome.');
      provider.finish(sessionId, input.outcome);
    } else if (action !== 'status') throw fail('Unknown test action.', 404);

    let status = 'ready';
    if (sessionId) {
      const result = provider.lookup(sessionId);
      if (!result || result.orderId !== record.orderId || result.amountCents !== priced.totalCents ||
          result.currency !== 'USD' || !['pending', 'succeeded', 'declined'].includes(result.status)) {
        throw fail('The simulated payment could not be matched to this order.', 409);
      }
      status = result.status;
    }
    return {
      orderId: record.orderId, currency: 'USD', totalCents: priced.totalCents, items: priced.normalizedItems,
      shipping: rates.label(priced.mode), shippingCents: priced.shippingCents, status, sessionId
    };
  };
}

function createServer(fixture) {
  const checkout = createCheckout(fixture.record);
  const assets = new Map([
    ['/', ['text/html', path.join(__dirname, 'checkout.htm')]],
    ['/checkout.js', ['text/javascript', path.join(__dirname, 'checkout.js')]],
    ['/approved-checkout.css', ['text/css', path.join(__dirname, '../../approved-checkout.css')]]
  ]);
  return http.createServer(async (req, res) => {
    const hostname = '127.0.0.1:' + req.socket.localPort;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    try {
      if (req.headers.host !== hostname) throw fail('Use the local simulation address.', 403);
      if (req.method === 'GET' && assets.has(req.url)) {
        const [type, file] = assets.get(req.url);
        res.setHeader('Content-Type', type + '; charset=utf-8');
        return res.end(fs.readFileSync(file));
      }
      const route = /^\/mock\/(status|start|finish)$/.exec(req.url);
      if (!route || req.method !== 'POST') throw fail('Unknown test route.', 404);
      if (req.headers.origin !== 'http://' + hostname) throw fail('Local origin required.', 403);
      if (req.headers['content-type'] !== 'application/json') throw fail('Use JSON.', 415);
      const buffers = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1024) throw fail('Request too large.', 413);
        buffers.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(buffers)); } catch { throw fail('Invalid test request.'); }
      const state = await checkout(route[1], input);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(state));
    } catch (error) {
      res.writeHead(error.httpStatus || 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.httpStatus ? error.message : 'Simulation unavailable.' }));
    }
  });
}

if (require.main === module) {
  const fixture = createFixture();
  const server = createServer(fixture);
  server.listen(0, '127.0.0.1', () => {
    console.log('Private simulation link (valid for one hour):');
    console.log('http://127.0.0.1:' + server.address().port + '/#' + fixture.link);
  });
  const expiry = setTimeout(() => server.close(), fixture.record.expiresAt - Date.now());
  expiry.unref();
}
module.exports = { createFixture, createMockProvider, createCheckout, createServer };

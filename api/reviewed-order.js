'use strict';
const { json } = require('../lib/direct-payment');
const { payoutConfiguration, checkoutConnection, providerReachable } = require('../lib/paygate');
const { reviewedOrderSummary } = require('../lib/research-access');

module.exports = async function reviewedOrder(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (['GET', 'HEAD'].includes(req.method) && req.query?.connection === '1') {
    const config = payoutConfiguration();
    const reachable = await providerReachable(config);
    const code = reachable ? 200 : 503;
    // This fixed response is public and contains no buyer or order details.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    return res.status(code).json({ ...checkoutConnection(config), providerReachable: reachable });
  }
  const origin = req.headers.origin;
  if (!['https://www.nxtlvl-research.com', 'https://checkout.nxtlvl-research.com'].includes(origin)) {
    return json(res, 403, { error: 'Open the private link from your approval message.' });
  }
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST to view an order.' });
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    return json(res, 415, { error: 'Use JSON.' });
  }
  const body = req.body;
  if (!body || Object.keys(body).length !== 1 || typeof body.link !== 'string' || body.link.length !== 100) {
    return json(res, 400, { error: 'Open the complete private order link.' });
  }
  try {
    const order = await reviewedOrderSummary(body.link);
    return json(res, 200, order);
  } catch (error) {
    const status = [400, 403, 409].includes(error.httpStatus) ? error.httpStatus : 503;
    return json(res, status, { error: status === 503 ? 'Order review is temporarily unavailable.' : error.message });
  }
};
module.exports.config = { api: { bodyParser: { sizeLimit: '1kb' } } };

'use strict';
const { json } = require('../lib/direct-payment');
const { reviewedOrderSummary } = require('../lib/research-access');

module.exports = async function reviewedOrder(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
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
    return json(res, 200, await reviewedOrderSummary(body.link));
  } catch (error) {
    const status = [400, 403, 409].includes(error.httpStatus) ? error.httpStatus : 503;
    return json(res, status, { error: status === 503 ? 'Order review is temporarily unavailable.' : error.message });
  }
};
module.exports.config = { api: { bodyParser: { sizeLimit: '1kb' } } };

'use strict';
const { applyCors, json } = require('../lib/direct-payment');
const ach = require('../lib/gms-ach');

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(JSON.stringify(req.body)) > 16384) throw ach.fail('Request too large.', 413);
    return req.body;
  }
  const chunks = []; let size = 0;
  if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) chunks.push(Buffer.from(req.body));
  else for await (const data of req) {
    const chunk = Buffer.from(data); size += chunk.length;
    if (size > 16384) throw ach.fail('Request too large.', 413);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  if (raw.length > 16384) throw ach.fail('Request too large.', 413);
  try { return JSON.parse(raw); } catch (_) { throw ach.fail('Invalid JSON.'); }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  if (req.method === 'OPTIONS') return applyCors(req, res) ? res.status(204).end() : json(res, 403, { error: 'Origin not allowed.' });
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'Use POST.' }); }
  if (!applyCors(req, res)) return json(res, 403, { error: 'Origin not allowed.' });
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return json(res, 415, { error: 'Use JSON.' });
  try {
    if (!ach.configured()) return json(res, 503, { error: 'Bank payments are not configured.' });
    const body = await readBody(req);
    if (!body || Array.isArray(body) || !['review', 'prepare', 'submit', 'status'].includes(body.action)) return json(res, 400, { error: 'Invalid bank-payment request.' });
    await ach.rateLimit(req, body.action);
    const actions = { review: ach.reviewCheckout, prepare: ach.prepare, submit: ach.submit, status: ach.receiptStatus };
    const result = await actions[body.action](body, req);
    return json(res, 200, result);
  } catch (error) {
    const code = Number.isInteger(error.httpStatus) ? error.httpStatus : 503;
    // Never print request bodies, bank details, raw provider errors, or secrets.
    return json(res, code, { error: code < 500 ? error.message : 'Bank payment status is uncertain. Keep your order number and check the existing payment before trying again.' });
  }
};
module.exports.config = { api: { bodyParser: false } };

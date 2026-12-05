'use strict';

const { redisCommand } = require('../lib/payment-ledger');
const { readApplication, RECORD_TTL } = require('../lib/research-access');
const { verifiedNotice, matchReceipt } = require('../lib/paygate-receipt');

async function recordNotice(notice, readOrder, command) {
  const order = await readOrder(notice.reference);
  const receipt = matchReceipt(notice, order);
  if (!receipt) return;
  // Repeated delivery acknowledges the same signed transfer once. A conflict
  // leaves the original record intact and requires operator investigation.
  const key = 'nxt:paygate:v1:receipt:' + receipt.incoming;
  const encoded = JSON.stringify(receipt);
  const result = await command(['SET', key, encoded, 'NX', 'EX', String(RECORD_TTL)]);
  if (result !== 'OK' && await command(['GET', key]) !== encoded) {
    throw Object.assign(new Error('Conflicting transfer receipt.'), { httpStatus: 409 });
  }
}

module.exports = async function paygateReceipt(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.method !== 'GET') return res.status(405).end();
  try {
    const notice = verifiedNotice(req.originalUrl || req.url, req.headers);
    await recordNotice(notice, readApplication, redisCommand);
    return res.status(200).end('ok');
  } catch (error) {
    return res.status([403, 409].includes(error.httpStatus) ? error.httpStatus : 503).end();
  }
};

module.exports.recordNotice = recordNotice;

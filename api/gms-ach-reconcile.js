'use strict';
const { json } = require('../lib/direct-payment');
const ach = require('../lib/gms-ach');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return json(res, 405, { error: 'Use GET.' }); }
  if (!ach.validCronAuthorization(req.headers.authorization)) return json(res, 401, { error: 'Unauthorized.' });
  try { return json(res, 200, req.query?.check === 'ledger' ? await ach.verifyLedger() : await ach.reconcileDue()); }
  catch (_) { return json(res, 503, { error: 'Bank reconciliation is temporarily unavailable.' }); }
};

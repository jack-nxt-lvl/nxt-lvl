const ach = require('../lib/gms-ach');
const cryptoAccess = require('../lib/crypto-checkout-access');
const { cardLinkCapabilities } = require('../lib/hosted-card-link');
const flyt = require('../lib/flyt');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).setHeader('Allow', 'GET');
    return res.end(JSON.stringify({ error: 'Method not allowed.' }));
  }
  res.status(200);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const [cryptoAvailable, achAvailable] = await Promise.all([cryptoAccess.ready(), ach.publicAvailable()]);
  return res.end(JSON.stringify({ ...cardLinkCapabilities(), cryptoAvailable, achAvailable, achProvider: 'gms', flytAvailable: flyt.flytConfigured(), flytBase: flyt.flytConfigured() ? flyt.flytBase() : null, flytMinCents: flyt.MIN_CENTS, flytMaxCents: flyt.MAX_CENTS, researchConsentVersion: cryptoAccess.POLICY_VERSION }));
};

'use strict';

const { getAddress, ZeroAddress } = require('ethers');

function payoutConfiguration() {
  const raw = process.env.PAYGATE_POLYGON_PAYOUT_ADDRESS || '';
  const origin = process.env.PAYGATE_API_ORIGIN || '';
  let address;
  if (/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    try { address = getAddress(raw); } catch { /* Invalid mixed-case checksum. */ }
  }
  if (!address || address === ZeroAddress || !/^https:\/\/api-[a-z0-9-]+\.paygate\.to$/.test(origin)) return null;
  return { address, origin };
}

// Shared by the approved-order route and the public connection check. Give
// buyers no transfer instructions or payment session while processing is off.
function checkoutConnection(config) {
  return {
    paymentsEnabled: false,
    payoutNetwork: 'Polygon',
    payoutWalletEnding: config ? config.address.slice(-4) : null
  };
}

async function providerReachable(config) {
  if (!config) return false;
  try {
    const response = await fetch(config.origin + '/control/provider-status/', {
      headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return false;
    const data = await response.json();
    return Array.isArray(data.providers) && data.providers.some(provider => typeof provider?.id === 'string');
  } catch { return false; }
}

module.exports = { payoutConfiguration, checkoutConnection, providerReachable };

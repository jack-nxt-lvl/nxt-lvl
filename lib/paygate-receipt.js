'use strict';

const crypto = require('node:crypto');
const { getAddress, ZeroAddress } = require('ethers');

// Published at https://paygate.to/docs/paygate_callback_public.pem (key ID v1).
const SIGNING_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsSTZxO5ze2B2QdkfYUuI
1KgBKcwuKfYq35ktaJFH0m3EfUQhn+6qgTsYHedF/49uFm6UP20tm3/mhwVfcTIa
vdfZhBtcQhyRAa4RDvHlrobZ0y/no99uPqOMLwOCgSRE6LPOpz2hOBM0/p1MX9UV
NiR7XuWDP+JPWEaI0agBK0hEzaEC1foyHv+QgjrM4Mt/1oXl0PDFbP5hVIg6rc7j
q8c4+cyC/iEPWraWnFipBDHA01svSkUoAB8WxlFDwaJ2dh5k1hRlYH2fbZOaGqIh
g1Vxb9qrSEEAZh/PxAtK7NkksvxyPa5eRQpCAyO7LJ2xKOuZ8iFJnI4+iJ76IHRR
TwIDAQAB
-----END PUBLIC KEY-----`;
const CALLBACK_PATH = '/api/paygate-receipt';
const CALLBACK_ORIGIN = 'https://www.nxtlvl-research.com';
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function receiptError() {
  return Object.assign(new Error('Unrecognized PayGate receipt.'), { httpStatus: 403 });
}

function evmAddress(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) throw receiptError();
  const address = getAddress(value.toLowerCase());
  if (address === ZeroAddress) throw receiptError();
  return address;
}

// Called with a nonce reserved by the merchant for this specific order.
// Repeating the same callback gives the same provider wallet after a timeout.
function registrationUrl(config, reference, nonce) {
  if (!/^RR-[a-f0-9]{32}$/.test(reference) || !/^[a-f0-9]{64}$/.test(nonce)) throw receiptError();
  const callback = new URL(CALLBACK_PATH, CALLBACK_ORIGIN);
  callback.searchParams.set('review', reference);
  callback.searchParams.set('receipt', nonce);
  const url = new URL('/control/wallet.php', config.origin);
  if (!/^https:\/\/api-[a-z0-9-]+\.paygate\.to$/.test(config.origin)) throw receiptError();
  url.searchParams.set('address', evmAddress(config.address));
  url.searchParams.set('callback', callback.href);
  return url;
}

function verifiedNotice(rawPath, headers, signingKey = SIGNING_KEY) {
  const signature = headers['x-paygate-signature'];
  if (headers['x-paygate-key-id'] !== 'v1' || typeof signature !== 'string' ||
      !/^[A-Za-z0-9+/]{342}==$/.test(signature) || typeof rawPath !== 'string' ||
      !rawPath.startsWith(CALLBACK_PATH + '?') || rawPath.length > 8192 || /[#\r\n]/.test(rawPath)) throw receiptError();
  const signed = CALLBACK_ORIGIN + rawPath;
  if (!crypto.verify('RSA-SHA256', Buffer.from(signed), signingKey, Buffer.from(signature, 'base64'))) throw receiptError();
  const params = new URL(signed).searchParams;
  if (new Set(params.keys()).size !== [...params].length) throw receiptError();
  const field = (name, pattern) => {
    const value = params.get(name);
    if (value === null || !pattern.test(value)) throw receiptError();
    return value;
  };
  const decimal = /^(?:0|[1-9]\d{0,30})(?:\.\d{1,30})?$/;
  const tx = /^0x[0-9a-fA-F]{64}$/;
  const pending = params.get('pending');
  if (pending !== null && !['0','1'].includes(pending)) throw receiptError();
  const notice = {
    reference: field('review', /^RR-[a-f0-9]{32}$/),
    nonceDigest: digest(field('receipt', /^[a-f0-9]{64}$/)),
    receivingAddress: evmAddress(params.get('address_in')),
    pending: pending === '1'
  };
  if (notice.pending) return notice;
  const coin = field('coin', /^[a-z0-9_]{2,48}$/);
  const incoming = field('txid_in', tx).toLowerCase();
  const outgoing = field('txid_out', tx).toLowerCase();
  let shares;
  try { shares = JSON.parse(params.get('address_out')); } catch { throw receiptError(); }
  if (!shares || typeof shares !== 'object' || Array.isArray(shares)) throw receiptError();
  const payouts = new Map();
  for (const [key, share] of Object.entries(shares)) {
    const address = evmAddress(key);
    if (payouts.has(address) || typeof share !== 'string' || !/^(?:1(?:\.0+)?|0\.\d{1,30})$/.test(share)) throw receiptError();
    payouts.set(address, share);
  }
  return { ...notice, coin, incoming, outgoing, received: field('value_coin', decimal),
    forwarded: field('value_forwarded_coin', decimal), payouts };
}

function matchReceipt(notice, order) {
  const session = order?.paygateSession;
  if (!session || notice.reference !== order.reference || !/^[a-f0-9]{64}$/.test(session.nonceDigest) ||
      !crypto.timingSafeEqual(Buffer.from(notice.nonceDigest, 'hex'), Buffer.from(session.nonceDigest, 'hex')) ||
      notice.receivingAddress !== evmAddress(session.receivingAddress)) throw receiptError();
  if (notice.pending) return null;
  const share = notice.payouts.get(evmAddress(session.payoutAddress));
  if (!share || !/[1-9]/.test(share)) throw receiptError();
  // These are post-fee crypto amounts. A separate processor record must
  // establish the gross card charge before an order can be marked paid.
  return { reference: order.reference, orderId: session.orderId, approvedTotalCents: session.totalCents, disposition: 'needs_reconciliation',
    coin: notice.coin, incoming: notice.incoming, outgoing: notice.outgoing, received: notice.received,
    forwarded: notice.forwarded, merchantShare: share };
}

module.exports = { registrationUrl, verifiedNotice, matchReceipt };

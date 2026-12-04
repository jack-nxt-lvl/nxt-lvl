// Private operator tool. Excluded from deployment. Never run approval without independent evidence.
const fs = require('node:fs');
const { priceForEmail } = require('../lib/email-offer');
const crypto = require('node:crypto');
const { redisCommand } = require('../lib/payment-ledger');
const { POLICY_VERSION, RECORD_TTL, hash, key, readApplication } = require('../lib/research-access');
const { cleanCustomer, customerDigest, normalizeOrder, randomOrderId } = require('../lib/direct-payment');

async function main() {
  const [action, reference, evidenceFile, outputFile] = process.argv.slice(2);
  if (!['inspect', 'approve', 'approve-view', 'reissue', 'reject', 'revoke'].includes(action) || !reference) throw new Error('Usage: research-review.cjs inspect|approve|approve-view|reissue|reject|revoke RR-reference [private-evidence.json] [private-checkout-link.txt]');
  const record = await readApplication(reference);
  if (!record) throw new Error('Request not found or retention period expired.');
  const original = JSON.stringify(record);
  async function saveReview() {
    const saved = await redisCommand(['EVAL', `-- RESEARCH_REVIEW_TRANSITION
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 1`, '1', key(reference), original, JSON.stringify(record), String(RECORD_TTL)]);
    if (saved !== 1) throw new Error('The review changed. Inspect its current status before proceeding.');
  }
  if (action === 'inspect') { process.stdout.write(JSON.stringify(record, null, 2) + '\n'); return; }
  if (action === 'reject' || action === 'revoke') {
    record.status = action === 'reject' ? 'rejected' : 'revoked';
    record.updatedAt = Date.now();
    await saveReview();
    console.log('Request ' + record.status + '.'); return;
  }
  const reissue = action === 'reissue';
  const viewOnly = action === 'approve-view' || (reissue && Boolean(record.viewLinkDigest));
  if (!viewOnly && process.env.RESEARCH_COMMERCE_ENABLED !== 'true') throw new Error('Complete business policies and operational review before enabling payments.');
  if (reissue ? record.status !== 'approved' || !(record.expiresAt > Date.now()) : record.status !== 'pending') {
    throw new Error(reissue ? 'An active approval is required to reissue a link.' : 'Only a pending request can be approved.');
  }
  const output = reissue ? evidenceFile : outputFile;
  if (!output || (!reissue && !evidenceFile)) throw new Error('Provide a new private output path and, for approval, the independent evidence file.');
  const evidence = reissue ? record.review : JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  for (const field of ['reviewer', 'organizationEvidence', 'purchaserAuthorization', 'intendedUseEvidence', 'addressVerification', 'productEligibility', 'batchDocumentation', 'fulfillmentTerms', 'refundTerms', 'taxReview']) {
    if (typeof evidence?.[field] !== 'string' || evidence[field].trim().length < 15) throw new Error('Document independent review: ' + field);
  }
  const base = normalizeOrder(record.items, record.fulfillment);
  const customer = cleanCustomer(record.customer, base.mode);
  const order = await priceForEmail(base, customer.email, record.promoCode);
  if (order.itemDigest !== record.itemDigest || order.totalCents !== record.totalCents || order.mode !== record.fulfillment || (order.offerVersion || null) !== (record.offerVersion || null) || customerDigest(customer) !== record.customerDigest) throw new Error('Request changed; obtain a new request.');
  const token = crypto.randomBytes(32).toString('hex');
  const page = viewOnly ? 'https://checkout.nxtlvl-research.com/' : 'https://www.nxtlvl-research.com/approved-checkout.html';
  const link = page + '#' + reference + '.' + token;
  if (!reissue) {
    record.status = 'approved';
    record.review = evidence;
    record.approvedAt = Date.now();
    record.expiresAt = record.approvedAt + 7 * 24 * 60 * 60 * 1000;
    record.policyVersion = POLICY_VERSION;
    record.orderId = randomOrderId();
  }
  if (viewOnly) record.viewLinkDigest = hash(token);
  else record.checkoutLinkDigest = hash(token);
  // Prepare the private file before committing approval. Share it only after success.
  fs.writeFileSync(output, `Request: ${reference}\nCheckout link: ${link}\nExpires: ${new Date(record.expiresAt).toISOString()}\nSend only to the independently verified purchaser.\n`, { flag: 'wx', mode: 0o600 });
  await saveReview();
  console.log('Private checkout link saved to the specified file.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

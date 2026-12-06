'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const rates = require('../fulfillment-rates');
const { currentProducts, normalizeOrder, assertAvailableProducts } = require('../lib/direct-payment');

const retiredIds = ['semaglutide', 'tirzepatide', 'retatrutide-10', 'retatrutide-20'];
const lastActiveVersion = '2026-11-27-ten-vial-kits';
const retirementVersion = '2026-11-28-catalog-retirement';

// Captured from the pre-retirement commit for every product/quantity/fulfillment
// combination below. These snapshots include names, labels, prices, totals,
// item digests and historical fulfillment rejections, not just product presence.
const historicalHashes = {
  '2026-11-27-ten-vial-kits': '925af685995738245ab846b5caecfea646e6e8c9674684adb8d4c31b24ce99b9',
  '2026-11-20-comparison-packs': '847700f792453dca903891a8e1d9df5041b53b379992f4290189cb1abf2cd562',
  '2026-11-20-mt2-bundle': '847700f792453dca903891a8e1d9df5041b53b379992f4290189cb1abf2cd562',
  '2026-11-20-market-pricing': 'a481da81ac5b82d3864c4507904e94b57a7d4e196a42866d17d0998f1a61c5cd',
  '2026-11-20-new-years-sale': '56c502434f4c3462b06f3599e564804e0b5c0fe96739ee8512ac85345d318eb1',
  '2026-11-12-delivery': 'd6c99f309a44429c77e7811561f75cef56ab2051db683ad774a34f55a594ffa4',
  '2026-11-10-pricing': '79084c00aee862204bbc1da8a8c96304b2578e032aeb518873b32917fb63ffa5',
  '2026-11-09-water': '79084c00aee862204bbc1da8a8c96304b2578e032aeb518873b32917fb63ffa5',
  '2026-11-02-pricing': '79084c00aee862204bbc1da8a8c96304b2578e032aeb518873b32917fb63ffa5',
  'legacy-v1': '2af9069349d47db809ce1e4fc6930d199aa1df269aa47b25f106928934f5418f',
  '2026-10-16-rates': '2e65705e9939a5c88f820d2a75c3027046603bd6d325cd50419c57fb70ccd3e4',
};
const unchangedIds = [
  'bpc157-10', 'tb500-10', 'tb500-bpc157', 'tesamorelin-10', 'sermorelin', 'ipamorelin',
  'mela2-10', 'mela1-10', 'nad-500', 'ghk-cu-50', 'ghk-cu-100', 'glow-70', 'mots-c',
  'hcg-5000', 'hcg-10000', 'selank', 'semax', 'dsip', 'aod-9604', 'igf1-lr3',
  'slu-pp-332-10', 'kpv-10', 'cjc1295-dac-10', 'cjc1295-no-dac-10', 'pt141-10',
  'bac-water-10ml', 'glutathione-1500', 'pack-bpc157-tb500', 'pack-cjc-no-dac-ipamorelin',
  'pack-tesamorelin-ipamorelin', 'pack-mt2-ghk-cu-100', 'pack-semax-selank', 'pack-mots-c-nad',
  'pack-cjc-dac-comparison', 'pack-kpv-glutathione', 'pack-peptide-materials',
  'pack-sermorelin-ipamorelin', 'pack-ghk-cu-kpv', 'pack-aod-mots-c', 'pack-nad-glutathione',
];

function samples(ids, version, modes = ['shipping', 'overnight', 'local-delivery', 'pickup']) {
  return ids.flatMap(id => Array.from({ length: 10 }, (_, index) =>
    modes.map(mode => {
      try { return normalizeOrder([{ key: `${id}::${index}`, qty: 1 }], mode, version); }
      catch (error) { return { error: error.message }; }
    })).flat());
}
function hash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

test('retires all four IDs from the current catalog and every new-order quantity', () => {
  assert.deepEqual(currentProducts().map(product => product.id), unchangedIds);
  for (const id of retiredIds) {
    for (let index = 0; index < 10; index++) {
      assert.throws(() => normalizeOrder([{ key: `${id}::${index}`, qty: 1 }], 'shipping'), /invalid product/);
      assert.throws(() => normalizeOrder([
        { key: 'bac-water-10ml::0', qty: 1 },
        { productId: id, pricingIndex: index, qty: 1, fulfillmentPricingVersion: lastActiveVersion },
      ], 'shipping'), /invalid product/);
    }
  }
});

for (const [version, expectedHash] of Object.entries(historicalHashes)) {
  test(`preserves exact retired-product quote reconciliation for ${version}`, () => {
    assert.equal(hash(samples(retiredIds, version)), expectedHash);
  });
}

test('preserves retirement-era quotes and existing shipping rates after pickup is restored', () => {
  assert.equal(hash(samples(unchangedIds, retirementVersion)), 'a1f211a31c44d4676927b2f116ae591769b3699f83e278d95ba5c4d0108059b3');
  const shippedModes = ['shipping', 'overnight', 'local-delivery'];
  assert.deepEqual(samples(unchangedIds, rates.VERSION, shippedModes), samples(unchangedIds, retirementVersion, shippedModes));
});

test('preserves the older Tirzepatide markdown and last active ten-vial kit amounts', () => {
  const market = normalizeOrder([{ key: 'tirzepatide::0', qty: 1 }], 'shipping', '2026-11-20-market-pricing');
  assert.equal(market.normalizedItems[0].unitCents, 6800);
  const expectedKits = [34000, 45000, 37500, 59500];
  for (const [index, id] of retiredIds.entries()) {
    const order = normalizeOrder([{ key: `${id}::9`, qty: 1 }], 'shipping', lastActiveVersion);
    assert.equal(order.normalizedItems[0].unitCents, expectedKits[index]);
    assert.equal(order.normalizedItems[0].productId, id);
  }
});

test('blocks first payment submission for retired saved items or retired package components', () => {
  for (const id of retiredIds) {
    const saved = normalizeOrder([{ key: `${id}::0`, qty: 1 }], 'shipping', lastActiveVersion);
    assert.throws(() => assertAvailableProducts(saved.normalizedItems), /no longer available/);
    assert.throws(() => assertAvailableProducts([{ productId: 'pack-bpc157-tb500', components: [
      { productId: 'bpc157-10' }, { productId: id },
    ] }]), /no longer available/);
  }
  assert.throws(() => assertAvailableProducts([{ productId: 'unknown-product' }]), /no longer available/);
});

test('the payment availability check preserves a saved active order without repricing it', () => {
  const items = normalizeOrder([{ key: 'pack-bpc157-tb500::0', qty: 2 }], 'shipping').normalizedItems;
  // Availability is independent of the price accepted when this order was saved.
  items[0].unitCents = 12345;
  const before = JSON.stringify(items);
  for (const item of items) {
    item.components.forEach(Object.freeze);
    Object.freeze(item.components);
    Object.freeze(item);
  }
  Object.freeze(items);
  assert.doesNotThrow(() => assertAvailableProducts(items));
  assert.equal(JSON.stringify(items), before);
});

function loadApi(relativeFile, overrides = {}) {
  const filename = path.join(__dirname, '..', relativeFile);
  const native = createRequire(filename);
  const module = { exports: {} };
  new Function('module', 'require', 'console', fs.readFileSync(filename, 'utf8'))(
    module, name => Object.hasOwn(overrides, name) ? overrides[name] : native(name), { error() {} });
  return module.exports;
}
function response() {
  return {
    statusCode: 0, body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader() {},
    end(value) { this.body = value ? JSON.parse(value) : null; return this; },
  };
}

test('unsigned legacy version fields cannot revive retired items in new checkout APIs', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected external request'); });
  const APIs = [
    loadApi('api/create-direct-payment-quote.js'),
    loadApi('api/research-application.js'),
    loadApi('api/create-card-payment-link.js', {
      '../lib/hosted-card-link': { cardLinkCapabilities: () => ({ email: true }) },
    }),
  ];
  for (const handler of APIs) {
    for (const id of retiredIds) {
      for (const version of Object.keys(historicalHashes)) {
        const res = response();
        await handler({ method: 'POST', headers: { origin: 'https://www.nxtlvl-research.com' }, body: {
          asset: 'USDT', channel: 'email', items: [{ key: `${id}::0`, qty: 1 }], fulfillment: 'shipping',
          rateVersion: version, fulfillmentPricingVersion: version, catalogVersion: version,
          customer: { name: 'Example Lab', email: 'buyer@example.com', phone: '5555550100',
            address: '100 Test Street', city: 'Miami', state: 'FL', zip: '33101' },
        } }, res);
        assert.equal(res.statusCode, 400);
        assert.match(res.body.error, /invalid product/);
      }
    }
  }
  assert.equal(network.mock.callCount(), 0);
});

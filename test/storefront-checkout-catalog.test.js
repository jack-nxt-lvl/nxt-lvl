const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { normalizeOrder } = require('../lib/direct-payment');
const { buildQuantityPricing } = require('../quantity-pricing');

const root = join(__dirname, '..');
const storefrontSources = [
  'cjc-products.js',
  'pt141-product.js',
  'bac-water-product.js',
  'glutathione-product.js',
  'premium-enhancements.js',
].map((file) => readFileSync(join(root, file), 'utf8')).join('\n');

const supplementalProducts = [
  { id: 'cjc1295-dac-10', saleCents: 5900, kitCents: 37000, basePrice: 119 },
  { id: 'cjc1295-no-dac-10', saleCents: 6400, kitCents: 32000, basePrice: 119 },
  { id: 'pt141-10', saleCents: 3900, kitCents: 34000, basePrice: 69 },
  { id: 'bac-water-10ml', saleCents: 900, kitCents: 6000, basePrice: 12 },
  { id: 'glutathione-1500', saleCents: 4425, kitCents: 38500, basePrice: 59 },
  { id: 'slu-pp-332-10', saleCents: 10425, kitCents: 52500, basePrice: 139 },
];

test('every browser-added freeze-dried product has 1 through 10 trusted checkout options', () => {
  for (const product of supplementalProducts) {
    assert.match(storefrontSources, new RegExp(`['"]?id['"]?:\\s*['\"]${product.id}['\"]`));
    const pricing = buildQuantityPricing({
      category: 'freeze-dried',
      pricing: [{ label: '1 Vial', price: product.basePrice }],
    });

    assert.equal(pricing.length, 10);
    pricing.forEach((option, pricingIndex) => {
      const order = normalizeOrder([{ key: `${product.id}::${pricingIndex}`, qty: 1 }], 'shipping');
      assert.equal(order.normalizedItems[0].productId, product.id);
      assert.equal(order.normalizedItems[0].unitCents, pricingIndex === 9 ? product.kitCents : Math.min(Math.round(Math.round(option.price * 100) * 0.75), Math.round(product.saleCents * option.quantity * (100-option.discountPercent) / 100)));
    });
  }
});

test('uses modest quantity discounts for freeze-dried products and injectables', () => {
  const oneBpc = normalizeOrder([{ key: 'bpc157-10::0', qty: 1 }], 'shipping');
  const tenBpc = normalizeOrder([{ key: 'bpc157-10::9', qty: 1 }], 'shipping');
  assert.equal(oneBpc.subtotalCents, 5500);
  assert.equal(tenBpc.subtotalCents, 27500);

  assert.throws(() => normalizeOrder([{key:'test-e::0',qty:1}], 'shipping'));
});

test('loads the visible product search and quantity upgrade after catalog supplements', () => {
  const homepage = readFileSync(join(root, 'index.html'), 'utf8');
  const supplementIndex = homepage.indexOf('glutathione-product.js');
  const pricingIndex = homepage.indexOf('quantity-pricing.js');
  const searchIndex = homepage.indexOf('catalog-search-quantity.js');

  assert.ok(supplementIndex >= 0 && pricingIndex > supplementIndex);
  assert.ok(searchIndex > pricingIndex);
});

test('the storefront caps a single cart line at the server-supported quantity', () => {
  const homepage = readFileSync(join(root, 'index.html'), 'utf8');
  assert.match(homepage, /existing\.qty = Math\.min\(20, existing\.qty \+ qty\)/);
  assert.match(homepage, /line\.qty = Math\.min\(20, line\.qty \+ delta\)/);
});
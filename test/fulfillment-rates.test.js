const test = require('node:test');
const assert = require('node:assert/strict');
const rates = require('../fulfillment-rates');
const { VERSION: discountVersion, discountedOrder } = require('../lib/email-offer');
const { normalizeOrder, cleanCustomer } = require('../lib/direct-payment');
const { buildStripeCheckoutForm } = require('../lib/hosted-card-link');

test('the available fulfillment methods use the owner rates and the strict free threshold', () => {
  for (const [mode, expected] of Object.entries({shipping:1200,overnight:3000,'local-delivery':2500})) {
    assert.equal(rates.feeCents(mode, 47499), mode === 'shipping' ? 0 : expected);
    assert.equal(rates.feeCents(mode, 47500), mode === 'shipping' ? 0 : expected);
    assert.equal(rates.feeCents(mode, 47501), 0);
  }
});

test('trusted merchandise prices determine the free threshold, not client prices or totals', () => {
  const items = [{key:'bpc157-10::0',qty:8,price:1000},{key:'bac-water-10ml::0',qty:2,price:1000}];
  for (const mode of ['shipping','overnight','local-delivery']) {
    const below = normalizeOrder(items,mode);
    assert.equal(below.subtotalCents,45800);
    assert.equal(below.shippingCents,mode==='shipping'?0:rates.OPTIONS[mode].cents);
    const above = normalizeOrder([items[0],{...items[1],qty:4}],mode);
    assert.equal(above.subtotalCents,47600);
    assert.equal(above.shippingCents,0);
    assert.equal(above.totalCents,47600);
  }
});

test('unsupported methods and incomplete delivery addresses cannot create orders', () => {
  assert.throws(()=>normalizeOrder([{key:'bpc157-10::0',qty:1}],'free'),/fulfillment/);
  assert.throws(()=>rates.feeCents('__proto__',10000),/fulfillment/);
  const buyer={name:'Test Research Buyer',email:'buyer@lab.example',phone:'5555550100'};
  for (const mode of ['shipping','overnight','local-delivery']) assert.throws(()=>cleanCustomer(buyer,mode),/address/);
});

test('local pickup is free at any subtotal and survives discounts and hosted invoices', () => {
  const buyer = cleanCustomer({ name:'Example Buyer', email:'buyer@example.org', phone:'5555550100' }, 'pickup');
  const order = normalizeOrder([{ key:'bac-water-10ml::0', qty:1 }], 'pickup');
  assert.equal(buyer.address, '');
  assert.equal(order.mode, 'pickup');
  assert.equal(order.shippingCents, 0);
  assert.equal(order.totalCents, order.subtotalCents);
  assert.equal(rates.label('pickup'), 'Local pickup');
  for (const cents of [0, 1, 20000, 47500, 50000]) assert.equal(rates.feeCents('pickup', cents), 0);
  const discounted = discountedOrder(order, discountVersion);
  assert.equal(discounted.totalCents, order.subtotalCents - discounted.discountCents);
  const invoice = buildStripeCheckoutForm({ order:discounted, customer:buyer, orderId:'NXT-PICKUP-TEST' });
  assert.equal(invoice.get('metadata[fulfillment]'), 'pickup');
  assert.equal(invoice.has('line_items[1][price_data][unit_amount]'), false);
  assert.equal(invoice.get('billing_address_collection'), 'required');
});

test('hosted invoices identify the selected method and omit waived fees', () => {
  const customer={name:'Test Research Buyer',email:'buyer@lab.example'};
  for (const mode of ['shipping','overnight','local-delivery']) {
    const order=normalizeOrder([{key:'bpc157-10::0',qty:1}],mode);
    const form=buildStripeCheckoutForm({order,customer,orderId:'NXT-RATE-TEST'});
    assert.equal(form.get('line_items[1][price_data][unit_amount]'),String(rates.OPTIONS[mode].cents));
    assert.equal(form.get('line_items[1][price_data][product_data][name]'),rates.label(mode));
    assert.equal(form.get('metadata[fulfillment]'),mode);
    const free=normalizeOrder([{key:'bpc157-10::0',qty:9}],mode);
    const freeForm=buildStripeCheckoutForm({order:free,customer,orderId:'NXT-FREE-TEST'});
    assert.equal(freeForm.has('line_items[1][price_data][unit_amount]'),false);
  }
});

test('legacy signed-quote reconciliation retains its old fee while new requests use current rates', () => {
  const items=[{key:'bpc157-10::0',qty:2}];
  assert.equal(normalizeOrder(items,'pickup','2026-11-10-pricing').shippingCents,0);
  assert.throws(()=>normalizeOrder(items,'pickup','2026-11-28-catalog-retirement'),/fulfillment/);
  assert.deepEqual(normalizeOrder(items,'shipping','2026-11-28-catalog-retirement'),normalizeOrder(items,'shipping'));
  assert.equal(normalizeOrder(items,'shipping','legacy-v1').totalCents,22800);
  assert.equal(normalizeOrder(items,'shipping').totalCents,12200);
  assert.throws(()=>normalizeOrder(items,'overnight','legacy-v1'),/legacy/);
  assert.throws(()=>normalizeOrder(items,'shipping','invented-version'),/version/);
});

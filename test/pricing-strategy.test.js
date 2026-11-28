const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeOrder}=require('../lib/direct-payment');
const rates=require('../fulfillment-rates');
const {catalog}=require('../scripts/build-catalog-pages.cjs');
const {buildQuantityPricing,applyQuantityPricing}=require('../quantity-pricing');
const {buildResearchPackages}=require('../research-packages');
test('standard shipping is free strictly over $200 after discounts; premium fulfillment is unchanged',()=>{
 for(const cents of [19999,20000,20001,47499,47500,47501]){
  assert.equal(rates.feeCents('shipping',cents),cents>20000?0:1200);
  assert.equal(rates.feeCents('overnight',cents),cents>47500?0:3000);
  assert.equal(rates.feeCents('local-delivery',cents),cents>47500?0:2500);
 }
 // Shipping is calculated on the discounted total, including optional supplies.
 const singles=normalizeOrder([{key:'bpc157-10::0',qty:1},{key:'kpv-10::0',qty:1},{key:'bac-water-10ml::0',qty:1}],'shipping');
 const pack=normalizeOrder([{key:'pack-peptide-materials::0',qty:1,price:208},{key:'bac-water-10ml::0',qty:1}],'shipping');
 assert.equal(singles.subtotalCents,10800);assert.equal(singles.shippingCents,1200);
 assert.equal(pack.subtotalCents,10305);assert.equal(pack.shippingCents,1200);
});
test('all 270 remaining material pack choices agree between browser pricing, generated pages and trusted checkout',()=>{
 const products=catalog();
 assert.equal(products.length,27);
 for(const p of products){
  const options=applyQuantityPricing([{...p}])[0].pricing;
  assert.equal(options.length,10,p.id);
  for(let i=0;i<10;i++){
   const order=normalizeOrder([{key:p.id+'::'+i,qty:1,price:0.01}],'shipping');
   assert.equal(order.subtotalCents,Math.round(options[i].price*100));
   const previous=normalizeOrder([{key:p.id+'::'+i,qty:1}],'shipping','2026-11-12-delivery');
   const originalSale=normalizeOrder([{key:p.id+'::'+i,qty:1}],'shipping','2026-11-20-new-years-sale');
   assert.equal(originalSale.subtotalCents,Math.round(previous.subtotalCents*0.75),p.id+'::'+i);
   const quantity=i+1;
   const oldRate = [0,2,5,5,8,8,8,8,8,12][i];
   const oldTier = Math.min(originalSale.subtotalCents, Math.round(p.options[0].cents*quantity*(100-oldRate)/100));
   const archived = normalizeOrder([{key:p.id+'::'+i,qty:1}],'shipping','2026-11-20-comparison-packs');
   assert.equal(archived.subtotalCents, oldTier, p.id);
   assert.equal(order.subtotalCents,p.options[i].cents);
   if (quantity === 10) {
    assert.equal(options[i].label,'10 Vials · Kit price');
    assert.ok(order.subtotalCents <= oldTier && order.subtotalCents >= p.options[0].cents*5, p.id);
   } else {
    assert.equal(order.subtotalCents,oldTier);
    assert.equal(options[i].discountPercent,oldRate);
   }
  }
 }
});
test('research packages preserve exact component amounts and never stack quantity discounts',()=>{
 const packs=buildResearchPackages(catalog());
 const mt2=packs.find(p=>p.id==='pack-mt2-ghk-cu-100');
 assert.deepEqual(mt2.components.map(c=>[c.productId,c.amount]),[['mela2-10','10mg per vial'],['ghk-cu-100','100mg per vial']]);
 for(const p of packs){
  assert.equal(buildQuantityPricing(p).length,1);
  assert.equal(p.packageCents,Math.round(p.singlesCents*.95));
  assert.throws(()=>normalizeOrder([{key:p.id+'::2',qty:1}],'shipping'),/invalid/);
 }
});
test('previous signed quotes reconcile against previous prices and fulfillment fees',()=>{
 for (const [index, previousCents, currentCents] of [[0,1900,900],[4,8740,4140],[9,16720,6000]]) {
  const items=[{key:'bac-water-10ml::'+index,qty:1}];
  const previous=normalizeOrder(items,'pickup','2026-11-02-pricing');
  const current=normalizeOrder(items,'shipping');
  assert.equal(previous.totalCents,previousCents);
  assert.equal(current.subtotalCents,currentCents);
  assert.notEqual(previous.itemDigest,current.itemDigest);
 }
 const old=normalizeOrder([{key:'bpc157-10::0',qty:2}],'shipping','2026-10-16-rates');
 assert.equal(old.subtotalCents,20930);assert.equal(old.totalCents,22130);
 const oldPack=normalizeOrder([{key:'pack-bpc157-tb500::0',qty:1}],'shipping','2026-10-16-rates');
 assert.equal(oldPack.totalCents,23378);
 assert.equal(oldPack.normalizedItems[0].components[0].amount,'10mg per vial');
 const current=normalizeOrder([{key:'bpc157-10::0',qty:2}],'shipping');
 assert.equal(current.totalCents,12200);assert.notEqual(old.itemDigest,current.itemDigest);
});

test('revised single, bulk and bundle prices preserve existing signed quotes', () => {
  for (const [key, before, after] of [
    ['ghk-cu-50::0', 6900, 4900],
    ['ghk-cu-100::0', 10900, 6900],
    ['nad-500::0', 14900, 8900],
    ['glutathione-1500::0', 8900, 5900],
    ['ghk-cu-100::9', 95920, 60720],
    ['pack-nad-glutathione::0', 22610, 14060],
  ]) {
    const items = [{key, qty: 1}];
    assert.equal(normalizeOrder(items, 'shipping', '2026-11-12-delivery').subtotalCents, after);
    for (const version of ['2026-11-09-water', '2026-11-02-pricing', 'legacy-v1']) {
      assert.equal(normalizeOrder(items, 'pickup', version).totalCents, before);
    }
  }
});

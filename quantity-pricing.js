(function () {
  'use strict';

  const CATEGORY_LIMITS = Object.freeze({
    'freeze-dried': 10,
    supplies: 10,
    injectables: 5,
  });

  function discountPercentForQuantity(quantity) {
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 1) return 0;
    return qty === 2 ? 2 : qty < 5 ? 5 : qty < 10 ? 8 : 12;
  }

  function money(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  const SALE_PERCENT = 25;

  function saleCents(regularCents) {
    return Math.round(regularCents * (100 - SALE_PERCENT) / 100);
  }

  // Automatic single-vial sale prices in cents, before quantity or package savings.
  const SINGLE_VIAL_MARKDOWNS = Object.freeze({
    'bpc157-10': 5500,
    'tb500-10': 6900,
    'tesamorelin-10': 6400,
    sermorelin: 5900,
    ipamorelin: 5400,
    'mela1-10': 3700,
    'mela2-10': 3600,
    'nad-500': 5200,
    'mots-c': 5400,
    'retatrutide-10': 7500,
    'retatrutide-20': 11900,
    semaglutide: 6800,
    tirzepatide: 9000,
    selank: 3900,
    semax: 4500,
    'aod-9604': 6500,
    'igf1-lr3': 7400,
    'kpv-10': 4400,
    'cjc1295-dac-10': 5900,
    'cjc1295-no-dac-10': 6400,
    'pt141-10': 3900,
  });

  function saleProduct(product, { applyMarkdowns = true } = {}) {
    const singlePrices = applyMarkdowns ? SINGLE_VIAL_MARKDOWNS : {};
    const components = product.components?.map(component => {
      const regularCents = component.regularCents ?? component.unitCents;
      const unitCents = Math.min(saleCents(regularCents), singlePrices[component.productId] ?? Infinity);
      return { ...component, regularCents, unitCents };
    });
    const singlesCents = components?.reduce((sum, c) => sum + c.unitCents * c.quantity, 0);
    const singleCents = singlePrices[product.id];
    const pricing = product.pricing.map(option => {
      const regularPrice = option.regularPrice ?? option.price;
      let cents = saleCents(Math.round(regularPrice * 100));
      if (components && applyMarkdowns) {
        const packageCents = Math.round(singlesCents * (100 - product.discountPercent) / 100);
        cents = Math.min(cents, packageCents);
      } else if (singleCents !== undefined) {
        const quantity = option.quantity ?? parseInt(option.label, 10);
        const tierCents = Math.round(singleCents * quantity * (100 - discountPercentForQuantity(quantity)) / 100);
        cents = Math.min(cents, tierCents);
      }
      return { ...option, regularPrice, price: cents / 100 };
    });
    if (!components) return { ...product, pricing };

    const packageCents = Math.round(pricing[0].price * 100);
    return { ...product, pricing, components, singlesCents, packageCents, savingsCents: singlesCents - packageCents };
  }

  // Published USD totals for one kit of ten at the catalog strength, checked 2026-11-27.
  // When two comparable listings were available, use their midpoint.
  const tenVialBenchmarks = Object.freeze({
    // coherentsupply.com/pricing/ and four-performance.com/kits.php (one labeled kit)
    'bpc157-10': [225], 'tb500-10': [422, 499], 'tb500-bpc157': [285, 559],
    'tesamorelin-10': [425, 429], sermorelin: [425, 499], 'nad-500': [310, 369],
    'ghk-cu-50': [203, 250], 'ghk-cu-100': [265], 'glow-70': [526, 679],
    'mots-c': [211, 499], 'retatrutide-10': [257, 479], 'retatrutide-20': [385],
    semaglutide: [211], tirzepatide: [220, 329], dsip: [236],
    'aod-9604': [396], 'igf1-lr3': [591, 389], 'kpv-10': [284, 369],
    'pt141-10': [328, 409], 'glutathione-1500': [589], 'hcg-10000': [389],
    // aegisbiosupply.com/compound/{ipamorelin,cjc-1295-no-dac,bacteriostatic-water}/
    ipamorelin: [190.30], 'cjc1295-no-dac-10': [278.30], 'bac-water-10ml': [58.30],
    // lyotide.com/catalog (one box, per-vial quote multiplied by ten)
    'mela1-10': [290], 'mela2-10': [250],
    // aotide.com/research-materials/{cjc-1295-with-dac,slu-pp-332}/
    'cjc1295-dac-10': [370], 'slu-pp-332-10': [305],
    // metalabsresearch.com/products/hcg-kit (5,000 IU per vial)
    'hcg-5000': [385],
    // Global Sources supplier sheet K1226888993, XA11 and SK11 (11 mg per vial).
    semax: [105], selank: [110],
  });

  function tenVialPriceCents(id, singleCents) {
    const listings = tenVialBenchmarks[id];
    if (!listings) throw new Error('Missing ten-vial benchmark for ' + id);
    const benchmark = listings.reduce((sum, dollars) => sum + dollars, 0) / listings.length;
    const rounded = Math.round(benchmark / 5) * 500;
    // Keep at least half the ten-single total and honor the previous 12% bulk saving.
    return Math.min(Math.floor(singleCents * 8.8 / 500) * 500, Math.max(Math.ceil(singleCents * 5 / 500) * 500, rounded));
  }

  function withKitPricing(product) {
    const first = product.pricing[0];
    if (product.components) {
      const mixedCents = Math.round(product.components.reduce((sum, part) =>
        sum + tenVialPriceCents(part.productId, part.unitCents) / 2, 0));
      return { ...product, pricing: [first, {
        label: '10 Vials · 5 + 5 kit', price: mixedCents / 100, componentMultiplier: 5,
      }] };
    }
    if (!tenVialBenchmarks[product.id]) return product;
    const singleCents = Math.round(first.price * 100);
    const kitCents = tenVialPriceCents(product.id, singleCents);
    const savings = Math.floor((singleCents * 10 - kitCents) * 100 / (singleCents * 10));
    return { ...product, pricing: product.pricing.map(option => option.quantity === 10
      ? { ...option, price: kitCents / 100, discountPercent: savings, label: '10 Vials · Kit price' }
      : option) };
  }

  // Compare the first purchasable option at its regular and current price.
  function compareDeals(a, b) {
    const [left] = a.pricing;
    const [right] = b.pricing;
    const leftRatio = left.price / (left.regularPrice ?? left.price);
    const rightRatio = right.price / (right.regularPrice ?? right.price);
    return leftRatio - rightRatio || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  }

  function unitNameForProduct(product) {
    const firstLabel = String(product && product.pricing && product.pricing[0] && product.pricing[0].label || '');
    const match = firstLabel.match(/^\s*1\s+([a-z]+)/i);
    let unit = match ? match[1].replace(/s$/i, '') : 'Vial';
    const allowed = ['vial', 'kit', 'bottle', 'pack', 'set'];
    if (!allowed.includes(unit.toLowerCase())) unit = 'Vial';
    return unit.charAt(0).toUpperCase() + unit.slice(1).toLowerCase();
  }

  function buildQuantityPricing(product, categoryOverride) {
    const category = String(categoryOverride || product && product.category || '');
    const limit = CATEGORY_LIMITS[category];
    if (!limit || !product || !Array.isArray(product.pricing) || !product.pricing.length) {
      return product && Array.isArray(product.pricing) ? product.pricing.slice() : [];
    }

    const first = product.pricing.find((option) => /^\s*1\b/.test(String(option && option.label || ''))) || product.pricing[0];
    const basePrice = Number(first && (first.regularPrice ?? first.price));
    if (!Number.isFinite(basePrice) || basePrice <= 0) return product.pricing.slice();

    const unit = unitNameForProduct(product);
    return Array.from({ length: limit }, (_, index) => {
      const quantity = index + 1;
      const discountPercent = discountPercentForQuantity(quantity);
      const price = money(basePrice * quantity * (1 - discountPercent / 100));
      const label = quantity === 1
        ? `1 ${unit}`
        : `${quantity} ${unit}s · Save ${discountPercent}%`;
      return { label, price, quantity, discountPercent };
    });
  }

  function applyQuantityPricing(products, categoryResolver) {
    if (!Array.isArray(products)) return products;
    products.forEach((product) => {
      const category = typeof categoryResolver === 'function'
        ? categoryResolver(product)
        : product && product.category;
      Object.assign(product, withKitPricing(saleProduct({ ...product, pricing: buildQuantityPricing(product, category) })));
    });
    return products;
  }

  const api = Object.freeze({
    CATEGORY_LIMITS,
    SALE_PERCENT,
    saleProduct,
    withKitPricing,
    compareDeals,
    applyQuantityPricing,
    buildQuantityPricing,
    discountPercentForQuantity,
  });

  if (typeof window !== 'undefined') window.NxtQuantityPricing = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
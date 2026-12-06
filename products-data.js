// NXT LVL catalog presentation overrides. The catalog files are loaded with
// stable, cacheable URLs in index.html before this script runs.

(function () {
  // Group freeze-dried products after supplements register, before the first render.
  if (typeof compounds !== 'undefined' && Array.isArray(compounds)) {
    const freezeDried = compounds.filter(product => product.category === 'freeze-dried');
    const otherCompounds = compounds.filter(product => product.category !== 'freeze-dried');
    compounds.splice(0, compounds.length, ...freezeDried, ...otherCompounds);
  }

  // Checkout is owned exclusively by customer-checkout-upgrade.js and
  // direct-wallet-checkout.js. Product presentation code must not attach a
  // second payment handler or call a custodial payment-provider endpoint.
})();

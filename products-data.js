// NXT LVL catalog presentation overrides. The catalog files are loaded with
// stable, cacheable URLs in index.html before this script runs.

window.addEventListener('DOMContentLoaded', () => {
  // Keep every freeze-dried product together in All Compounds while preserving
  // the existing order inside each group. This only changes catalog ordering.
  if (typeof compounds !== 'undefined' && Array.isArray(compounds)) {
    const freezeDried = compounds.filter(product => product.category === 'freeze-dried');
    const otherCompounds = compounds.filter(product => product.category !== 'freeze-dried');
    compounds.splice(0, compounds.length, ...freezeDried, ...otherCompounds);

    const activeFilter = document.querySelector('.filter-btn.active');
    if (!activeFilter || activeFilter.textContent.trim().toLowerCase() === 'all compounds') {
      if (typeof renderGrid === 'function') renderGrid('all');
    }
  }

  // Checkout is owned exclusively by customer-checkout-upgrade.js and
  // direct-wallet-checkout.js. Product presentation code must not attach a
  // second payment handler or call a custodial payment-provider endpoint.
});

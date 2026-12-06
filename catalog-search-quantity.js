const catalogMatcher = typeof module === 'object' && module.exports
  ? require('./catalog-matcher')
  : window.NxtCatalogMatcher;
if (typeof module === 'object' && module.exports) module.exports = catalogMatcher;

(function () {
  'use strict';

  if (typeof document === 'undefined' || document.documentElement.dataset.nxtCatalogQuantityV1 === '1') return;
  document.documentElement.dataset.nxtCatalogQuantityV1 = '1';

  const pricingApi = window.NxtQuantityPricing;
  if (!pricingApi || typeof compounds === 'undefined' || !Array.isArray(compounds)) return;

  pricingApi.applyQuantityPricing(compounds);

  const activeFilter = document.querySelector('#filterBar .filter-btn.active');
  const activeCall = activeFilter && activeFilter.getAttribute('onclick') || '';
  const activeMatch = activeCall.match(/filterByCategory\('([^']+)'/);
  if (typeof renderGrid === 'function') renderGrid(activeMatch ? activeMatch[1] : 'all');

  const menuHeader = document.querySelector('#menu .section-header');
  let wrap = document.querySelector('.premium-search, .nxt-product-search');
  if (!wrap && menuHeader) {
    wrap = document.createElement('div');
    menuHeader.insertAdjacentElement('afterend', wrap);
  }
  if (!wrap) return;

  const searchSlot = document.querySelector('.home-search-slot');
  if (searchSlot) searchSlot.appendChild(wrap);
  wrap.className = 'nxt-product-search';
  wrap.setAttribute('role', 'search');
  wrap.innerHTML = `
    <div class="nxt-search-shell">
      <svg class="nxt-search-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2"></circle>
        <path d="M16 16L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>
      </svg>
      <input id="nxtProductSearch" type="search" autocomplete="off"
        placeholder="Search products…"
        aria-label="Search research products">
      <button class="nxt-search-clear" type="button" aria-label="Clear product search">×</button>
    </div>
    <div class="nxt-search-meta">
      <span class="nxt-search-status" role="status" aria-live="polite" aria-atomic="true"><strong>All products</strong> shown</span>
    </div>
  `;

  const sorting = document.createElement('div');
  sorting.className = 'pro-sort';
  sorting.innerHTML = '<label for="catalogSort">Sort products</label><select id="catalogSort"><option value="featured">Featured</option><option value="deals">Biggest discount</option><option value="name">Name: A–Z</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select>';
  const sortSlot = document.querySelector('.home-sort-slot');
  if (sortSlot) sortSlot.appendChild(sorting);
  else document.getElementById('filterBar')?.insertAdjacentElement('afterend', sorting);
  sorting.querySelector('select').addEventListener('change', (event) => {
    window.nxtCatalogSort = event.target.value;
    renderGrid(selectedCategory());
    applySearch();
  });

  const grid = document.getElementById('compoundGrid');
  const input = wrap.querySelector('#nxtProductSearch');
  const clear = wrap.querySelector('.nxt-search-clear');
  const status = wrap.querySelector('.nxt-search-status');
  const empty = document.createElement('div');
  empty.className = 'nxt-search-empty';
  empty.hidden = true;
  empty.textContent = 'No matching products. Try a different name or choose another category.';
  if (grid) grid.appendChild(empty);

  function normalize(value) {
    return catalogMatcher.normalizeCatalogSearch(value);
  }

  function productForCard(card) {
    const id = card.getAttribute('data-product-id');
    if (id) return compounds.find((product) => product.id === id) || null;
    const call = card.getAttribute('onclick') || '';
    const match = call.match(/openModal\('([^']+)'\)/);
    return match ? compounds.find((product) => product.id === match[1]) : null;
  }

  let applying = false;
  const showAll = document.getElementById('catalogShowAll');
  let expanded = false;
  const featuredCount = 6;
  if (showAll) showAll.addEventListener('click', () => {
    expanded = true;
    applySearch();
    grid?.querySelectorAll('.compound-card:not([hidden]) .card-name :is(a, button)')[featuredCount]?.focus();
  });

  function selectedCategory() {
    return document.querySelector('#filterBar .filter-btn.active')?.dataset.category || 'all';
  }

  function syncRequestedQuantity() {
    const url = new URL(window.location.href);
    const id = url.searchParams.get('product');
    const quantity = url.searchParams.get('qty');
    if (!id || !/^(?:[1-9]|10)$/.test(quantity || '')) return;
    const product = compounds.find((item) => item.id === id);
    const index = product?.pricing.findIndex((option) => {
      const match = option.label.match(/^(\d+) Vials?\b/i);
      return match && Number(match[1]) === Number(quantity);
    });
    if (Number.isInteger(index) && index >= 0) setCardPack(product.id, index);
  }

  function applySearch() {
    if (applying || !grid) return;
    applying = true;
    const query = normalize(input.value);
    const requestedId = new URL(window.location.href).searchParams.get('product');
    const exactProduct = compounds.some((product) => product.id === requestedId) ? requestedId : null;
    const cards = Array.from(grid.querySelectorAll('.compound-card'));
    let visible = 0;
    let matched = 0;

    cards.forEach((card) => {
      const product = productForCard(card);
      const matches = product ? catalogMatcher.matchesCatalogProduct(product, query, exactProduct) : !exactProduct && catalogMatcher.matchesTerms(catalogMatcher.indexText(card.textContent), query);
      if (matches) matched += 1;
      const shown = matches && (query || expanded || !showAll || visible < featuredCount);
      card.hidden = !shown;
      if (shown) visible += 1;
    });

    if (showAll) {
      showAll.hidden = Boolean(query) || expanded || matched <= featuredCount;
      showAll.textContent = `View all ${matched} products`;
    }
    clear.hidden = !input.value;
    empty.hidden = !query || visible > 0;
    if (!empty.isConnected) grid.appendChild(empty);
    const count = query || visible === matched
      ? `${visible} product${visible === 1 ? '' : 's'}`
      : `${visible} of ${matched} products`;
    if (status.textContent !== count) status.textContent = count;
    syncRequestedQuantity();
    applying = false;
  }

  function clearProductParameter() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('product')) return;
    url.searchParams.delete('product');
    url.searchParams.delete('qty');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  function loadRequestedProduct() {
    const id = new URL(window.location.href).searchParams.get('product');
    const requested = compounds.find((product) => product.id === id);
    input.value = requested ? requested.name : '';
    if (requested) searchAllCategories();
    applySearch();
  }

  function searchAllCategories() {
    const all = document.querySelector('#filterBar [data-category="all"]');
    if (all && selectedCategory() !== 'all') filterByCategory('all', all);
  }

  input.addEventListener('input', () => {
    clearProductParameter();
    if (input.value && clear.hidden) searchAllCategories();
    applySearch();
  });
  window.addEventListener('popstate', loadRequestedProduct);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      clearProductParameter();
      applySearch();
    }
  });
  clear.addEventListener('click', () => {
    input.value = '';
    clearProductParameter();
    applySearch();
    input.focus();
  });

  if (grid) {
    let queued = false;
    new MutationObserver(() => {
      if (applying || queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        applySearch();
      });
    }).observe(grid, { childList: true });
  }

  // Deferred product scripts can register additional vials after the first grid render.
  document.addEventListener('DOMContentLoaded', () => {
    const lateProducts = compounds.filter(product => product.pricing[0]?.regularPrice == null);
    if (!lateProducts.length) return;
    pricingApi.applyQuantityPricing(lateProducts);
    renderGrid(selectedCategory());
    applySearch();
  }, { once: true });

  loadRequestedProduct();
})();


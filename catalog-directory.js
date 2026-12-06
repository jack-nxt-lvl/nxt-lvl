(function () {
  'use strict';
  const search = document.getElementById('directorySearch');
  const count = document.getElementById('directoryCount');
  const clear = document.getElementById('directoryClear');
  const empty = document.getElementById('directoryEmpty');
  const results = document.getElementById('directoryResults');
  const format = document.getElementById('directoryFormat');
  const sort = document.getElementById('directorySort');
  const reset = document.getElementById('directoryReset');
  if (!search || !count || !clear || !empty || !results || !format || !sort || !reset || !window.NxtCatalogMatcher) return;

  const { indexText, matchesTerms } = window.NxtCatalogMatcher;
  const cards = Array.from(results.querySelectorAll('.directory-card'), card => ({
    card, words: indexText(card.dataset.search), format: card.dataset.format, cents: Number(card.dataset.cents)
  }));

  function filter() {
    const query = search.value.trim();
    const category = format.value;
    let shown = 0;
    for (const entry of cards) {
      const { card, words } = entry;
      card.hidden = Boolean(category && entry.format !== category) || !matchesTerms(words, query);
      if (!card.hidden) shown++;
    }
    count.textContent = shown + (shown === 1 ? ' product' : ' products') + (query || category ? ' found' : '');
    clear.hidden = !query;
    empty.hidden = shown !== 0;
  }

  function sortResults() {
    const choice = sort.value;
    const ordered = choice === 'name'
      ? cards
      : [...cards].sort((a, b) => choice === 'price-low' ? a.cents - b.cents : b.cents - a.cents);
    results.append(...ordered.map(entry => entry.card));
  }

  function clearSearch() {
    search.value = '';
    filter();
    search.focus();
  }

  function restore() {
    filter();
    sortResults();
  }

  search.closest('.directory-search').hidden = false;
  search.addEventListener('input', filter);
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && search.value) clearSearch();
  });
  clear.addEventListener('click', clearSearch);
  reset.addEventListener('click', () => {
    format.value = '';
    clearSearch();
  });
  format.addEventListener('change', filter);
  sort.addEventListener('change', sortResults);
  window.addEventListener('pageshow', restore);
  restore();
})();

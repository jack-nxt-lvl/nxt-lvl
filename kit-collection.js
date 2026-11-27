(function () {
  'use strict';
  if (!window.NxtCartStorage) return;
  const grid = document.querySelector('.kit-collection main');
  if (!grid) return;
  grid.querySelectorAll('form[data-kit-index] button').forEach(button => {
    button.textContent = 'Add kit to cart';
    button.setAttribute('aria-label', button.getAttribute('aria-label').replace('Choose', 'Add') + ' to cart');
  });
  grid.addEventListener('submit', event => {
    const form = event.target.closest('form[data-kit-index]');
    if (!form) return;
    const button = form.querySelector('button');
    if (button.disabled) { event.preventDefault(); return; }
    try {
      window.NxtCartStorage.add(window.localStorage, form.elements.product.value, Number(form.dataset.kitIndex));
    } catch (_) {
      return; // Native form submission opens this exact pack in the shop.
    }
    event.preventDefault();
    button.disabled = true;
    window.location.assign('/?cart=review');
  });
  window.addEventListener('pageshow', () => {
    grid.querySelectorAll('form[data-kit-index] button:disabled').forEach(button => { button.disabled = false; });
  });
})();

(async function () {
  'use strict';

  const checkoutLink = location.hash.slice(1);
  const status = document.getElementById('link-status');
  if (location.hash) history.replaceState(null, '', location.pathname);
  if (!/^(RR-[a-f0-9]{32})\.[a-f0-9]{64}$/.test(checkoutLink)) {
    status.textContent = 'Open the private checkout link from your approval message.';
    return;
  }

  const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
  try {
    const response = await fetch('/api/gms-ach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'review', checkoutLink }),
      signal: AbortSignal.timeout(15000)
    });
    const order = await response.json();
    if (!response.ok) throw new Error(response.status < 500 ? order.error : 'Checkout is temporarily unavailable.');
    document.getElementById('order-number').textContent = order.orderId;
    const items = document.getElementById('order-items');
    for (const { name, label, quantity } of order.items) {
      const row = document.createElement('li');
      row.textContent = quantity + ' × ' + name + ' (' + label + ')';
      items.append(row);
    }
    document.getElementById('fulfillment').textContent = window.NxtFulfillment.label(order.mode) + ' · ' + money(order.shippingCents);
    if (order.discountCents) {
      const discount = document.getElementById('discount');
      discount.textContent = 'Email discount · −' + money(order.discountCents);
      discount.hidden = false;
    }
    document.getElementById('order-total').textContent = 'Total · ' + money(order.totalCents) + ' USD';
    document.getElementById('approved-order').hidden = false;
    status.hidden = true;

    const form = document.getElementById('approved-payment');
    const terms = document.getElementById('payment-terms');
    const error = document.getElementById('terms-error');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (terms.value !== 'yes') {
        error.textContent = 'Select Yes to continue to bank payment.';
        terms.focus();
        return;
      }
      error.textContent = '';
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await window.NxtGmsCheckout.start({
          checkoutLink,
          total: order.totalCents / 100,
          researchConsent: { attestation: true, policyVersion: '2026-10-17-final-sale' }
        });
      } finally {
        button.disabled = false;
      }
    });
  } catch (error) {
    status.textContent = (error.name === 'Error' ? error.message : 'Checkout could not be loaded.') +
      ' Reopen your original link or contact support.';
  }
})();

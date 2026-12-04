(async function () {
  'use strict';
  const link = location.hash.slice(1);
  if (!link) return;
  history.replaceState(null, '', location.pathname);
  const status = document.getElementById('order-status');
  if (!/^RR-[a-f0-9]{32}\.[a-f0-9]{64}$/.test(link)) {
    status.textContent = 'Open the complete order link from your approval message.';
    return;
  }
  const entry = document.getElementById('nxt-entry');
  if (entry?.open) await new Promise(resolve => window.addEventListener('nxt:entry-ready', resolve, { once: true }));
  status.textContent = 'Checking your order…';
  const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
  const labels = { shipping: 'Standard Priority Mail', overnight: 'Overnight shipping', 'local-delivery': 'Same-day local delivery', pickup: 'Local pickup' };
  try {
    const response = await fetch('https://www.nxtlvl-research.com/api/reviewed-order', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error',
      body: JSON.stringify({ link }), signal: AbortSignal.timeout(12000)
    });
    const order = await response.json();
    if (!response.ok) {
      status.textContent = response.status >= 500 ? 'Order review is temporarily unavailable. Reopen your original link to try again.' : order.error;
      return;
    }
    document.getElementById('order-number').textContent = order.orderId;
    const list = document.getElementById('order-items');
    for (const item of order.items) {
      const row = document.createElement('li');
      row.textContent = item.quantity + ' × ' + item.name + ' (' + item.label + ')';
      list.append(row);
    }
    document.getElementById('fulfillment').textContent = labels[order.mode] + ' · ' + money(order.shippingCents);
    if (order.discountCents) {
      const discount = document.getElementById('discount');
      discount.textContent = 'Discount · −' + money(order.discountCents);
      discount.hidden = false;
    }
    document.getElementById('order-total').textContent = 'Total · ' + money(order.totalCents) + ' USD';
    document.getElementById('expires').textContent = 'Link expires ' + new Date(order.expiresAt).toLocaleString() + '.';
    document.getElementById('approved-order').hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = 'Order review is temporarily unavailable. Reopen your original link to try again.';
  }
})();

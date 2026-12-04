'use strict';

const byId = id => document.getElementById(id);
const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const link = location.hash.slice(1) || sessionStorage.getItem('simulationLink');
if (location.hash) {
  sessionStorage.setItem('simulationLink', link);
  history.replaceState(null, '', location.pathname);
}
let sessionId;

async function update(action, data = {}) {
  const buttons = document.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  try {
    const response = await fetch('/mock/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link, ...data }), signal: AbortSignal.timeout(10000)
    });
    const order = await response.json();
    if (!response.ok) throw new Error(order.error);
    sessionId = order.sessionId;
    byId('order-number').textContent = order.orderId;
    byId('items').replaceChildren(...order.items.map(item => {
      const row = document.createElement('li');
      row.textContent = item.quantity + ' × ' + item.name + ' (' + item.label + ')';
      return row;
    }));
    byId('shipping').textContent = order.shipping + ' · ' + money(order.shippingCents);
    byId('order-total').textContent = 'Test total · ' + money(order.totalCents) + ' USD';
    byId('approved-order').hidden = false;
    byId('terms-form').hidden = order.status !== 'ready';
    byId('provider').hidden = order.status !== 'pending';
    byId('message').textContent = {
      ready: '', pending: '', succeeded: 'Simulated payment complete. No funds were collected.',
      declined: 'Simulated payment declined. No funds were collected.'
    }[order.status];
  } catch (error) {
    byId('message').textContent = error.message || 'Reopen the private simulation link to check the order.';
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

byId('terms-form').addEventListener('submit', event => {
  event.preventDefault();
  if (byId('payment-terms').value !== 'yes') {
    byId('message').textContent = 'Select Yes to continue with the simulation.';
    return;
  }
  update('start', { terms: true });
});
byId('success').addEventListener('click', () => update('finish', { sessionId, outcome: 'succeeded' }));
byId('decline').addEventListener('click', () => update('finish', { sessionId, outcome: 'declined' }));
update('status');

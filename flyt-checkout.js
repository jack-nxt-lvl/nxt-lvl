// Card checkout through Flyt: the server prices the order and creates a Flyt
// payment; the buyer pays in Flyt's overlay without leaving the shop. Only
// Flyt's signed webhook to /api/flyt-webhook marks the order paid.
(() => {
  if (window.NxtFlytCheckout) return;
  const FLYT_ORIGINS = ['https://pay.flyt-tech.com', 'https://flyt-vendor-app-staging.fly.dev'];

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[char]));
  }
  function cartItems() {
    try { return Array.isArray(window.cart) ? window.cart : (typeof cart !== 'undefined' && Array.isArray(cart) ? cart : []); }
    catch (_) { return []; }
  }
  function clearPaidItems(items) {
    const current = cartItems();
    for (const paid of items) {
      const index = current.findIndex(item => item.key === paid.key);
      if (index < 0) continue;
      current[index].qty -= paid.qty; if (current[index].qty <= 0) current.splice(index, 1);
    }
    try { if (typeof renderCart === 'function') renderCart(); } catch (_) {}
  }

  function loadFlyt(base) {
    if (!FLYT_ORIGINS.includes(base)) return Promise.reject(new Error('Card checkout is misconfigured. Choose another payment method.'));
    if (window.Flyt && typeof window.Flyt.openCheckout === 'function') return Promise.resolve(window.Flyt);
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = base + '/flyt.js';
      script.async = true;
      script.setAttribute('data-nxt-flyt', '1');
      script.onload = () => window.Flyt && typeof window.Flyt.openCheckout === 'function'
        ? resolve(window.Flyt) : reject(new Error('Card checkout failed to load. Please try again.'));
      script.onerror = () => reject(new Error('Card checkout failed to load. Check your connection and try again.'));
      document.head.appendChild(script);
    });
  }

  function showPaid(orderId) {
    const overlay = document.createElement('div');
    overlay.className = 'nxt-checkout-overlay';
    overlay.innerHTML = `<div class="nxt-checkout-card nxt-link-status-card" role="dialog" aria-modal="true" aria-label="Payment received"><div class="nxt-link-status-icon">✓</div><div class="nxt-checkout-kicker">Card payment</div><h2>Thank you — payment received</h2><p>Order <strong>${escapeHtml(orderId)}</strong>. A confirmation email is on its way. Contact us if it does not arrive within a few minutes.</p><button type="button">Done</button></div>`;
    overlay.querySelector('button').onclick = () => overlay.remove();
    document.body.appendChild(overlay);
    overlay.querySelector('button').focus();
  }

  function showReturned(orderId) {
    const overlay = document.createElement('div');
    overlay.className = 'nxt-checkout-overlay';
    overlay.innerHTML = `<div class="nxt-checkout-card nxt-link-status-card" role="dialog" aria-modal="true" aria-label="Card payment submitted"><div class="nxt-link-status-icon">✓</div><div class="nxt-checkout-kicker">Card payment</div><h2>Payment submitted</h2><p>Order <strong>${escapeHtml(orderId)}</strong>. We email your confirmation as soon as the card payment is confirmed. Contact us if it does not arrive within a few minutes.</p><button type="button">Done</button></div>`;
    overlay.querySelector('button').onclick = () => overlay.remove();
    document.body.appendChild(overlay);
    overlay.querySelector('button').focus();
  }

  async function post(body) {
    const response = await fetch('/api/create-flyt-payment', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
      signal:AbortSignal.timeout(30000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data.checkoutUrl !== 'string') {
      throw new Error(typeof data?.error === 'string' ? data.error : 'Card checkout could not start. Please try again or choose another payment method.');
    }
    return data;
  }

  async function start(details, items) {
    const data = await post({
      items, fulfillment:details.fulfillment, customer:details.customer, promoCode:details.promoCode,
      researchConsent:details.researchConsent, confirmedTotalCents:Math.round(details.total * 100),
    });
    const Flyt = await loadFlyt(data.flytBase);
    return new Promise(resolve => {
      Flyt.openCheckout(data.checkoutUrl, {
        onComplete() {
          clearPaidItems(items);
          window.dispatchEvent(new CustomEvent('nxt:payment-confirmed', {detail:{orderId:data.orderId}}));
          showPaid(data.orderId);
          resolve({paid:true, orderId:data.orderId});
        },
        onClose() { resolve({paid:false, orderId:data.orderId}); },
      });
    });
  }

  window.NxtFlytCheckout = { start, showPaid, showReturned };
})();

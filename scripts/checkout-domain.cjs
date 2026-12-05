// Production entry point for the payment-disabled nxtlvl-paygate Worker.
async function serveResearchDomain(request, url, hostname) {
  const head = request.method === 'HEAD';
  const read = head || request.method === 'GET';
  const plain = (message, status) => new Response(head ? null : message, {
    status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
  if (read && (url.pathname === '/health' || (hostname === 'api.nxtlvl-research.com' && url.pathname === '/'))) {
    return plain('HTTPS is ready. Payments are disabled.', 200);
  }
  const storefront = 'https://www.nxtlvl-research.com';
  async function fromStorefront(path, options) {
    try {
      const response = await fetch(storefront + path, { ...options, redirect: 'manual' });
      if (response.status < 300 || response.status >= 400) return response;
    } catch { /* Surface a retryable response when the fixed storefront is unavailable. */ }
    return plain('Order review is temporarily unavailable.', 503);
  }
  if (hostname === 'api.nxtlvl-research.com') {
    if (read && url.pathname === '/status') {
      return fromStorefront('/api/reviewed-order?connection=1', { method: request.method });
    }
    const origin = request.headers.get('Origin');
    if (url.pathname !== '/reviewed-order' || !['https://checkout.nxtlvl-research.com', storefront].includes(origin)) {
      return plain('Payments are disabled.', 403);
    }
    if (request.method === 'OPTIONS') {
      return fromStorefront('/api/reviewed-order', { method: 'OPTIONS', headers: { Origin: origin } });
    }
    if (request.method !== 'POST' || request.headers.get('Content-Type') !== 'application/json') {
      return plain('Use the private order link.', 403);
    }
    // The fixed destination accepts a single order link; it cannot initiate payment.
    return fromStorefront('/api/reviewed-order', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: request.body
    });
  }
  if (hostname !== 'checkout.nxtlvl-research.com') return plain('Payments are disabled.', 403);
  const assets = new Map([
    ['/', '/reviewed-order.html'], ['/visitor-entry.js', '/visitor-entry.js'], ['/visitor-entry.css', '/visitor-entry.css']
  ]);
  if (read && assets.has(url.pathname)) {
    // Forward only a fixed public asset. The private fragment stays in the browser.
    return fromStorefront(assets.get(url.pathname), { method: request.method });
  }
  if (url.pathname !== '/api/visitor-entry' || !['GET', 'POST'].includes(request.method)) {
    return plain('Payments are disabled.', 403);
  }
  const headers = new Headers({ Accept: 'application/json' });
  let body;
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== 'https://checkout.nxtlvl-research.com' ||
        request.headers.get('Content-Type') !== 'application/json' ||
        !/^[0-9]{1,3}$/.test(request.headers.get('Content-Length') || '') ||
        Number(request.headers.get('Content-Length')) > 256) return plain('Invalid confirmation.', 403);
    const answers = await request.json().catch(() => null);
    if (answers?.age !== 'yes' || answers?.research !== 'yes') return plain('Confirm both eligibility statements to continue.', 403);
    body = JSON.stringify({ age: 'yes', research: 'yes' });
    headers.set('Content-Type', 'application/json');
  } else if ((request.headers.get('Cookie') || '').split(';').some(value => value.trim() === '__Host-nxt-entry=v1')) {
    headers.set('Cookie', '__Host-nxt-entry=v1');
  }
  return fromStorefront('/api/visitor-entry', { method: request.method, headers, body });
}
if (typeof addEventListener === 'function') {
  addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    event.respondWith(serveResearchDomain(event.request, url, host));
  });
}
if (typeof module !== 'undefined') module.exports = { serveResearchDomain };

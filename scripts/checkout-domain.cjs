// Used by the existing nxtlvl-paygate Worker on its two branded hosts only.
async function serveResearchDomain(request, url, hostname) {
  const head = request.method === 'HEAD';
  const read = head || request.method === 'GET';
  const plain = (message, status) => new Response(head ? null : message, {
    status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
  if (read && (url.pathname === '/health' || (hostname === 'api.nxtlvl-research.com' && url.pathname === '/'))) {
    return plain('HTTPS is ready. Payments are disabled.', 200);
  }
  if (hostname !== 'checkout.nxtlvl-research.com') return plain('Payments are disabled.', 403);
  const storefront = 'https://www.nxtlvl-research.com';
  const assets = new Map([
    ['/', '/reviewed-order.html'], ['/visitor-entry.js', '/visitor-entry.js'], ['/visitor-entry.css', '/visitor-entry.css']
  ]);
  if (read && assets.has(url.pathname)) {
    // Forward only a fixed public asset. The private fragment stays in the browser.
    return fetch(storefront + assets.get(url.pathname), { method: request.method, redirect: 'error' });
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
  return fetch(storefront + '/api/visitor-entry', { method: request.method, headers, body, redirect: 'error' });
}
module.exports = { serveResearchDomain };

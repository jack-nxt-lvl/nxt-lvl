const test = require('node:test');
const assert = require('node:assert/strict');
const { serveResearchDomain } = require('../scripts/checkout-domain.cjs');
const checkout = 'https://checkout.nxtlvl-research.com';
const api = 'https://api.nxtlvl-research.com';
function request(url, options) {
  const parsed = new URL(url);
  return serveResearchDomain(new Request(url, options), parsed, parsed.hostname);
}
test('branded hosts block payment paths and POST to the public checkout without any upstream calls', async t => {
  t.mock.method(global, 'fetch', () => assert.fail('Unexpected upstream call'));
  for (const host of [checkout, api]) {
    for (const method of ['GET', 'POST', 'HEAD']) {
      assert.equal((await request(host + '/pay.php', { method })).status, 403);
    }
    assert.equal((await request(host + '/', { method: 'POST' })).status, 403);
    assert.equal((await request(host + '/health')).status, 200);
  }
  assert.equal((await request(api + '/')).status, 200);
});
test('only fixed storefront assets and the exact visitor confirmation may leave the checkout Worker', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', (url, init) => { calls.push({ url, init }); return new Response('ok'); });
  await request(checkout + '/?unexpected=test', { headers: { Cookie: 'unrelated=x' } });
  assert.equal(calls[0].url, 'https://www.nxtlvl-research.com/reviewed-order.html');
  assert.equal(calls[0].init.headers, undefined);
  const body = JSON.stringify({ age: 'yes', research: 'yes' });
  const headers = { Origin: checkout, 'Content-Type': 'application/json', 'Content-Length': String(body.length) };
  assert.equal((await request(checkout + '/api/visitor-entry', { method: 'POST', headers, body })).status, 200);
  assert.equal(calls[1].url, 'https://www.nxtlvl-research.com/api/visitor-entry');
  assert.equal(calls[1].init.body, body);
  assert.equal((await request(api + '/api/visitor-entry', { method: 'POST', headers, body })).status, 403);
  await request(checkout + '/api/visitor-entry', { headers: { Cookie:'other=private; __Host-nxt-entry=v1' } });
  assert.equal(calls[2].init.headers.get('Cookie'), '__Host-nxt-entry=v1');
  assert.equal((await request(checkout + '/api/visitor-entry', { method:'POST', headers:{...headers, Origin:'https://example.invalid'}, body })).status, 403);
  assert.equal(calls.length, 3);
});

test('approved-order requests cross the branded API with only their link and origin', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    calls.push({ url, init });
    return new Response(init.body ? await new Response(init.body).text() : null, {
      headers: { 'Access-Control-Allow-Origin': checkout }
    });
  });
  const headers = { Origin: checkout, 'Content-Type': 'application/json', Cookie: 'private=test' };
  const body = JSON.stringify({ link: 'RR-' + 'a'.repeat(32) + '.' + 'b'.repeat(64) });
  const route = api + '/reviewed-order';
  const preflight = await request(route, { method: 'OPTIONS', headers });
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), checkout);
  const response = await request(route + '?unused=1', { method: 'POST', headers, body });
  assert.equal(await response.text(), body);
  assert.equal(calls[1].url, 'https://www.nxtlvl-research.com/api/reviewed-order');
  assert.deepEqual(calls[1].init.headers, { Origin: checkout, 'Content-Type': 'application/json' });
  assert.equal((await request(route, { method: 'POST', headers: { ...headers, Origin: 'https://example.invalid' }, body })).status, 403);
  await request(api + '/status?unused=1');
  assert.equal(calls[2].url, 'https://www.nxtlvl-research.com/api/reviewed-order?connection=1');
  assert.equal(calls.length, 3);
});

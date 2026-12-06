const test = require('node:test');
const assert = require('node:assert/strict');
const { headers, redirects } = require('../vercel.json');

test('the public Vercel alias redirects to the matching canonical path', () => {
  const redirect = redirects.find(rule => rule.has?.some(condition => condition.type === 'host'));
  assert.ok(redirect);
  assert.equal(redirect.permanent, true);
  assert.equal(redirect.destination, 'https://www.nxtlvl-research.com/:path');

  assert.deepEqual(redirect.has, [{type: 'host', value: {eq: 'nxt-lvl-navy.vercel.app'}}]);

  const [, pathExpression] = redirect.source.match(/^\/:path\((.*)\)$/);
  const path = new RegExp(`^/(?:${pathExpression})$`);
  for (const page of ['/', '/catalog.html', '/research/ghk-cu-50mg.html', '/sitemap.xml']) {
    assert.match(page, path);
  }
  for (const privateRoute of ['/api', '/api/visitor-entry', '/approved-checkout.html', '/reviewed-order.html', '/entry.html', '/entry/handbook.pdf', '/_vercel/insights', '/.well-known/acme-challenge']) {
    assert.doesNotMatch(privateRoute, path);
  }
});

test('checkout and consent-only routes send noindex while the PDF itself is handled by the visitor gate', () => {
  const noindexRules = headers.filter(({headers: fields}) => fields.some(({key, value}) => key === 'X-Robots-Tag' && /^noindex\b/.test(value)));
  for (const source of ['/entry.html', '/entry/:path*', '/approved-checkout.html', '/reviewed-order.html']) {
    assert.ok(noindexRules.some(rule => rule.source === source), source);
  }
  assert.equal(noindexRules.some(rule => rule.source.includes('pdf')), false);
  const gate = redirects.find(rule => rule.destination === '/entry/:page');
  assert.equal(gate.permanent, false);
  assert.deepEqual(gate.missing, [{type: 'cookie', key: '__Host-nxt-entry', value: 'v1'}]);
});

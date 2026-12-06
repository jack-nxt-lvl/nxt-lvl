const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const homepage = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const catalogOverrides = fs.readFileSync(path.join(root, 'products-data.js'), 'utf8');
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

test('homepage uses stable catalog URLs instead of cache-busting every visit', () => {
  assert.doesNotMatch(homepage, /document\.write\([^\n]*Date\.now/);
  assert.doesNotMatch(catalogOverrides, /document\.write|Date\.now\(\)/);
  assert.match(homepage, /products-data-original\.js\?v=20261128-catalog/);
  assert.match(homepage, /cjc-products\.js\?v=20261102-pricing/);
  assert.match(homepage, /products-data\.js\?v=[\w-]+"/);
});

test('catalog dependencies load in the required order and every local asset exists', () => {
  const orderedScripts = [
    'products-data-original.js?v=20261128-catalog',
    'cjc-products.js?v=20261102-pricing',
    'glutathione-product.js?v=20261110-pricing',
    'research-packages.js?v=20261127-kits',
    'premium-enhancements.js?v=20261206-seo',
    'products-data.js?v=20261206-seo',
    'catalog-search-quantity.js?v=20261206-seo',
    'customer-checkout-upgrade.js?v=20261206-refresh',
  ];
  let previous = -1;
  for (const source of orderedScripts) {
    const index = homepage.indexOf(source);
    assert.ok(index > previous, `${source} should load after its dependency`);
    assert.match(homepage.slice(homepage.lastIndexOf('<script', index), index), /\bdefer\b/);
    previous = index;
  }

  const localAssets = [
    ...homepage.matchAll(/<(?:script|link)\b[^>]*(?:src|href)=["'](\/[^"']+)["']/g),
  ].map((match) => match[1].split('?')[0]);
  for (const asset of localAssets) {
    assert.ok(fs.existsSync(path.join(root, asset)), `missing homepage asset: ${asset}`);
  }
});

test('static storefront files are cacheable and the homepage never clears browser cache', () => {
  const allHeaders = vercel.headers.flatMap((rule) => rule.headers || []);
  assert.equal(allHeaders.some((header) => header.key.toLowerCase() === 'clear-site-data'), false);

  const rootRule = vercel.headers.find((rule) => rule.source === '/');
  const jsRule = vercel.headers.find((rule) => rule.source === '/(.*).js');
  const cssRule = vercel.headers.find((rule) => rule.source === '/(.*).css');
  const cacheValue = (rule) => rule.headers.find((header) => header.key === 'Cache-Control').value;

  assert.match(cacheValue(rootRule), /s-maxage=300/);
  assert.doesNotMatch(cacheValue(rootRule), /no-store|no-cache/);
  assert.match(cacheValue(jsRule), /max-age=86400/);
  assert.match(cacheValue(cssRule), /max-age=86400/);
});

test('the static Miami hero preloads only the image matched to the viewport', () => {
  assert.doesNotMatch(homepage, /<canvas id="molBg"|function shouldAnimate\(\)/);
  assert.match(homepage, /rel="preload" href="\/assets\/miami-bay-dusk\.webp"[^>]+media="\(min-width:761px\)" fetchpriority="high"/);
  assert.match(homepage, /rel="preload" href="\/assets\/miami-bay-dusk-mobile\.webp"[^>]+media="\(max-width:760px\)" fetchpriority="high"/);
});

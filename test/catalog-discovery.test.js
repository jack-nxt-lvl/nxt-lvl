const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {catalog,build} = require('../scripts/build-catalog-pages.cjs');
const {normalizeOrder} = require('../lib/direct-payment');
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('all published material pages and directory match the checkout catalog',()=>{
 const products=catalog();
 assert.equal(products.length,27);
 for(const p of products){
  assert.equal(p.badge,'In stock',p.id);
  assert.match(p.availabilityNote,/Dispatch in 1–2 business days/,p.id);
  const html=read(p.path.slice(1));
  assert.match(html,/In stock · Ready to ship/,p.id);
  assert.match(html,new RegExp('name="product" value="'+p.id+'"'));
  assert.match(html,/<form action="\/#menu" method="get"/);
  for(const option of p.options){
   const order=normalizeOrder([{key:p.id+'::'+(option.quantity-1),qty:1}],'shipping');
   assert.equal(option.cents,order.subtotalCents,p.id);
   assert.ok(html.includes(`value="${option.quantity}" data-cents="${order.subtotalCents}"`),p.id);
  }
  assert.ok(read('catalog.html').includes(`href="${p.path}"`),p.id);
  assert.ok(read('sitemap.xml').includes('https://www.nxtlvl-research.com'+p.path),p.id);
 }
 for(const [file,html] of build())assert.equal(read(file),html,'Generated file drifted: '+file);
});

test('the directory and its schema cover the same real material pages',()=>{
 const html=read('catalog.html');
 const schema=JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1]);
 const list=schema['@graph'].find(x=>x['@type']==='ItemList');
 assert.equal(list.numberOfItems,27);
 assert.equal((html.match(/<p class="eyebrow">In stock<\/p>/g)||[]).length,27);
 assert.equal(list.itemListElement.length,27);
 assert.equal((html.match(/class="directory-card"/g)||[]).length,27);
 for(const item of list.itemListElement)assert.ok(html.includes('href="'+new URL(item.url).pathname+'"'));
 assert.doesNotMatch(html,/aggregateRating|reviewCount|"availability"/);
});

test('product links distinguish a material from blends and typed search tolerates punctuation',()=>{
 const {matchesCatalogProduct}=require('../catalog-search-quantity');
 const products=catalog();
 const bpc=products.find(p=>p.id==='bpc157-10');
 const blend=products.find(p=>p.id==='tb500-bpc157');
 assert.equal(matchesCatalogProduct(bpc,'BPC-157 — 10mg','bpc157-10'),true);
 assert.equal(matchesCatalogProduct(blend,'BPC-157 — 10mg','bpc157-10'),false);
 for(const query of ['BPC157','bpc 157','BPC-157','bpc157 10mg'])assert.equal(matchesCatalogProduct(bpc,query,null),true,query);
 assert.equal(matchesCatalogProduct(bpc,'unlisted material',null),false);
 assert.equal(matchesCatalogProduct(bpc,'',null),true);
});

test('catalog search distinguishes vial sizes and accepts size-first and unhyphenated names', () => {
 const {matchesCatalogProduct} = require('../catalog-search-quantity');
 const products = catalog();
 const find = query => products.filter(p => matchesCatalogProduct(p, query)).map(p => p.id);
 for (const query of ['50 mg GHK-Cu', 'ghkcu 50mg', 'GHK Cu 50', '50 mg ghk']) {
  assert.deepEqual(find(query), ['ghk-cu-50'], query);
 }
 assert.deepEqual(find('GHK-Cu 100mg'), ['ghk-cu-100']);
 assert.deepEqual(find('5 mg GHK-Cu'), []);
 assert.deepEqual(find('CJC with DAC'), ['cjc1295-dac-10']);
 assert.deepEqual(find('CJC no DAC'), ['cjc1295-no-dac-10']);
 assert.deepEqual(find('10,000 IU HCG'), ['hcg-10000']);
 assert.deepEqual(find('1.5 g glutathione'), ['glutathione-1500']);
 assert.deepEqual(find('unlisted material'), []);
 assert.equal(find('').length, products.length);
});

test('material pages have one price panel and no human-use offer or fabricated proof',()=>{
 for(const p of catalog()){
  const html=read(p.path.slice(1));
  assert.equal((html.match(/id="purchaseTitle"/g)||[]).length,1,p.id);
  assert.equal((html.match(/id="productPack"/g)||[]).length,1,p.id);
  assert.equal((html.match(/<h1[ >]/g)||[]).length,1,p.id);
  assert.match(html,/qualified laboratories and research organizations only/i);
  assert.doesNotMatch(html,/guaranteed results|clinically proven|99\.[0-9]+%|aggregateRating|weight.loss program/i);
 }
});

test('the batch-report cache exception follows generic HTML caching',()=>{
 const config=JSON.parse(read('vercel.json'));
 const generic=config.headers.findIndex(x=>x.source==='/(.*).html');
 const report=config.headers.findIndex(x=>x.source==='/coa.html');
 assert.ok(report>generic);
 assert.match(config.headers[report].headers[0].value,/no-store/);
 assert.match(read('404.html'),/name="robots" content="noindex,follow"/);
 assert.doesNotMatch(read('sitemap.xml'),/404\.html/);
});

test('multipack choices retain the precise material, quantity and trusted checkout total',()=>{
 const html=read('research-multipacks.html');
 const choices=[...html.matchAll(/href="(\/research\/[^"?]+)\?qty=(\d+)#purchaseTitle" aria-label="Choose [^"]+ for \$(\d+\.\d{2})"/g)];
 const idsByPath=new Map(catalog().map(product=>[product.path,product.id]));
 assert.equal(choices.length,24);
 assert.equal(new Set(choices.map(m=>m[1])).size,8);
 for(const [,url,quantity,displayed] of choices){
  const id=idsByPath.get(url);
  assert.ok(id,url);
  assert.ok([3,5,10].includes(Number(quantity)));
  const actual=normalizeOrder([{key:id+'::'+(Number(quantity)-1),qty:1}],'shipping');
  assert.equal(Math.round(Number(displayed)*100),actual.subtotalCents,id+' '+quantity);
 }
 assert.match(read('catalog.html'),/href="\/research-multipacks.html"/);
 assert.match(read('index.html'),/href="\/research-multipacks.html"/);
 assert.match(read('sitemap.xml'),/https:\/\/www.nxtlvl-research.com\/research-multipacks.html/);
 assert.doesNotMatch(html,/aggregateRating|reviewCount|"availability"|buy now|weight.loss|recovery stack|anti.aging/i);
});

// Generate public shopping information from the same catalog accepted by checkout.
// No requests, keys, customer data, or payment creation are involved in this build.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeOrder, currentProducts } = require('../lib/direct-payment');
const { buildResearchPackages } = require('../research-packages');
const { saleProduct, compareDeals } = require('../quantity-pricing');
const rates = require('../fulfillment-rates');
const productImages = require('../product-images');
const paths = require('./catalog-paths.json');
const { productText } = require('../catalog-matcher');
const seo = require('./seo-content.cjs');
const research = require('./research-content.cjs');
const visitorEntry = require('./visitor-entry-markup.cjs');
const root = path.join(__dirname, '..');
const origin = 'https://www.nxtlvl-research.com';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const esc = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = cents => '$' + (cents / 100).toFixed(2);
function catalog() {
  const context = { compounds: structuredClone(require('../products-data-original').compounds) };
  for (const file of ['cjc-products.js','pt141-product.js','bac-water-product.js','glutathione-product.js']) vm.runInNewContext(read(file), context);
  const supplemental = read('premium-enhancements.js').match(/compounds\.push\((\{"id": "slu-pp-332-10"[^\n]+)\);/);
  if (!supplemental) throw new Error('SLU-PP-332 catalog source was not found');
  if (!context.compounds.some(p => p.id === 'slu-pp-332-10')) context.compounds.push(JSON.parse(supplemental[1]));
  return context.compounds.map(p => {
    if (!paths[p.id]) throw new Error('Missing public catalog path: ' + p.id);
    const options = Array.from({length:10}, (_, i) => {
      const order = normalizeOrder([{key:p.id + '::' + i,qty:1}], 'shipping');
      const item = order.normalizedItems[0];
      return {quantity:i+1,label:item.label,cents:item.unitCents,shipping:order.shippingCents};
    });
    return {...p,path:paths[p.id],options};
  });
}
function productVisual(p) {
 const single = p.options[0];
 const regular = Math.round(p.pricing[0].price * 100);
 const standardFee = rates.OPTIONS.shipping.cents / 100;
 const standardThreshold = rates.STANDARD_FREE_ABOVE_CENTS / 100;
 const standardMessage = `Standard U.S. shipping is $${standardFee}. Free on cart subtotals over $${standardThreshold} after discounts.`;
 const freeMessage = 'This pack qualifies for free standard U.S. shipping.';
 return `<!-- product-visual:start -->
<div class="pro-product-layout">
  <header class="pro-product-copy" id="catalog-content" tabindex="-1">
    <p class="eyebrow">${esc(p.form)}</p>
    <h1>${esc(p.name)}</h1>
    <p class="product-amount">${esc(p.amount)}</p>
    ${p.badge ? `<p class="product-stock">${esc(p.badge)}</p>` : ''}
  </header>
  <figure class="pro-product-figure">
    ${productImages.image(p,{eager:true,sizes:'(max-width:560px) 85vw, (max-width:1000px) 44vw, 530px'})}
    <figcaption>${productImages.url(p.id) ? 'Illustrative packaging preview. Appearance may vary by lot.' : 'Catalog identification. Product photo pending.'}</figcaption>
  </figure>
  <section class="product-purchase" aria-labelledby="purchaseTitle">
    <div class="purchase-offer"><span>New Year’s Sale</span> <s aria-label="Regular single-vial price">${money(regular)}</s> <span>Save ${money(regular - single.cents)} per single vial</span></div>
    <h2 id="purchaseTitle">Choose a pack size</h2>
    <form action="/#menu" method="get" class="product-pack-form">
      <input type="hidden" name="product" value="${esc(p.id)}">
      <label for="productPack" class="visually-hidden">Pack size for ${esc(p.name)}</label>
      <select id="productPack" name="qty" aria-describedby="packHelp">${p.options.map(o => `<option value="${o.quantity}" data-cents="${o.cents}" data-shipping="${o.shipping}">${esc(o.label)} — ${money(o.cents)}</option>`).join('')}</select>
      <div class="pack-price" aria-live="polite" aria-atomic="true"><span>Pack total <small>USD</small></span><strong id="packTotal">${money(single.cents)}</strong><span id="packUnit">${money(single.cents)} per vial · 1 vial</span></div>
      <p id="packFulfillment" class="pack-fulfillment" role="status" data-free-message="${freeMessage}" data-standard-message="${standardMessage}">${single.shipping === 0 ? freeMessage : standardMessage}</p>
      <button class="purchase-button" type="submit"><span data-purchase-label>Review selection</span><span aria-hidden="true">→</span></button>
      <p id="packHelp">Prices include the sale and any quantity savings. You can edit your cart before payment.</p>
      <p class="purchase-note">For qualified laboratories and research organizations only. <a href="/research-eligibility.html">Check eligibility</a>.</p>
    </form>
  </section>
</div>
<!-- product-visual:end -->`;
}
function visualMetadata(html,p) {
 if (!productImages.url(p.id,960)) return html;
 const image=origin+productImages.url(p.id,960);
 return html.replace(/(<meta (?:property="og:image"|name="twitter:image") content=")[^"]*(")/g,(_,a,b)=>a+image+b).replace(/(<meta property="og:image:alt" content=")[^"]*(")/g,(_,a,b)=>a+esc('NXT LVL '+p.name+' box and vial — product mockup')+b);
}
function panel(p) {
  return `<!-- catalog-purchase:start -->
<section class="product-docs purchase-assurance" aria-labelledby="fulfillmentTitle">
  <h2 id="fulfillmentTitle">Shipping, pickup &amp; payment</h2>
  ${p.availabilityNote ? `<p class="purchase-availability">${esc(p.availabilityNote)}</p>` : ''}
  <ul>
    <li><strong>U.S. shipping</strong><span>Standard ${money(rates.OPTIONS.shipping.cents)} or overnight ${money(rates.OPTIONS.overnight.cents)}. Standard shipping is free over $${rates.STANDARD_FREE_ABOVE_CENTS / 100} after discounts. Confirm overnight availability first.</span></li>
    <li><strong>South Florida fulfillment</strong><span>Free pickup by appointment. Confirm local delivery availability and address for the ${money(rates.OPTIONS['local-delivery'].cents)} option. <a href="/south-florida-research.html?material=${encodeURIComponent(p.name)}#local-inquiry">Check local availability</a>.</span></li>
    <li><strong>Order total &amp; payment</strong><span>Overnight shipping and local delivery are free over $${rates.FREE_ABOVE_CENTS / 100}. Review your final total and payment options in checkout. <a href="/how-to-order.html">Payment guide</a> · <a href="/ordering-policy.html#refunds">Final-sale policy</a></span></li>
  </ul>
</section>
${research.documents(p)}
<!-- catalog-purchase:end -->`;
}
function head(title, description, canonical, graph) {
 return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${origin}${canonical}"><meta property="og:type" content="website"><meta property="og:site_name" content="NXT LVL Research"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${origin}${canonical}"><meta property="og:image" content="${origin}/assets/miami-skyline-night.webp"><meta property="og:image:alt" content="Miami skyline at dusk — NXT LVL Research"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${origin}/assets/miami-skyline-night.webp"><meta name="theme-color" content="#080e10"><link rel="stylesheet" href="/research/research-product-seo.css"><link rel="stylesheet" href="/confidence-redesign.css?v=20261016-review"><link rel="stylesheet" href="/miami-research.css?v=20261017-night-1"><link rel="stylesheet" href="/atelier-layout.css?v=20261017-1"><link rel="stylesheet" href="/catalog-experience.css?v=20261020-1"><link rel="stylesheet" href="/storefront-pro.css?v=20261020-kpv-1"><link rel="stylesheet" href="/conversion-experience.css?v=20261102-references"><script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@graph':graph})}</script></head>`;
}
const originLinks = `<div class="catalog-provenance" role="group" aria-label="Product origin and testing"><a href="/about.html#manufacturing">Manufactured in the USA</a><a href="/about.html#aboutBusinessTitle">U.S. company</a><a href="/coa.html#reports-title">Select samples tested by BTLabs in Florida, USA ↗</a></div>`;
const nav = `<a class="catalog-skip" href="#main-content">Skip to content</a><nav aria-label="Main navigation"><a class="brand" href="/">NXT <span>LVL</span></a><a href="/#best-deals">Best Deals</a><a href="/catalog.html">All products</a><a href="/10-pack-kits.html">10-Pack Kits</a><a href="/shipping-and-payments.html">U.S. shipping</a><a href="/how-to-order.html">How to order</a><a href="/handbook.pdf" target="_blank" rel="noopener" aria-label="Handbook (PDF, opens in a new tab)">Handbook</a><a href="/about.html">About &amp; support</a><a href="/?cart=review">View cart</a></nav>`;
const footer = `<footer class="catalog-footer"><strong>NXT LVL Research</strong><p>Operated by BLUE LIGHT VENTURES LLC · South Florida.</p><p>Laboratory research only. Not for human consumption, medical, veterinary or diagnostic use.</p><div><a href="tel:+17542907210">754-290-7210</a><a href="sms:+17542907210">Text us</a><a href="https://wa.me/17542907210">WhatsApp</a><a href="mailto:payment@nxtlvl-research.com">Email support</a></div><div><a href="/about.html">About NXT LVL</a><a href="/about.html#support">Contact &amp; support</a><a href="/ordering-policy.html">Ordering policy</a><a href="/ordering-policy.html#refunds">Returns &amp; refunds</a><a href="/privacy.html">Privacy</a><a href="/research-purchasing-guide.html">Research purchasing guide</a><a href="/south-florida-research.html">Research peptides in Florida</a></div></footer>`;
function coastalNav(isDirectory) {
 return `<a class="catalog-skip" href="#catalog-content">Skip to content</a>
<nav class="coastal-nav" aria-label="Main navigation">
  <a class="coastal-brand" href="/" aria-label="NXT LVL Research home"><img src="/assets/nxt-lvl-bay-mark.png" width="240" height="116" alt=""><span><strong>NXT LVL</strong><small>Research</small></span></a>
  <div class="coastal-nav-links"><a href="/catalog.html"${isDirectory?' aria-current="page"':''}>Catalog</a><a href="/10-pack-kits.html">10-Pack Kits</a><a href="/coa.html">Lab reports</a><a href="/about.html#support">Support</a></div>
  <details class="coastal-more"><summary>More</summary><div><a href="/#best-deals">Best Deals</a><a href="/shipping-and-payments.html">U.S. shipping</a><a href="/how-to-order.html">How to order</a><a href="/about.html">About</a><a href="/handbook.pdf" target="_blank" rel="noopener" aria-label="Handbook (PDF, opens in a new tab)">Handbook</a></div></details>
  <a class="coastal-cart" href="/?cart=review">View cart</a>
</nav>`;
}
function coastalPage(html, isCollection = false) {
 return html.replace(/<link rel="stylesheet" href="\/(?:research\/research-product-seo|confidence-redesign|miami-research|atelier-layout|catalog-experience|storefront-pro|conversion-experience|coastal-catalog)\.css(?:\?[^\"]*)?">/g, '')
   .replace(/[ \t]+$/gm, '')
   .replace(/<meta name="theme-color" content="[^\"]*">/, '<meta name="theme-color" content="#f5f7f5">')
   .replace(/<body class="([^"]+)">/, (tag, classes) => classes.includes('coastal-catalog') ? tag : `<body class="${classes} coastal-catalog${isCollection ? ' coastal-collection' : ''}">`)
   .replace('</head>', '<link rel="stylesheet" href="/coastal-catalog.css?v=20261206-print-contrast"></head>');
}
function coastalCollection(html) {
 return coastalPage(html.replace(nav, coastalNav(false)).replace(/<p class="crumbs">/, '<p class="crumbs" id="catalog-content" tabindex="-1">'), true);
}
function directoryCard(p, category = false) {
 const attributes = category ? '' : ` data-search="${esc(productText(p))}" data-format="${esc(p.category)}" data-cents="${p.options[0].cents}"`;
 const destination = p.path + (category ? '#purchaseTitle' : '');
 const reference = category ? `<s aria-label="Regular price">${money(Math.round(p.pricing[0].price * 100))}</s>` : 'From';
 return `<article class="directory-card"${attributes}>
  <div class="directory-card-media"><a class="pro-card-image" href="${p.path}" tabindex="-1" aria-hidden="true">${productImages.image(p,{sizes:'(max-width:600px) 46vw, (max-width:900px) 32vw, 280px'})}</a></div>
  <div class="directory-card-info"><p class="directory-card-form">${esc(p.form)}</p><h2><a href="${p.path}">${esc(p.name)}</a></h2><p class="directory-card-amount">${esc(p.amount)}</p>${p.badge ? `<div class="directory-card-stock"><p class="eyebrow">${esc(p.badge)}</p></div>` : ''}
  <div class="directory-card-bottom"><span>${reference} <strong>${money(p.options[0].cents)}</strong> / vial</span><a href="${destination}" aria-label="View ${esc(p.name)} pack options">View options <span aria-hidden="true">→</span></a></div></div>
</article>`;
}
function newProduct(p) {
 const desc = p.seoDescription || `${p.name}: ${p.amount}, ${p.form.toLowerCase()}. Compare pack pricing, review lot documentation and confirm U.S. or South Florida delivery.`;
 const graph = [ {'@type':'WebPage',name:p.name,url:origin+p.path,description:desc,isPartOf:{'@id':origin+'/#website'}}, {'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:origin+'/'},{'@type':'ListItem',position:2,name:'Research catalog',item:origin+'/catalog.html'},{'@type':'ListItem',position:3,name:p.name,item:origin+p.path}]} ];
 return head(p.name+' Research Material | NXT LVL',desc,p.path,graph)+`<body class="miami-site product-detail catalog-pro"><main class="wrap" id="main-content">${nav}<p class="eyebrow">Laboratory research material</p><p class="crumbs"><a href="/">Home</a> / <a href="/catalog.html">Research catalog</a> / ${esc(p.name)}</p>${productVisual(p)}${panel(p)}<section><h2>Handling and material review</h2><p>The labeled amount describes the supplied material, not a dose. Request the applicable supplier storage and handling documentation, and follow your laboratory procedures. No human-use instructions are provided.</p></section>${footer}</main><script src="/product-purchase.js?v=20261020-1" defer></script></body></html>`;
}
function directory(products) {
 const sorted = [...products].sort((a,b)=>a.name.localeCompare(b.name));
 const graph = [{'@type':'CollectionPage',name:'Research material catalog',url:origin+'/catalog.html',isPartOf:{'@id':origin+'/#website'}},{'@type':'ItemList',name:'NXT LVL Research materials',numberOfItems:products.length,itemListElement:sorted.map((p,i)=>({'@type':'ListItem',position:i+1,name:p.name,url:origin+p.path}))}];
 const header = head('Research Catalog & Pack Pricing | NXT LVL Research','Browse research materials by name, vial size and format. Compare pack prices and lot reports, with nationwide shipping to eligible laboratories in all 50 states.','/catalog.html',graph);
 const cards = sorted.map(p => directoryCard(p)).join('\n');
 return coastalPage(header+`<body class="miami-site catalog-directory catalog-pro"><main class="wrap" id="main-content">${coastalNav(true)}
<header class="directory-hero" id="catalog-content" tabindex="-1">
  <div><a class="directory-sale" href="/research-peptides.html">New Year’s Sale · 25% off or more</a><h1>Research catalog</h1><p>Compare vial sizes, pack prices and lot documentation for research materials and laboratory supplies.</p></div>
</header>
${originLinks}
<div class="directory-search" hidden role="search" aria-label="Catalog filters">
  <div><label for="directorySearch">Search products</label><div class="directory-search-row"><input type="search" id="directorySearch" placeholder="Compound name or labeled amount" autocomplete="off" enterkeyhint="search" aria-controls="directoryResults"><button id="directoryClear" type="button" hidden>Clear</button></div></div>
  <div><label for="directoryFormat">Format</label><select id="directoryFormat" aria-controls="directoryResults"><option value="">All formats</option><option value="freeze-dried">Freeze-dried</option><option value="supplies">Lab supplies</option></select></div>
  <div><label for="directorySort">Sort by</label><select id="directorySort" aria-controls="directoryResults"><option value="name">Name A–Z</option><option value="price-low">Price low to high</option><option value="price-high">Price high to low</option></select></div>
</div>
<div class="directory-meta"><p id="directoryCount" role="status" aria-live="polite" aria-atomic="true">${products.length} products</p><a href="/research-eligibility.html">Purchaser requirements</a></div>
<div class="directory-grid" id="directoryResults">${cards}</div>
<div id="directoryEmpty" hidden><strong>No matching products</strong><p>Try a different name or labeled amount, or change the format.</p><button id="directoryReset" type="button">Clear filters</button></div>
<details class="directory-browse"><summary>Collections &amp; buying guides</summary>${seo.hubLinks('/catalog.html')}<div class="product-doc-links"><a href="/research-compounds.html">Research material categories</a><a href="${seo.vialComparisonPath}">GHK-Cu vial comparison</a><a href="/research-multipacks.html">Compare 3, 5 and 10-vial packs</a></div></details>
<section class="product-docs directory-help" aria-labelledby="directoryHelp"><h2 id="directoryHelp">Ordering and lot documentation</h2><p>Review <a href="/coa.html">batch reports</a>, choose a pack and check your total before payment. For local delivery, <a href="/south-florida-research.html#local-inquiry">confirm your delivery address</a> before payment.</p><div class="product-doc-links"><a href="/how-to-order.html">Read the ordering guide</a><a href="/shipping-and-payments.html">Shipping &amp; payment options</a><a href="sms:+17542907210">Text support</a></div></section>
${footer}</main><script src="/catalog-matcher.js?v=20261109" defer></script><script src="/catalog-directory.js?v=20261206" defer></script></body></html>`);
}
function bestDeals() {
 const cards = currentProducts().sort(compareDeals).slice(0,3).map(product => {
   const option = product.pricing[0];
   const regular = Math.round(option.regularPrice * 100);
   const sale = Math.round(option.price * 100);
   const savings = regular - sale;
   const url = paths[product.id] ? paths[product.id] + '#purchaseTitle' : product.path;
   return `<a class="best-deal" href="${esc(url)}">${productImages.image(product,{sizes:'76px'})}<span class="deal-details"><span class="deal-discount">${Math.floor(savings * 100 / regular)}% off</span><strong>${esc(product.name)}</strong><span class="deal-prices"><s aria-label="Regular price">${money(regular)}</s> <b>${money(sale)}</b></span><small>Save ${money(savings)} per ${product.components ? 'package' : 'vial'}</small></span></a>`;
 });
 return `<section id="best-deals" class="home-best-deals" aria-labelledby="bestDealsTitle"><h2 id="bestDealsTitle">Best Deals</h2><p>Our largest percentage discounts on a single vial or package.</p><div class="best-deal-grid">${cards.join('')}</div></section>`;
}
function featuredProductCard(p) {
  return `<article class="compound-card">
    <a class="pro-card-image" href="${p.path}" aria-label="View ${esc(p.name)}">${productImages.image(p)}</a>
    <h3 class="card-name"><a href="${p.path}">${esc(p.name)}</a></h3>
    <p class="card-aka">${esc(p.amount)} · ${esc(p.form)}</p>
    <div class="card-footer"><span class="card-price"><small><s aria-label="Regular price">${money(Math.round(p.pricing[0].price*100))}</s></small> ${money(p.options[0].cents)} <span>per vial</span></span><a href="${p.path}#purchaseTitle">View options</a></div>
  </article>`;
}
function build() {
 const products = catalog();
 const output = new Map();
 for (const p of products) {
  const file = p.path.slice(1);
  if (['cjc1295-dac-10','cjc1295-no-dac-10','pt141-10','bac-water-10ml','glutathione-1500','kpv-10'].includes(p.id) || !fs.existsSync(path.join(root,file))) { output.set(file,visualMetadata(newProduct(p),p)); continue; }
  let html = read(file);
  if (html.includes('<!-- catalog-purchase:start -->')) html = html.replace(/<!-- catalog-purchase:start -->[\s\S]*?<!-- catalog-purchase:end -->/,()=>panel(p));
  else html = html.replace(/(<div class="specs">[\s\S]*?<\/div><\/div>)/, match=>match+panel(p));
  if (!html.includes('<!-- catalog-purchase:start -->')) throw new Error('No product insertion point: '+file);
  if (!html.includes('/catalog-experience.css')) html = html.replace('</head>','<link rel="stylesheet" href="/catalog-experience.css?v=20261020-1"></head>');
  if (!html.includes('/product-purchase.js')) html = html.replace('</body>','<script src="/product-purchase.js?v=20261020-1" defer></script></body>');
  html = html.replace('class="miami-site"','class="miami-site product-detail catalog-pro"');
  html = html.replace(/<a class="catalog-skip"[^>]*>[\s\S]*?<\/a>\s*/g,'');
  html = html.replace('<main class="wrap">','<main class="wrap" id="main-content">');
  html = html.replace(/<nav[^>]*>[\s\S]*?<\/nav>/,()=>nav);
  html = html.replace(/Current stock, pack sizes and pricing are maintained in the live storefront\.|Compare pack pricing below and confirm current availability and lot documentation before payment\./g,'Compare the pack options above and review lot documentation before payment.');
  html = html.replace('Compare the pack options above and confirm current availability and lot documentation before payment.','Compare the pack options above and review lot documentation before payment.');
  html = html.replace(/<section class="catalog-detail-actions">[\s\S]*?<\/section>/,'');
  const description = `${p.name} research material: compare pack prices, labeled amount and format. Review lot documentation, U.S. shipping and confirmed South Florida delivery.`;
  html = html.replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*(")/g,(_,a,b)=>a+esc(description)+b);
  if (html.includes('<!-- product-visual:start -->')) html=html.replace(/<!-- product-visual:start -->[\s\S]*?<!-- product-visual:end -->/,()=>productVisual(p));
  else html=html.replace(/<h1>[\s\S]*?(?=<!-- catalog-purchase:start -->)/,()=>productVisual(p));
  if (!html.includes('catalog-pro')) html=html.replace('class="miami-site product-detail"','class="miami-site product-detail catalog-pro"');
  if (!html.includes('/storefront-pro.css')) html=html.replace('</head>','<link rel="stylesheet" href="/storefront-pro.css?v=20261020-kpv-1"></head>');
  output.set(file,visualMetadata(html,p));
 }
 output.set('catalog.html',directory(products));
 output.set('10-pack-kits.html',coastalCollection(kitCollection(products)));
 output.set('research-multipacks.html',coastalCollection(multipacks(products)));
 output.set('research-package-deals.html',coastalCollection(packageDeals(products)));
 let home = read('index.html').replace(/const researchPagePaths = \{[\s\S]*?\};/, 'const researchPagePaths = '+JSON.stringify(paths,null,2)+';');
 home = home.replace(/<!-- catalog-origin:start -->[\s\S]*?<!-- catalog-origin:end -->/, () => '<!-- catalog-origin:start -->'+originLinks+'<!-- catalog-origin:end -->');
 home = home.replace(/<!-- best-deals:start -->[\s\S]*?<!-- best-deals:end -->/, () => '<!-- best-deals:start -->'+bestDeals()+'<!-- best-deals:end -->');
 const featured = products.slice(0,6).map(featuredProductCard).join('\n');
 home = home.replace(/(<!-- featured-products:start -->)[\s\S]*?(<!-- featured-products:end -->)/, (_, start, end) => start+'\n'+featured+'\n'+end);
 output.set('index.html',home);
 output.set('shipping-and-payments.html',seo.shippingPolicy(read('shipping-and-payments.html'),rates));
 for (const p of products) {
  const file=p.path.slice(1);
  let html=output.get(file);
  html=html.replace(/<script src="\/cart-storage\.js[^"]*" defer><\/script>/g,'');
  html=html.replace(/<script src="\/product-purchase\.js[^"]*" defer><\/script>/g,'<script src="/cart-storage.js?v=20261102-seo" defer></script><script src="/product-purchase.js?v=20261206" defer></script>');
  if(!html.includes('/conversion-experience.css'))html=html.replace('</head>','<link rel="stylesheet" href="/conversion-experience.css?v=20261102-references"></head>');
  html=html.replace(/\/conversion-experience\.css\?v=[^" ]+/g,'/conversion-experience.css?v=20261102-references');
  html=html.replace(/<a class="catalog-skip"[^>]*>[\s\S]*?<\/a>\s*/g,'');
  html=html.replace(/<nav aria-label="Main navigation">[\s\S]*?<\/nav>/,()=>coastalNav(false));
  html=html.replace(/(<\/nav>)\s*<(p|div) class="eyebrow">[^<]*<\/\2>/, '$1');
  html=html.replace(/<footer(?: class="catalog-footer")?>[\s\S]*?<\/footer>/,()=>footer);
  if (!html.includes('<footer class="catalog-footer">')) html=html.replace('</main>',footer+'</main>');
  html=html.replace(/<aside class="local-footer"[\s\S]*?<\/aside>/,'');
  output.set(file,coastalPage(seo.enhanceProduct(html,p)));
 }
 const layout={head,nav,footer,originLinks,directoryCard};
 for(const [file,html] of seo.collectionPages(products,layout))output.set(file,coastalCollection(html));
 output.set('research-purchasing-guide.html',seo.purchasingGuide(products,layout));
 output.set(seo.vialComparisonPath.slice(1),seo.vialComparison(products,layout));
 output.set('about.html',seo.aboutPage(layout));
 const dealsStyle='<link rel="stylesheet" href="/catalog-deals.css?v=1">';
 for(const [file, html] of output) {
   if(!html.includes('/coastal-catalog.css') && html.includes('class="catalog-provenance"')) output.set(file,html.replace(dealsStyle,'').replace('</head>',dealsStyle+'</head>'));
 }
 const offerAssets='<link rel="stylesheet" href="/email-offer.css?v=1"><script src="/email-offer.js?v=20261128-checkout" defer></script>';
 for (const [file, html] of output) {
   if (file==='about.html' || file==='research-purchasing-guide.html') continue;
   output.set(file,html.replace(offerAssets,'').replace('</head>',offerAssets+'</head>'));
 }
 // Include hand-maintained pages as well as generated pages in the consent overlay.
 // Keep canonical content in the initial HTML for visitors and crawlers alike.
 const htmlFiles = [...fs.readdirSync(root).filter(file=>file.endsWith('.html')), ...fs.readdirSync(path.join(root,'research')).filter(file=>file.endsWith('.html')).map(file=>'research/'+file)];
 for (const file of new Set([...htmlFiles, ...output.keys()])) {
   if (file === 'entry.html' || file === '404.html' || file === 'approved-checkout.html') continue;
   const html = output.get(file) || read(file);
   if (/<meta[^>]+http-equiv="refresh"/i.test(html)) continue;
   output.set(file,visitorEntry.enhance(html));
 }
 output.set('sitemap.xml',seo.sitemap(output,root,products));
 return output;
}
function kitCollection(products) {
 const url = '/10-pack-kits.html';
 const title = '10-Pack Kits | NXT LVL Research';
 const description = 'Compare ten-vial kits for every catalog material and mixed kits with five vials of each product. See the full kit price and average price per vial.';
 const singles = products.slice().sort((a, b) => a.name.localeCompare(b.name));
 const pairs = currentProducts().filter(product => product.components).sort((a, b) => a.name.localeCompare(b.name));
 function card(product, mixed) {
   const index = mixed ? 1 : 9;
   const order = normalizeOrder([{key: product.id + '::' + index, qty: 1}], 'shipping');
   const item = order.normalizedItems[0];
   const contents = mixed
     ? item.components.map(part => '<li>5 × ' + esc(part.name) + '</li>').join('')
     : '<li>10 vials · ' + esc(product.amount) + '</li>';
   const name = mixed ? product.name.replace(' — research pack', '') : product.name;
   const details = mixed ? '/?product=' + encodeURIComponent(product.id) + '&qty=10#menu' : product.path + '?qty=10#purchaseTitle';
   return `<article class="kit-card" id="${esc(product.id)}">
     <div class="kit-photo">${productImages.image(product, {sizes:'108px'})}</div>
     <div class="kit-info"><h3><a href="${esc(details)}"${mixed?' rel="nofollow"':''}>${esc(name)}</a></h3><ul>${contents}</ul></div>
     <div class="kit-buy"><p><strong>${money(item.unitCents)}</strong><small>${money(Math.round(item.unitCents / 10))} / vial${mixed ? ' average' : ''}</small></p>
     <form action="/#menu" method="get" data-kit-index="${index}">
       <input type="hidden" name="product" value="${esc(product.id)}"><input type="hidden" name="qty" value="10">
       <button type="submit" aria-label="Choose ten-vial kit of ${esc(name)}">Choose kit</button>
     </form></div></article>`;
 }
 const graph = [{'@type':'CollectionPage',name:'10-Pack Kits',url:origin+url,description}];
 return head(title,description,url,graph).replace('</head>','<link rel="stylesheet" href="/kit-collection.css?v=20261206"></head>') +
   `<body class="miami-site catalog-pro kit-collection"><main class="wrap" id="main-content">${nav}
   <p class="crumbs"><a href="/catalog.html">Research catalog</a> / 10-pack kits</p>
   <header class="collection-intro"><h1>10-Pack Kits</h1><p class="lead">Choose ten vials of one product or five vials each of two products. Each price is for the complete kit.</p></header>
   <div class="kit-jumps"><a href="#single-kits">Single-product kits (${singles.length})</a><a href="#mixed-kits">5 + 5 mixed kits (${pairs.length})</a></div>
   <section id="single-kits"><h2>Single-product kits</h2><div class="kit-grid">${singles.map(p=>card(p,false)).join('')}</div></section>
   <section id="mixed-kits"><h2>5 + 5 mixed kits</h2><p>Five individually labeled vials of each material. Each half is priced at its ten-vial rate.</p><div class="kit-grid">${pairs.map(p=>card(p,true)).join('')}</div></section>
   ${footer}</main><script src="/cart-storage.js?v=20261102-seo" defer></script><script src="/kit-collection.js?v=1" defer></script></body></html>`;
}

function multipacks(products) {
 const selected = ['bpc157-10','tb500-10','ghk-cu-50','mots-c','cjc1295-no-dac-10','ipamorelin','tesamorelin-10','sermorelin'].map(id=>products.find(p=>p.id===id));
 if(selected.some(p=>!p)) throw new Error('A research multipack material is missing');
 const title='Research Peptide Multipacks & Quantity Savings | NXT LVL';
 const description='Compare 3, 5 and 10-vial research multipacks with exact contents, pack totals and quantity savings. U.S. shipping and confirmed South Florida delivery.';
 const graph=[{'@type':'CollectionPage',name:'Research multipacks',url:origin+'/research-multipacks.html',description,isPartOf:{'@id':origin+'/#website'}},{'@type':'ItemList',name:'Materials with research multipack options',numberOfItems:selected.length,itemListElement:selected.map((p,i)=>({'@type':'ListItem',position:i+1,name:p.name,url:origin+p.path}))},{'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:origin+'/'},{'@type':'ListItem',position:2,name:'Research catalog',item:origin+'/catalog.html'},{'@type':'ListItem',position:3,name:'Research multipacks',item:origin+'/research-multipacks.html'}]}];
 const cards=selected.map((p,i)=>{
  const choices=[3,5,10].map(q=>{
   const option=p.options[q-1];
   const saving=p.options[0].cents*q-option.cents;
   return `<li><a class="multipack-select${q===10?' multipack-best':''}" href="${p.path}?qty=${q}#purchaseTitle" aria-label="Choose ${q} vials of ${esc(p.name)} for ${money(option.cents)}"><span class="multipack-quantity"><strong>${q} vials</strong><small>Save ${Math.round(100*saving/(p.options[0].cents*q))}% · ${money(saving)}</small></span><span class="multipack-price"><strong>${money(option.cents)}</strong><small>${money(Math.round(option.cents/q))} avg / vial</small></span><span class="multipack-arrow" aria-hidden="true">↗</span></a></li>`;
  }).join('');
  return `<article class="multipack-card" aria-labelledby="multipack-${esc(p.id)}"><div class="multipack-card-head"><a class="pro-pack-image" href="${p.path}" aria-label="View ${esc(p.name)}">${productImages.image(p,{sizes:'(max-width:380px) 86px, (max-width:760px) 106px, 128px',eager:i<2})}</a><div class="multipack-product-copy"><span class="multipack-stock">${esc(p.badge)}</span><h3 id="multipack-${esc(p.id)}"><a href="${p.path}">${esc(p.name)}</a></h3><p>${esc(p.amount)}</p><p class="multipack-baseline">Single vial <strong>${money(p.options[0].cents)}</strong></p></div></div><div class="multipack-table-label"><span>Choose your pack</span><span>Total · USD</span></div><ul class="multipack-options">${choices}</ul><div class="multipack-card-foot"><span>10 vials = lowest price per vial</span><a class="multipack-details" href="${p.path}">Details &amp; all sizes <span aria-hidden="true">↗</span></a></div></article>`;
 }).join('');
 return head(title,description,'/research-multipacks.html',graph).replace('</head>','<link rel="stylesheet" href="/research-multipacks.css?v=20261206"></head>')+`<body class="miami-site catalog-directory catalog-pro multipacks-page"><main class="wrap" id="main-content">${nav}<p class="crumbs"><a href="/catalog.html">Research catalog</a><span aria-hidden="true"> / </span>Multipacks</p><header class="collection-intro multipack-hero"><div><h1>Research multipacks</h1><p class="lead">New Year’s Sale · At least 25% off every multipack. Prices below include both the sale and quantity savings.</p><a class="multipack-browse" href="/10-pack-kits.html">Browse all 10-pack kits ↗</a> <a class="multipack-browse" href="#multipackCollection">Compare ${selected.length} materials <span aria-hidden="true">↓</span></a></div><div class="multipack-saving-panel"><p>Quantity discounts</p><div class="multipack-summary" aria-label="Quantity discounts"><div><span>3 vials</span><strong>5<small>%</small></strong><span>off</span></div><div><span>5 vials</span><strong>8<small>%</small></strong><span>off</span></div><div><span>10 vials</span><strong>Kit</strong><span>pricing</span></div></div><p class="multipack-saving-note">One product per pack. Separate, individually labeled vials.</p></div></header><div class="multipack-service-strip"><span>U.S. shipping</span><span>Local delivery by confirmation</span><a href="/shipping-and-payments.html">Free standard shipping over $200 ↗</a></div><section class="multipack-collection" id="multipackCollection" aria-labelledby="multipackCollectionTitle"><div class="multipack-collection-heading"><div><h2 id="multipackCollectionTitle">Choose a material</h2></div><a href="/research-package-deals.html">Mixed-product packages ↗</a></div><p class="multipack-intro">Select a pack to continue to the shop. Savings are compared with the same number of single vials. <a href="/research-eligibility.html">For qualified laboratory research purchasers only.</a></p><div class="multipack-grid">${cards}</div><p class="multipack-image-note">Illustrative packaging shown. Each pack contains the stated number of vials; appearance may vary by lot.</p></section><section class="product-docs"><p class="eyebrow">Need several different products?</p><h2>Request a custom quote.</h2><p><a href="/research-package-deals.html">View research packages and save 5% ↗</a></p><p>Send the product names, amounts per vial, quantities and your organization name. We can confirm batch reports, shipping and delivery details with your quote. Each material is reviewed separately; a shared order does not establish compatibility or suitability for combined use.</p><div class="product-doc-links"><a href="https://wa.me/17542907210?text=${encodeURIComponent('Hello NXT LVL Research. I would like a laboratory procurement quote. Organization: [name]. Materials, labeled amounts and quantities: [list]. Please send lot documentation and fulfillment details with the quote.')}" rel="noopener">Request a research quote ↗</a><a href="sms:+17542907210">Text 754-290-7210 ↗</a><a href="/coa.html">Review batch reports ↗</a></div></section><section class="multipack-faq" aria-labelledby="multipackFaq"><h2 id="multipackFaq">Multipack questions</h2><details><summary>What is included?</summary><p>The selected number of vials of the single material shown on the card, at its stated amount per vial. No solvent, administration supplies or additional compounds are included. Pack quantities do not describe a treatment course.</p></details><details><summary>Will every vial come from the same lot?</summary><p>Do not assume a single lot. If your laboratory requires a matched lot, confirm that requirement and request the applicable documentation before payment.</p></details><details><summary>How does shipping or local delivery work?</summary><p>U.S. standard shipping is $12; overnight is $30 when available. Confirmed South Florida delivery is $25. Standard shipping is free on merchandise totals over $200 after discounts; exactly $200 does not qualify. Overnight and local delivery are free above $475; exactly $475 does not qualify. Dispatch is normally 1–2 business days after acceptance and payment; transit time is additional. <a href="/south-florida-research.html#local-inquiry">Confirm local availability</a> before paying.</p></details><details><summary>How do I order and pay?</summary><p>Select a quantity to review the product and price in the shop, then add it to your cart. Crypto checkout accepts BTC, ETH or USDT; use only the address and network displayed by checkout. Read the <a href="/how-to-order.html">payment instructions</a> and <a href="/ordering-policy.html#refunds">final-sale policy</a> before payment.</p></details><details><summary>Can I choose a different quantity?</summary><p>Yes. Open a material's detail page for all available pack sizes. For a larger or mixed-material purchase, request a quote with your exact requirements. Availability and documentation must be confirmed.</p></details></section>${footer}</main></body></html>`;
}
function packageDeals(products) {
 const packages=buildResearchPackages(products).map(product => saleProduct(product));
 const water=products.find(p=>p.id==='bac-water-10ml');
 if(!water)throw new Error('Missing 10mL water listing');
 const byId=new Map(products.map(p=>[p.id,p]));
 const title='Research Package Deals · Save 5% | NXT LVL Research';
 const description=`Save 5% on ${packages.length} research packages. Two separate labeled vials, clear contents and automatic savings. Qualified laboratory purchasers only.`;
 const url=origin+'/research-package-deals.html';
 const graph=[{'@type':'CollectionPage',name:'Research package deals',url,description,isPartOf:{'@id':origin+'/#website'}},{'@type':'ItemList',name:'Separate-vial research packages',numberOfItems:packages.length,itemListElement:packages.map((p,i)=>({'@type':'ListItem',position:i+1,name:p.name,url:origin+p.path}))},{'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:origin+'/'},{'@type':'ListItem',position:2,name:'Research catalog',item:origin+'/catalog.html'},{'@type':'ListItem',position:3,name:'Package deals',item:url}]}];
 const cards=packages.map(p=>{
  const order=normalizeOrder([{key:p.id+'::0',qty:1}],'shipping');
  if(order.subtotalCents!==p.packageCents)throw new Error('Package checkout price mismatch: '+p.id);
  return `<article class="deal-card" id="${p.id}"><figure class="deal-product-visual">${productImages.image(p,{sizes:'(max-width:720px) 90vw, 540px'})}<figcaption>Illustrative packaging · two separate vials</figcaption></figure><p class="deal-badge">In stock · Save 5% · 2 separate vials</p><h2>${esc(p.name.replace(' — research pack',''))}</h2>${p.comparison ? `<p>${esc(p.comparison)}</p>` : ''}<ul class="deal-contents">${p.components.map(c=>`<li><span>1 vial</span><a href="${byId.get(c.productId).path}">${esc(c.name)}</a><small>${esc(c.amount)} · individually labeled</small></li>`).join('')}</ul><div class="deal-pricing"><p>Purchased separately <span>${money(p.singlesCents)}</span></p><p class="deal-total"><span>Sale price <s>${money(Math.round(p.pricing[0].regularPrice*100))}</s></span><strong>${money(p.packageCents)}</strong></p><p class="deal-saving">You save ${money(p.savingsCents)} · applied automatically</p></div><form action="/#menu" method="get"><input type="hidden" name="product" value="${esc(p.id)}"><button class="deal-select" type="submit" aria-label="Choose ${esc(p.name)} for ${money(p.packageCents)}">Choose this package <span aria-hidden="true">↗</span></button></form><p class="deal-note">In stock. One vial of each listed material. Review lot documentation before payment.</p></article>`;
 }).join('');
 return head(title,description,'/research-package-deals.html',graph).replace('</head>','<link rel="stylesheet" href="/research-package-deals.css?v=20261206-search"></head>')+`<body class="miami-site catalog-directory catalog-pro package-deals-page"><main class="wrap" id="main-content">${nav}<p class="crumbs"><a href="/catalog.html">Research catalog</a> / Package deals</p><header class="collection-intro"><h1>Research package deals</h1><p class="lead">New Year’s Sale · Save at least 25% on every research package. Each includes two separate, individually labeled vials. Your package price carries into the cart automatically.</p><div class="deal-benefits"><span>5% below individual single-vial prices</span><span>No coupon needed</span><span>Exact contents listed</span></div></header><p class="deal-intro"><a href="/10-pack-kits.html#mixed-kits">Shop 5 + 5 mixed kits ↗</a> · <a href="/research-eligibility.html">For qualified laboratories and research organizations only.</a> These are purchasing packages. A shared purchase does not establish compatibility or suitability for combined use.</p><div class="deal-grid">${cards}</div><aside class="deal-supply" aria-labelledby="optionalWaterTitle"><div><p class="eyebrow">Optional laboratory supply</p><h2 id="optionalWaterTitle">Need 10mL bacteriostatic water?</h2><p>Sold separately at <strong>${money(water.options[0].cents)} per 10mL vial</strong>.</p><p class="deal-supply-note">Review suitability and lot documentation against your laboratory requirements. Package savings apply to the package only.</p></div><a href="${water.path}">View bacteriostatic water ↗</a></aside><section class="product-docs"><p class="eyebrow">Review each component</p><h2>Review both products before ordering.</h2><p>Match the material name, labeled amount and lot number to the documentation for each vial. A package listing does not establish purity, sterility or suitability for a particular experiment. Both components are in stock. Review the lot documentation before payment.</p><div class="product-doc-links"><a href="/coa.html">Available batch reports ↗</a><a href="/how-to-review-a-coa.html">How to review a COA ↗</a><a href="https://wa.me/17542907210?text=${encodeURIComponent('Hello NXT LVL Research. Please send lot documentation for a research package. Package: [name]. Research organization: [name].')}" rel="noopener">Confirm a package ↗</a></div></section><section class="deal-faq" aria-labelledby="dealFaq"><h2 id="dealFaq">Package questions</h2><details><summary>What does each package include?</summary><p>One vial of each of the two materials named on its card, at the individually listed amount: two separate vials in total. These are not premixed products. No solvent, administration supplies or additional materials are included. If your laboratory requires it, <a href="${water.path}">10mL bacteriostatic water</a> is available separately for ${money(water.options[0].cents)} per vial. Labeled amounts describe the supplied materials, not doses.</p></details><details><summary>How is the 5% discount calculated?</summary><p>We add the current sale prices of the two single vials, then take another 5% off and round to the nearest cent. The displayed package price already includes the discount. No coupon is needed, and it does not stack with the single-material quantity discounts.</p></details><details><summary>Can I purchase more than one package?</summary><p>Yes. Each additional package repeats the exact contents and discounted price. For several vials of the same material, compare our <a href="/research-multipacks.html">3, 5 and 10-vial multipacks</a>. For different contents, <a href="sms:+17542907210">text us for a research purchasing quote</a>.</p></details><details><summary>Do packages qualify for free shipping?</summary><p>Standard shipping is free on merchandise totals over $200 after discounts; exactly $200 does not qualify. Overnight and local delivery are free above $475; exactly $475 does not qualify. Standard U.S. shipping is $12, overnight is $30 when available, and confirmed South Florida delivery is $25. Dispatch normally takes 1–2 business days after acceptance and payment; transit is additional. <a href="/south-florida-research.html#local-inquiry">Confirm local delivery</a> before payment.</p></details><details><summary>How do I select and pay for a package?</summary><p>Choose a package, review its contents, then add it to the cart. Crypto checkout accepts BTC, ETH and USDT. Follow the address and network displayed by checkout. Read the <a href="/how-to-order.html">payment guide</a> and <a href="/ordering-policy.html#refunds">final-sale policy</a> before payment.</p></details></section>${footer}</main></body></html>`;
}
if (require.main === module) {
 const output=build();
 let stale=false;
 for (const [file,html] of output) {
  const exists=fs.existsSync(path.join(root,file));
  if (!exists || read(file)!==html) {
   if(process.argv.includes('--check')) { console.error('Regenerate: '+file);stale=true; }
   else fs.writeFileSync(path.join(root,file),html);
  }
 }
 if(stale) process.exitCode=1;
 else console.log('Catalog pages synchronized: '+output.size+' files checked.');
}
module.exports={catalog,build,panel};


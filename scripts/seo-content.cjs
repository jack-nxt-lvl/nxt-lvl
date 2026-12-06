const fs = require('node:fs');
const path = require('node:path');
const images = require('../product-images');
const research = require('./research-content.cjs');
const origin = 'https://www.nxtlvl-research.com';
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = cents => '$' + (cents / 100).toFixed(2);
const json = data => JSON.stringify(data).replace(/</g, '\\u003c');
const otherIds = new Set(['nad-500','slu-pp-332-10','hcg-5000','hcg-10000']);
const categories = [
  {path:'/research-peptides.html', title:'New Year’s Peptide Sale 2027 – 25% Off or More | NXT LVL Research', name:'Research peptides', heading:'New Year’s Peptide Sale', description:'Start your 2027 lab research early with at least 25% off research peptides. Compare vial sizes, sale prices and lot reports. Shipping to eligible labs in all 50 states.', intro:'Get an early start on your lab’s New Year’s research goals. Save at least 25% on single vials and multipacks as you plan your first 2027 orders. Choose a peptide below to compare vial sizes, check pack prices and review lot documentation. We ship to eligible labs in all 50 states.', select:p=>p.category==='freeze-dried'&&!otherIds.has(p.id)},
  {path:'/freeze-dried-research-powders.html', title:'Freeze-Dried Research Materials & Prices | NXT LVL', name:'Freeze-dried research materials', description:'Browse lyophilized research materials by compound and labeled amount. Compare current vial prices, quantity discounts and batch documentation at NXT LVL.', intro:'Freeze-dried and lyophilized describe the dry format listed for these materials. This collection includes peptide and other research materials; format alone does not establish identity, purity or suitability.', select:p=>p.category==='freeze-dried'},
  {path:'/research-supplies.html', title:'Laboratory Supplies & Bacteriostatic Water | NXT LVL', name:'Laboratory research supplies', description:'Compare 10mL bacteriostatic water single-vial and quantity-pack prices. Laboratory research only, sold separately from research materials at NXT LVL.', intro:'Supplies are sold separately from research materials and packages. Check the product composition, labeled volume and lot documentation against your laboratory requirements before ordering.', select:p=>p.category==='supplies'}
];
const hubLinks = current => `<div class="catalog-hubs" aria-label="Browse collections">${[{path:'/catalog.html',name:'All products'},...categories,{path:'/10-pack-kits.html',name:'10-Pack Kits'},{path:'/research-package-deals.html',name:'Research packages'}].map(c=>`<a href="${c.path}"${c.path===current?' aria-current="page"':''}>${c.name}</a>`).join('')}</div>`;
const breadcrumbs = (name, url, parent = {name:'Research catalog',path:'/catalog.html'}) => ({'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:origin+'/'},{'@type':'ListItem',position:2,name:parent.name,item:origin+parent.path},{'@type':'ListItem',position:3,name,item:origin+url}]});
const vialComparisonPath = '/ghk-cu-vial-comparison.html';

function vialComparison(products, {head, nav, footer}) {
  const sizes = ['ghk-cu-50', 'ghk-cu-100'].map(id => {
    const product = products.find(p => p.id === id);
    const amount = product?.amount.match(/^(\d+)\s*mg per vial$/i);
    if (!amount) throw new Error('Check the catalog label for ' + id);
    return {product, mg:Number(amount[1])};
  });
  const [small, large] = sizes;
  const title = 'GHK-Cu 50 mg vs. 100 mg | Research Vial Prices | NXT LVL';
  const description = 'Compare GHK-Cu 50 mg and 100 mg research vials by price per vial, price per labeled milligram and pack totals for the same amount of material.';
  const page = origin + vialComparisonPath;
  const image = origin + images.url(small.product.id, 960);
  const graph = [
    {'@type':'WebPage','@id':page+'#page',url:page,name:title,description,image,about:sizes.map(({product}) => ({'@id':origin+product.path+'#product'}))},
    breadcrumbs('GHK-Cu vial comparison', vialComparisonPath)
  ];
  const header = head(title,description,vialComparisonPath,graph)
    .replaceAll(origin+'/assets/miami-skyline-night.webp', image)
    .replace('Miami skyline at dusk — NXT LVL Research', 'GHK-Cu 50 mg research vial and box')
    .replace('</head>', '<link rel="stylesheet" href="/vial-comparison.css?v=1"></head>');
  const cards = sizes.map(({product, mg}) => {
    const price = product.options[0].cents;
    return `<article class="vial-option"><a class="vial-photo" href="${product.path}" aria-label="View GHK-Cu ${mg} mg">${images.image(product,{sizes:'(max-width: 540px) 120px, 210px',eager:true})}</a><div><h2>${mg} mg vial</h2><p class="vial-price">${money(price)}</p><p>${money(price/mg)} per labeled mg</p><a class="vial-link" href="${product.path}#purchaseTitle">View ${mg} mg pack prices</a></div></article>`;
  }).join('');
  function pack(size, totalMg) {
    const quantity = totalMg / size.mg;
    const option = size.product.options.find(item => item.quantity === quantity);
    if (!option) throw new Error('Missing GHK-Cu pack for ' + totalMg + ' mg');
    return option;
  }
  const rows = [1, 2, 5].map(count => {
    const total = large.mg * count;
    const cells = sizes.map(size => {
      const option = pack(size,total);
      return `<td><strong>${money(option.cents)}</strong><span>${option.quantity} ${option.quantity === 1 ? 'vial' : 'vials'}</span></td>`;
    }).join('');
    return `<tr><th scope="row">${total} mg</th>${cells}</tr>`;
  }).join('');
  const pair = pack(small,large.mg);
  const single = pack(large,large.mg);
  return header+`<body class="miami-site catalog-pro vial-comparison"><main class="wrap" id="main-content">${nav}
    <header class="vial-intro"><p class="eyebrow">Laboratory purchasing guide</p><h1>GHK-Cu 50 mg vs. 100 mg</h1>
    <p class="lead">For ${large.mg} mg of labeled material, one ${large.mg} mg vial costs <strong>${money(single.cents)}</strong>. A pack of ${pair.quantity} separately labeled ${small.mg} mg vials costs <strong>${money(pair.cents)}</strong> after the quantity discount.</p></header>
    <div class="vial-options">${cards}</div>
    <section class="vial-totals" aria-labelledby="totals-title"><h2 id="totals-title">Compare equal amounts</h2>
    <table><caption>Merchandise totals in USD, including pack discounts. Shipping and tax are separate.</caption><thead><tr><th scope="col">Total labeled amount</th><th scope="col">${small.mg} mg vials</th><th scope="col">${large.mg} mg vials</th></tr></thead><tbody>${rows}</tbody></table></section>
    <section class="vial-docs"><h2>Check the lot before choosing a size</h2><p>The label gives the amount per vial. For either size, ask for the lot number and its certificate of analysis to review identity and purity. If your laboratory requires several vials from one lot, confirm that before ordering.</p><p><a href="/coa.html">Request a lot report</a> · <a href="/shipping-and-payments.html">Shipping fees and timing</a> · <a href="/south-florida-research.html">Miami and Fort Lauderdale fulfillment</a></p></section>
    ${footer}</main></body></html>`;
}

function enhanceProduct(html, p) {
  const parent = categories.find(group => group.select(p));
  const label = p.name.replace(' — ',' ').replace(/(\d)(mg|mL|IU)\b/gi,'$1 $2');
  const title = label + (p.category === 'supplies' ? ' | Laboratory Supplies' : ' Research Vial') + ' | NXT LVL';
  const trail = `<p class="crumbs"><a href="/">Home</a> / <a href="${parent.path}">${esc(parent.name)}</a> / ${esc(p.name)}</p>`;
  html = html.replace(/<(p|div) class="crumbs">[\s\S]*?<\/\1>/g,'');
  html = html.replace('<!-- product-visual:start -->', () => trail+'<!-- product-visual:start -->');
  const description = `${label} from ${money(p.options[0].cents)} per vial. Compare quantity prices, specifications and lot documentation. Laboratory research only; U.S. shipping.`;
  html = html.replace(/<title>[\s\S]*?<\/title>/, '<title>'+esc(title)+'</title>')
    .replace(/(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*(")/g,(_,a,b)=>a+esc(title)+b)
    .replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*(")/g,(_,a,b)=>a+esc(description)+b);
  const url = origin+p.path;
  const graph = [
    {'@type':'WebPage','@id':url+'#page',name:title,url,description,isPartOf:{'@id':origin+'/#website'},mainEntity:{'@id':url+'#product'},citation:research.get(p.id).sources.map(key=>research.sources[key][0])},
    {'@type':'Product','@id':url+'#product',name:p.name,description,sku:p.id,url,image:[origin+images.url(p.id,960)],brand:{'@type':'Brand',name:'NXT LVL Research'},category:p.category==='supplies'?'Laboratory research supplies':'Laboratory research materials',additionalProperty:[{'@type':'PropertyValue',name:'Labeled amount per vial',value:p.amount},{'@type':'PropertyValue',name:'Format',value:p.form}],offers:{'@type':'Offer',url,price:(p.options[0].cents/100).toFixed(2),priceCurrency:'USD',priceSpecification:{'@type':'UnitPriceSpecification',priceType:'https://schema.org/StrikethroughPrice',price:Number(p.pricing[0].price).toFixed(2),priceCurrency:'USD'},itemCondition:'https://schema.org/NewCondition',...(p.badge==='In stock'?{availability:'https://schema.org/InStock'}:{}),seller:{'@id':origin+'/#organization'}}},
    breadcrumbs(p.name,p.path,parent)
  ];
  html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g,'');
  html = html.replace('</head>',`<script type="application/ld+json">${json({'@context':'https://schema.org','@graph':graph})}</script></head>`);
  html = html.replace(/<!-- material-specs:start -->[\s\S]*?<!-- material-specs:end -->/g,'');
  html = html.replace(/<!-- research-reference:start -->[\s\S]*?<!-- research-reference:end -->/g,'');
  html = html.replace(/<!-- research-jumps:start -->[\s\S]*?<!-- research-jumps:end -->/g,'');
  // Replace the old generic sections; each material now has its own referenced explanation.
  html = html.replace(/<section class="section(?: catalog-detail-actions)?">[\s\S]*?<\/section>/g,'');
  html = html.replace(/<section><h2>Handling and material review<\/h2>[\s\S]*?<\/section>/g,'');
  html = html.replace('<!-- product-visual:end -->','<!-- product-visual:end --><!-- research-jumps:start --><nav class="research-jumps" aria-label="On this product page"><a href="#purchaseTitle">Quantity &amp; price</a><a href="#research-overview">Research reference</a><a href="#docsTitle">Lot documentation</a></nav><!-- research-jumps:end -->');
  const sizeLink = ['ghk-cu-50','ghk-cu-100'].includes(p.id)
    ? `<p><a href="${vialComparisonPath}">Compare GHK-Cu 50 mg and 100 mg vial prices</a></p>` : '';
  const specs = `<!-- material-specs:start --><section class="product-docs" aria-labelledby="materialSpecs"><h2 id="materialSpecs">Material &amp; purchase details</h2>${sizeLink}<dl class="product-specs"><div><dt>Catalog reference</dt><dd>${esc(p.id)}</dd></div><div><dt>Labeled amount</dt><dd>${esc(p.amount)}</dd></div><div><dt>Supplied format</dt><dd>${esc(p.form)}</dd></div><div><dt>Single-vial price</dt><dd>${money(p.options[0].cents)} USD</dd></div><div><dt>Quantity options</dt><dd>1–10 vials; select a pack for quantity savings</dd></div><div><dt>Documentation</dt><dd><a href="/coa.html">Request the report for the offered lot</a></dd></div></dl><p>Labeled amounts describe the supplied material, not a dose. Compare vial count, total pack price and the report for each lot. <a href="/research-purchasing-guide.html">Read the research purchasing guide ↗</a></p>${hubLinks(null)}</section><!-- material-specs:end -->`;
  return html.replace('<!-- catalog-purchase:end -->','<!-- catalog-purchase:end -->'+research.render(p)+specs);
}
function collectionPages(products,{head,nav,footer,originLinks,directoryCard}) {
  const result = new Map();
  for (const c of categories) {
    const selected = products.filter(c.select).sort((a,b)=>a.name.localeCompare(b.name));
    const graph = [{'@type':'CollectionPage',name:c.heading || c.name,url:origin+c.path,description:c.description,isPartOf:{'@id':origin+'/#website'}},breadcrumbs(c.name,c.path),{'@type':'ItemList',name:c.name,numberOfItems:selected.length,itemListElement:selected.map((p,i)=>({'@type':'ListItem',position:i+1,name:p.name,url:origin+p.path}))}];
    const cards = selected.map(p => directoryCard(p, true)).join('\n');
    result.set(c.path.slice(1), head(c.title,c.description,c.path,graph)+`<body class="miami-site catalog-directory catalog-pro"><main class="wrap" id="main-content">${nav}
<p class="crumbs"><a href="/">Home</a> / <a href="/catalog.html">Research catalog</a> / ${esc(c.name)}</p>
<header class="collection-intro"><p class="eyebrow">Laboratory research only</p><h1>${esc(c.heading || c.name)}</h1><p class="lead">${c.intro}</p></header>
${originLinks}
<div class="collection-navigation">${hubLinks(c.path)}</div>
<div class="nxt-value-line"><span>${selected.length} ${selected.length === 1 ? 'material' : 'materials'}</span><span>At least 25% off every pack</span><a href="/shipping-and-payments.html">Free standard U.S. shipping over $200 after discounts</a></div>
<div class="directory-grid">${cards}</div>
${c.path==='/research-peptides.html' ? research.categoryContext() : ''}
<section class="product-docs"><h2>Compare the complete order</h2><p>Start with the exact material name, labeled amount and format. Select a pack to see the total price and average price per vial. Shipping is calculated on your discounted merchandise subtotal; local delivery requires confirmation.</p><p>Materials are for qualified laboratories and research organizations only. Not for human or veterinary use. <a href="/research-eligibility.html">Review purchaser requirements</a>.</p><div class="product-doc-links"><a href="/research-purchasing-guide.html">How to compare vial sizes and pack prices</a><a href="/how-to-review-a-coa.html">How to review a research COA</a><a href="/shipping-and-payments.html">Shipping and payment details</a></div></section>
${footer}</main></body></html>`);
  }
  return result;
}
function purchasingGuide(products,{head,nav,footer}) {
  const p=products.find(x=>x.id==='ghk-cu-50');
  const title='Compare Research Vial Sizes & Pack Prices | NXT LVL';
  const description='A practical laboratory purchasing guide: compare labeled amounts, vial quantities, pack prices, lot reports, shipping costs and research-use requirements.';
  const url='/research-purchasing-guide.html';
  const graph=[{'@type':'WebPage',name:title,url:origin+url,description,isPartOf:{'@id':origin+'/#website'}},breadcrumbs('Research purchasing guide',url)];
  return head(title,description,url,graph)+`<body class="miami-site catalog-pro"><main class="wrap" id="main-content">${nav}<p class="eyebrow">Laboratory procurement guide</p><h1>Compare the material.<br>Understand the order.</h1><p class="lead">A practical guide to vial labels, quantity pricing and the documentation to review before a research purchase.</p><div class="catalog-hubs"><a href="#labels">Read the listing</a><a href="#pricing">Compare pack pricing</a><a href="#documentation">Review lot documents</a><a href="#fulfillment">Plan fulfillment</a></div><section class="nxt-guide-section" id="labels"><h2>1. Separate material identity from vial quantity.</h2><p>A listing combines several different facts: the material name, the labeled amount in one vial, its supplied format and the number of vials in your selected pack. A larger pack changes the vial count; it does not change the stated amount in each vial.</p><p>For example, the <a href="${p.path}">GHK-Cu 50mg listing</a> states 50mg per vial. A three-vial pack contains three separately labeled vials of that listing. The <a href="/research/ghk-cu-100mg.html">100mg listing</a> has twice the labeled amount per vial. <a href="${vialComparisonPath}">Compare GHK-Cu 50 mg and 100 mg prices</a> for the same total amount of material.</p><p>Keep units exactly as listed. Do not substitute a volume in mL for an amount in mg, or treat an IU-labeled material as an equivalent mass. Request clarification when the material specification is incomplete.</p><p>A blend in one vial and a <a href="/research-package-deals.html">package of two separate vials</a> are different products. Check each component and its labeled amount; a shared order does not establish compatibility or suitability for combined use.</p></section><section class="nxt-guide-section" id="pricing"><h2>2. Compare total price and average price per vial.</h2><p>Quantity savings apply to the pack you select: two vials save 2%, three or four save 5%, five through nine save 8%, and ten-vial kits have a product-specific price. Increasing the number of an existing cart line repeats that selected pack. Choose a larger pack to receive its quantity rate.</p><div class="nxt-table-wrap"><table><caption>Worked example: ${esc(p.name)} · current catalog pricing</caption><thead><tr><th scope="col">Selected pack</th><th scope="col">Pack total</th><th scope="col">Average per vial</th><th scope="col">Savings</th></tr></thead><tbody>${[1,3,5,10].map(q=>`<tr><th scope="row">${q} vial${q===1?'':'s'}</th><td>${money(p.options[q-1].cents)}</td><td>${money(Math.round(p.options[q-1].cents/q))}</td><td>${q===1?'—':q===3?'5%':q===5?'8%':Math.round(100*(1-p.options[q-1].cents/(q*p.options[0].cents)))+'%'}</td></tr>`).join('')}</tbody></table></div><p>Average per-vial amounts are rounded for comparison. Checkout uses the displayed pack total. Research packages receive 5% off their components’ single-vial prices; package and quantity discounts do not stack.</p><p><a href="/research-multipacks.html">Compare research multipacks ↗</a></p></section><section class="nxt-guide-section" id="documentation"><h2>3. Review the documents for the offered lot.</h2><ul><li>Match the material name and lot number on the label to the report.</li><li>Check the analytical method and what was measured. A reported result for one characteristic is not a claim about every other characteristic.</li><li>Confirm that the supplied format, quantity and storage documentation meet your laboratory’s requirements.</li><li>If a report is missing, mismatched or unclear, ask for clarification before payment.</li></ul><p>A listing, image or certificate alone does not establish purity, sterility or suitability for a particular experiment. <a href="/how-to-review-a-coa.html">Read the COA review guide</a> and <a href="/coa.html">open available batch reports</a>. Product images are illustrative packaging previews.</p></section><section class="nxt-guide-section" id="fulfillment"><h2>4. Check fulfillment and the final total.</h2><p>Standard U.S. shipping is $12 and becomes free when the discounted merchandise subtotal exceeds $200. Exactly $200 does not qualify. The overnight option is $30 and confirmed South Florida delivery is $25; those options become free above $475.</p><p>Dispatch normally takes 1–2 business days after acceptance and payment; carrier transit time is additional. Confirm overnight availability or your local delivery address before paying.</p><p>Research materials and packages do not include water. If your laboratory needs it, <a href="/research/bacteriostatic-water-10ml.html">bacteriostatic water is sold separately</a> and is optional in the cart. Review its suitability and documentation independently.</p><p>Review payment availability and the final total in checkout, along with the <a href="/ordering-policy.html#refunds">final-sale policy</a>. <a href="/how-to-order.html">Read the ordering guide</a> before sending a payment.</p></section><section class="nxt-guide-section"><h2>Ready to compare listings?</h2><p><a href="/catalog.html">Browse every research material and current price ↗</a></p><p>For documentation or order questions, <a href="sms:+17542907210">text 754-290-7210</a>. Purchases are limited to legitimate laboratory research under the <a href="/research-eligibility.html">research eligibility requirements</a>.</p></section>${footer}</main></body></html>`;
}
function shippingPolicy(html, rates) {
  const threshold = rates.STANDARD_FREE_ABOVE_CENTS;
  const conditions = (orderValue, subtotal) => ({
    '@type': 'ShippingConditions',
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' },
    orderValue: { '@type': 'MonetaryAmount', currency: 'USD', ...orderValue },
    shippingRate: { '@type': 'MonetaryAmount', currency: 'USD', value: rates.feeCents('shipping', subtotal) / 100 }
  });
  return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (_, start, source, end) => {
    const data = JSON.parse(source);
    const organization = data['@graph'].find(node => node['@type'] === 'Organization');
    organization['@id'] = origin + '/#organization';
    organization.hasShippingService = {
      '@type': 'ShippingService',
      '@id': origin + '/shipping-and-payments.html#standard-shipping',
      name: 'Standard U.S. Priority Mail',
      fulfillmentType: 'https://schema.org/FulfillmentTypeDelivery',
      shippingConditions: [
        conditions({ minValue: 0, maxValue: threshold / 100 }, threshold),
        conditions({ minValue: (threshold + 1) / 100 }, threshold + 1)
      ]
    };
    return start + JSON.stringify(data, null, 2) + end;
  });
}
function sitemap(output,root,products) {
  const files = [...fs.readdirSync(root).filter(f=>f.endsWith('.html')), ...fs.readdirSync(path.join(root,'research')).filter(f=>f.endsWith('.html')).map(f=>'research/'+f), ...output.keys()].filter(f=>f.endsWith('.html'));
  const redirects = new Set(JSON.parse(fs.readFileSync(path.join(root,'vercel.json'),'utf8')).redirects.map(r=>r.source));
  const urls = new Map();
  for (const file of new Set(files)) {
    const html=output.get(file)||fs.readFileSync(path.join(root,file),'utf8');
    if (/<meta name="robots" content="[^"]*noindex/i.test(html)||redirects.has('/'+file)&&file!=='index.html') continue;
    const canonical=html.match(/<link rel="canonical" href="([^"]+)"/i)?.[1];
    if (!canonical || !canonical.startsWith(origin+'/')) continue;
    const p=products.find(p=>origin+p.path===canonical);
    urls.set(canonical,p?origin+images.url(p.id,960):null);
  }
  // Omit lastmod rather than fabricate freshness on every build.
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'+[...urls].sort(([a],[b])=>a.localeCompare(b)).map(([url,image])=>'  <url><loc>'+esc(url)+'</loc>'+(image?'<image:image><image:loc>'+esc(image)+'</image:loc></image:image>':'')+'</url>').join('\n')+'\n</urlset>\n';
}
function aboutPage({head,footer}) {
 const title='About NXT LVL Research | Contact & Customer Support';
 const description='Meet NXT LVL Research, operated by BLUE LIGHT VENTURES LLC in South Florida. Find business information, research documentation guidance and existing support contacts.';
 const url=origin+'/about.html';
 const graph=[{'@type':'AboutPage','@id':url+'#page',name:title,url,description,about:{'@id':origin+'/#organization'},isPartOf:{'@id':origin+'/#website'}},{'@type':'Organization','@id':origin+'/#organization',name:'NXT LVL Research',legalName:'BLUE LIGHT VENTURES LLC',url:origin+'/',email:'payment@nxtlvl-research.com',telephone:'+1-754-290-7210',areaServed:'US',contactPoint:{'@type':'ContactPoint',contactType:'customer support',telephone:'+1-754-290-7210',email:'payment@nxtlvl-research.com',url:url+'#support'}},{'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:origin+'/'},{'@type':'ListItem',position:2,name:'About & support',item:url}]}];
 return head(title,description,'/about.html',graph).replace('name="theme-color" content="#080e10"','name="theme-color" content="#f5f7f5"').replace('</head>','<link rel="stylesheet" href="/business-presentation.css?v=20261102-home-about"><link rel="stylesheet" href="/storefront-support.css?v=20261206-refresh"></head>')+`<body class="miami-site catalog-pro about-page support-refresh"><main class="wrap" id="main-content"><a class="catalog-skip" href="#main-content">Skip to content</a><nav class="support-site-nav" aria-label="Main navigation">
  <a class="brand" href="/" aria-label="NXT LVL Research homepage"><img class="support-mark" src="/assets/nxt-lvl-bay-mark.png" alt="" width="240" height="116">NXT LVL</a>
  <div class="support-primary-links"><a href="/catalog.html">Catalog</a><a href="/10-pack-kits.html">10-Pack Kits</a><a href="/coa.html">Lab reports</a><a href="/about.html" aria-current="page">Support</a></div>
  <details><summary>More</summary><div><a href="/#best-deals">Best deals</a><a href="/shipping-and-payments.html">U.S. shipping</a><a href="/how-to-order.html">How to order</a><a href="/handbook.pdf" target="_blank" rel="noopener" aria-label="Handbook (PDF, opens in a new tab)">Handbook</a></div></details>
  <a href="/?cart=review">View cart</a>
</nav>
 <header class="about-header"><p class="home-kicker">THE BUSINESS BEHIND YOUR ORDER</p><h1>Meet NXT LVL.<br><span>Based in South Florida.</span></h1><p class="lead">NXT LVL Research is an online research supply business operated by BLUE LIGHT VENTURES LLC. Based in South Florida, we offer U.S. shipping and confirmed local delivery.</p></header>
 <dl class="about-facts"><div id="manufacturing"><dt>Manufacturing</dt><dd>All products in our catalog are manufactured in the USA.</dd></div><div><dt>Business operator</dt><dd>BLUE LIGHT VENTURES LLC</dd></div><div><dt>Service area</dt><dd>U.S. shipping · South Florida local fulfillment</dd></div><div><dt>Contact</dt><dd><a href="sms:+17542907210">754-290-7210</a><br><a href="mailto:payment@nxtlvl-research.com">payment@nxtlvl-research.com</a></dd></div></dl>
 <section class="about-section about-two-columns" aria-labelledby="aboutBusinessTitle"><div><h2 id="aboutBusinessTitle">What we offer</h2><p>Our catalog brings together research peptides, other laboratory research materials and supplies. Product pages show the labeled amount, supplied format, vial options and current prices so you can compare the exact listing before purchasing.</p><p>Materials are offered for lawful laboratory research by qualified purchasers. They are not intended for human or veterinary use. <a href="/research-eligibility.html">Review the research eligibility requirements</a>.</p><div class="about-link-row"><a href="/catalog.html">Explore the catalog ↗</a><a href="/research-purchasing-guide.html">Compare vial and pack pricing ↗</a></div></div><aside class="about-note"><h3>Review the documentation for your material.</h3><p>Available sample reports are linked in our report library. Ask for documentation that matches the material and lot being offered; a published report for a different sample is not a substitute.</p><p><a href="/coa.html">View available reports ↗</a><br><a href="/how-to-review-a-coa.html">How to review a COA ↗</a></p></aside></section>
 <section class="about-section about-two-columns" id="support" aria-labelledby="aboutSupportTitle"><div><p class="home-kicker">CONTACT &amp; CUSTOMER SUPPORT</p><h2 id="aboutSupportTitle">Reach NXT LVL directly.</h2><p>Contact us by text, WhatsApp or email for product availability, lot documentation, fulfillment arrangements and order questions.</p><div class="about-support-links"><a href="sms:+17542907210"><strong>Text 754-290-7210</strong><span>Product &amp; order questions ↗</span></a><a href="https://wa.me/17542907210"><strong>Contact us on WhatsApp</strong><span>754-290-7210 ↗</span></a><a href="mailto:payment@nxtlvl-research.com"><strong>Email customer support</strong><span>payment@nxtlvl-research.com ↗</span></a></div><p>For a time-sensitive order, contact us to confirm availability and fulfillment before paying. Local delivery requires a confirmed arrangement.</p></div><aside class="about-note"><h3>Help us identify your request.</h3><ul><li><strong>Before ordering:</strong> include the material name, labeled amount, quantity and documentation you need.</li><li><strong>Existing order:</strong> include your order reference and a short description of the question.</li><li><strong>Local delivery:</strong> confirm your service area and requested date before payment.</li></ul><p><a href="/ordering-policy.html">Read our ordering and support policy ↗</a></p></aside></section>
 <section class="about-section" aria-labelledby="aboutDeliveryTitle"><h2 id="aboutDeliveryTitle">Online across the U.S. Local in South Florida.</h2><p>Standard U.S. shipping is $12, with free standard shipping when the merchandise total is over $200 after discounts. Dispatch is normally 1–2 business days after acceptance and payment; carrier transit time is additional.</p><p>Confirmed South Florida delivery is $25. We do not operate a walk-in storefront. Check the delivery areas, available methods and full terms before arranging an order.</p><div class="about-link-row"><a href="/shipping-and-payments.html">Shipping &amp; payment details ↗</a><a href="/south-florida-research.html">Local delivery ↗</a><a href="/how-to-order.html">How to order ↗</a></div></section>
 ${footer}</main></body></html>`;
}
module.exports={shippingPolicy,vialComparison,vialComparisonPath,enhanceProduct,collectionPages,purchasingGuide,sitemap,hubLinks,aboutPage};

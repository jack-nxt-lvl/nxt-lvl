function normalizeProductSearch(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

if (typeof document !== 'undefined') (() => {
  if(typeof compounds!=="undefined"&&!compounds.some(p=>p.id==="slu-pp-332-10"))compounds.push({"id": "slu-pp-332-10", "name": "SLU-PP-332 \u2014 10mg", "category": "freeze-dried", "aka": "Laboratory research material", "protocols": [], "badge": "In stock", "availabilityNote": "In stock \u00b7 Ready to ship. Dispatch in 1\u20132 business days after acceptance and payment; transit is additional. Review lot documentation before ordering.", "tags": ["Laboratory research", "Documentation review"], "shortDesc": "SLU-PP-332, 10mg labeled vial. Request lot-specific material documentation.", "description": "SLU-PP-332 material offered for qualified laboratory research review. Confirm material identity, amount and lot-specific documentation against your laboratory requirements. Not for human or veterinary use.", "amount": "10mg per vial", "form": "Lyophilized research material", "appearance": "Research powder", "molecularFormula": "C18H14N2O2", "purity": "Refer to the lot-specific report", "warnings": "Laboratory research only. Not for human or veterinary use.", "suggestedCompanions": [], "pricing": [{"label": "1 Vial", "price": 139.0}, {"label": "5 Vials", "price": 639.4}, {"label": "10 Vials", "price": 1223.2}]});
  const menu = document.querySelector('#menu .section-header');
  if(menu&&!document.querySelector('.premium-search, .nxt-product-search')){const wrap=document.createElement('div');wrap.className='premium-search';wrap.innerHTML='<input id="premiumProductSearch" type="search" placeholder="Search compounds and research products…" aria-label="Search products">';menu.insertAdjacentElement('afterend',wrap);wrap.querySelector('input').addEventListener('input',e=>{const q=normalizeProductSearch(e.target.value);document.querySelectorAll('.compound-card').forEach(card=>{card.style.display=!q||normalizeProductSearch(card.textContent).includes(q)?'flex':'none';});});}

  const footer=document.querySelector('footer:not(.atelier-footer)');
  if(footer&&!footer.querySelector('.premium-footer-links')){const links=document.createElement('div');links.className='premium-footer-links';links.innerHTML='<a href="#menu">Products</a><a href="/how-to-order.html">How to order</a><a href="#order">Ordering</a><a href="mailto:payment@nxtlvl-research.com">Contact</a><a href="#research-disclaimer">Research Disclaimer</a>';footer.prepend(links);}
  const disclaimer=document.querySelector('.disclaimer-section');if(disclaimer)disclaimer.id='research-disclaimer';

  function steps(active){return `<div class="checkout-steps"><span class="${active>=1?'active':''}"><b>1</b>Information</span><i></i><span class="${active>=2?'active':''}"><b>2</b>Payment</span><i></i><span class="${active>=3?'active':''}"><b>3</b>Confirmation</span></div>`}
  const observer=new MutationObserver(()=>{document.querySelectorAll('body > div').forEach(el=>{if(el.dataset.premiumChecked)return;const text=el.textContent||'';if(text.includes('Choose your payment asset')){el.dataset.premiumChecked='1';const box=el.firstElementChild;if(box)box.insertAdjacentHTML('afterbegin',steps(2));}else if(text.includes('Pay directly with')){el.dataset.premiumChecked='1';const target=el.querySelector('.nxt-wallet-head');if(target)target.insertAdjacentHTML('afterend',steps(2));}})});observer.observe(document.body,{childList:true});


  if(!document.querySelector('.premium-toast')){const toast=document.createElement('div');toast.className='premium-toast';toast.setAttribute('role','status');toast.innerHTML='<span>Added to cart ✓</span><button type="button">View cart</button>';toast.querySelector('button').addEventListener('click',()=>{if(typeof closeModal==='function')closeModal();if(typeof openCart==='function')openCart();toast.classList.remove('show')});document.body.appendChild(toast);document.addEventListener('click',e=>{if(e.target.closest('.card-atc-btn,.modal-atc-btn')){toast.classList.add('show');clearTimeout(toast._hide);toast._hide=setTimeout(()=>toast.classList.remove('show'),4000)}});}
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalizeProductSearch };
}

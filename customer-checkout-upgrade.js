(() => {
  if (window.__nxtCustomerCheckoutDirectWallet) return;
  window.__nxtCustomerCheckoutDirectWallet = true;


  const CHECKOUT_DRAFT_KEY = 'nxtCheckoutDraftV1';
  const CART_STORAGE_KEY = 'nxtCartV1';
  let cardLinkConfigPromise;
  let checkoutOpening = false;

  function readCheckoutDraft(){
    try{return JSON.parse(sessionStorage.getItem(CHECKOUT_DRAFT_KEY)||'null')||{};}catch(_){return {};}
  }

  function writeCheckoutDraft(value){
    try{sessionStorage.setItem(CHECKOUT_DRAFT_KEY,JSON.stringify(value));}catch(_){}
  }

  window.addEventListener('nxt:payment-confirmed',()=>{
    try{sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);}catch(_){}
  });

  const style = document.createElement('style');
  style.textContent = `
    .nxt-checkout-overlay [hidden]{display:none!important}.nxt-checkout-card label{display:block;font-size:12px;color:#d9d7e3;line-height:1.6}.nxt-research-fields{margin:16px 0}.nxt-checkout-card textarea{width:100%;box-sizing:border-box;background:#15151f;color:white;border:1px solid #6d6088;border-radius:8px;padding:12px;font:inherit}.nxt-checkout-card a{color:#c4b5fd;text-decoration:underline}.nxt-approval-entry{margin:18px 0;padding:14px;border:1px solid #6d6088;border-radius:12px}.nxt-approval-entry summary{cursor:pointer;padding:8px}.nxt-approval-entry p{font-size:12px}.nxt-checkout-card .nxt-research-attestation{display:flex;gap:12px;margin:18px 0}.nxt-research-attestation input{width:20px!important;height:20px;min-height:20px!important;flex-shrink:0;margin-top:4px}.nxt-checkout-card select{width:100%;min-height:50px;margin:8px 0 10px;padding:12px;background:#15151f;color:white;border:1px solid #7962a7;border-radius:10px;font-size:16px}.nxt-checkout-card [aria-invalid=true]{border-color:#fca5a5}.nxt-checkout-card :focus-visible{outline:3px solid #b9f5cf;outline-offset:3px}
    .nxt-checkout-overlay{position:fixed;inset:0;z-index:1000000;background:rgba(0,0,0,.84);display:flex;align-items:center;justify-content:center;padding:18px;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    .nxt-checkout-card{width:min(680px,96vw);max-height:94vh;overflow:auto;padding:28px;border-radius:22px;border:1px solid rgba(167,139,250,.34);background:radial-gradient(circle at 50% -15%,rgba(124,58,237,.18),transparent 42%),linear-gradient(155deg,#12121b,#090910);box-shadow:0 38px 110px rgba(0,0,0,.72);color:#fff;position:relative}
    .nxt-checkout-card:before{content:'';position:absolute;inset:0 0 auto;height:3px;background:linear-gradient(90deg,#2563eb,#8b5cf6,#d946ef)}
    .nxt-checkout-kicker{color:#c4b5fd;font-size:10px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;margin-bottom:7px}.nxt-checkout-card h2{font-size:28px;margin:0 0 7px}.nxt-checkout-intro{font-size:12px;line-height:1.55;color:#a5a5b5;margin-bottom:18px}
    .nxt-fulfillment-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:18px}.nxt-fulfillment{border:1px solid rgba(255,255,255,.10);border-radius:14px;background:#15151f;padding:15px;cursor:pointer;color:#fff;text-align:left}.nxt-fulfillment.active{border-color:#8b5cf6;box-shadow:0 0 0 2px rgba(124,58,237,.14);background:rgba(124,58,237,.14)}.nxt-fulfillment strong{display:block;font-size:13px}.nxt-fulfillment span{display:block;color:#9999aa;font-size:10px;margin-top:4px}.nxt-fulfillment .price{color:#c4b5fd;font-weight:900;font-size:12px;margin-top:7px}
    .nxt-field-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.nxt-field-grid .wide{grid-column:1/-1}.nxt-checkout-card input{width:100%;min-height:48px;padding:13px 14px;background:#15151f;border:1px solid rgba(255,255,255,.10);border-radius:10px;color:#fff;font-size:13px;outline:none}.nxt-checkout-card input:focus{border-color:#8b5cf6;box-shadow:0 0 0 3px rgba(124,58,237,.13)}
    .nxt-order-summary{margin-top:16px;padding:14px 15px;border:1px solid rgba(167,139,250,.20);border-radius:12px;background:rgba(124,58,237,.06)}.nxt-summary-row{display:flex;justify-content:space-between;gap:12px;color:#aaaabd;font-size:11px;padding:4px 0}.nxt-summary-row.total{border-top:1px solid rgba(255,255,255,.08);margin-top:5px;padding-top:10px;color:#fff;font-size:15px;font-weight:900}.nxt-summary-row.total span:last-child{color:#c4b5fd}.nxt-no-tax{color:#858598;font-size:9.5px;margin-top:7px}
    .nxt-payment-choice{margin:14px 0 16px}.nxt-pay-label{display:block;margin-bottom:8px;font-size:15px;font-weight:800;color:#f5f3ff}.nxt-payment-methods{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.nxt-checkout-card .nxt-payment-method{width:100%;min-height:88px;font-size:14px}.nxt-checkout-card .nxt-payment-method b{font-size:14px}.nxt-checkout-card .nxt-payment-method span{font-size:12px;line-height:1.35}.nxt-checkout-card .nxt-payment-method em{font-size:10px}.nxt-payment-method[data-payment="card"]{grid-column:1/-1}.nxt-payment-method:disabled{opacity:.65;cursor:default}.nxt-payment-method[aria-pressed="true"]{outline:2px solid #a78bfa;outline-offset:1px}.nxt-shipping-info{margin:0 0 14px;color:#b8b6c5;font-size:12px;line-height:1.55}.nxt-shipping-info summary{cursor:pointer;min-height:36px;padding:8px 0}.nxt-shipping-info p{margin:4px 0 8px}.nxt-checkout-card .nxt-final-sale{margin:14px 0 6px;font-size:12px;line-height:1.5}.nxt-checkout-card .nxt-research-attestation{font-size:13px;line-height:1.5}
    #nxtBankFields[hidden],#nxtWalletFields[hidden]{display:none!important}
    #nxtBankFields label{display:block;margin:12px 0 5px}#nxtBankFields input,#nxtBankFields textarea,#nxtBankFields select,#nxtPaymentMethod{width:100%;box-sizing:border-box;padding:10px;border:1px solid #575165;border-radius:8px;background:#181820;color:white;font:inherit}#nxtBankFields textarea{min-height:80px}.nxt-payment-choice>strong{display:block;margin-bottom:8px;color:#fff;font-size:12px}.nxt-payment-methods{display:grid;grid-template-columns:1fr 1fr;gap:9px}.nxt-payment-method{min-height:88px;padding:13px;border:1px solid rgba(255,255,255,.10);border-radius:13px;background:#15151f;color:#fff;text-align:left;cursor:pointer}.nxt-payment-method.active{border-color:#8b5cf6;box-shadow:0 0 0 2px rgba(124,58,237,.14);background:linear-gradient(145deg,rgba(124,58,237,.18),rgba(37,99,235,.10))}.nxt-payment-method b{display:block;font-size:12px}.nxt-payment-method span{display:block;margin-top:4px;color:#a5a5b5;font-size:9.5px;line-height:1.4}.nxt-payment-method em{display:inline-block;margin-top:7px;color:#86efac;font-size:8px;font-style:normal;font-weight:900;text-transform:uppercase;letter-spacing:.55px}
    .nxt-link-options{display:none;margin-top:9px;padding:12px;border:1px solid rgba(96,165,250,.25);border-radius:12px;background:rgba(37,99,235,.07)}.nxt-link-options.show{display:block}.nxt-link-options>span{display:block;color:#cbd5e1;font-size:9.5px;line-height:1.45}.nxt-link-channels{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin-top:9px}.nxt-link-channel{min-height:46px;padding:8px 7px;border:1px solid rgba(255,255,255,.10);border-radius:9px;background:#171722;color:#c7c8d1;font-size:10px;font-weight:850;cursor:pointer}.nxt-link-channel.active{border-color:#60a5fa;background:rgba(37,99,235,.18);color:#fff;box-shadow:0 0 0 2px rgba(96,165,250,.10)}.nxt-link-channel.recommended:after{content:'RECOMMENDED';display:block;margin-top:3px;color:#86efac;font-size:6.5px;letter-spacing:.55px}.nxt-link-consent{display:none;align-items:flex-start;gap:8px;margin-top:10px;color:#aab3c2;font-size:8.5px;line-height:1.45}.nxt-link-consent.show{display:flex}.nxt-link-consent input{width:16px!important;min-height:16px!important;height:16px!important;margin-top:1px;padding:0!important;accent-color:#7c3aed}.nxt-link-provider{margin-top:9px;color:#7f8999;font-size:8px;line-height:1.45}.nxt-link-provider b{color:#b6c2d2}
    .nxt-checkout-actions{display:grid;grid-template-columns:1fr 1.7fr;gap:9px;margin-top:17px}.nxt-checkout-actions button{min-height:50px;border-radius:11px;border:0;font-weight:850;cursor:pointer}.nxt-checkout-cancel{background:#242431;color:#aaa}.nxt-checkout-continue{background:linear-gradient(100deg,#7c3aed,#9f55ff 55%,#6d28d9);color:#fff}.nxt-checkout-error{display:none;color:#fca5a5;font-size:10px;margin-top:10px}.nxt-checkout-error.show{display:block}
    .nxt-coupon{margin-top:14px}.nxt-coupon summary{cursor:pointer;min-height:44px;padding:12px 0;color:#d9d7e3;font-size:14px}
    .nxt-link-status-card{text-align:center}.nxt-link-status-icon{width:58px;height:58px;margin:0 auto 15px;display:grid;place-items:center;border-radius:18px;background:linear-gradient(145deg,#2563eb,#7c3aed);font-size:27px;box-shadow:0 15px 40px rgba(37,99,235,.28)}.nxt-link-status-card h2{margin-bottom:8px}.nxt-link-status-card p{color:#a9a9b7;font-size:12px;line-height:1.6}.nxt-link-status-card .nxt-link-order{margin:16px 0;padding:13px;border:1px solid rgba(167,139,250,.20);border-radius:11px;background:rgba(124,58,237,.07);color:#e9e2ff;font-size:11px}.nxt-link-status-card button{width:100%;min-height:50px;margin-top:15px;border:0;border-radius:11px;background:linear-gradient(100deg,#7c3aed,#9f55ff);color:#fff;font-weight:900;cursor:pointer}
    .nxt-checkout-overlay,.nxt-checkout-card,.nxt-checkout-card input{box-sizing:border-box}.nxt-checkout-card{max-height:calc(100dvh - 36px);overscroll-behavior:contain}.nxt-field-grid>*{min-width:0}
    .nxt-bank-payment-recovery{position:fixed;left:16px;bottom:max(16px,env(safe-area-inset-bottom));z-index:9990;max-width:calc(100vw - 32px);min-height:44px;padding:12px 16px;border:1px solid #a78bfa;border-radius:999px;background:#20172f;color:#fff;font-family:inherit;font-size:14px;font-weight:650;box-shadow:0 6px 24px rgba(0,0,0,.4);cursor:pointer}.nxt-bank-payment-recovery:focus-visible{outline:3px solid #b9f5cf;outline-offset:3px}
    @media(max-width:620px){.nxt-checkout-overlay{padding:10px}.nxt-checkout-card{padding:22px 16px;max-height:calc(100dvh - 20px)}.nxt-checkout-card h2{font-size:24px}.nxt-checkout-card input,.nxt-checkout-card textarea{font-size:16px}.nxt-checkout-intro,.nxt-checkout-card label{font-size:14px}.nxt-checkout-error{font-size:13px}.nxt-field-grid{grid-template-columns:1fr;gap:12px}.nxt-field-grid .wide{grid-column:auto}.nxt-payment-methods{grid-template-columns:1fr 1fr}.nxt-payment-method{min-height:96px}.nxt-link-channels{grid-template-columns:repeat(3,1fr)}.nxt-link-channel{font-size:11px}}
  `;
  document.head.appendChild(style);

  function cartItems(){
    try { return Array.isArray(window.cart) ? window.cart : (typeof cart !== 'undefined' && Array.isArray(cart) ? cart : []); }
    catch (_) { return []; }
  }

  function subtotal(){
    return cartItems().reduce((sum,item)=>sum+(Number(item.price)||0)*(Number(item.qty)||0),0);
  }

  function persistCart(){
    try{
      const compact=cartItems().map(item=>({productId:item.productId,pricingIndex:Number(String(item.key).split('::').pop()),qty:item.qty}));
      localStorage.setItem(CART_STORAGE_KEY,JSON.stringify(compact));
    }catch(_){}
  }

  function setupCartPersistence(){
    try{
      const target=cartItems();
      if(!target.length){
        const saved=JSON.parse(localStorage.getItem(CART_STORAGE_KEY)||'[]');
        const catalog=typeof compounds!=='undefined'&&Array.isArray(compounds)?compounds:[];
        if(Array.isArray(saved))saved.slice(0,50).forEach(item=>{
          const product=catalog.find(entry=>entry.id===String(item.productId||''));
          const pricingIndex=Number(item.pricingIndex);
          const option=product&&Number.isInteger(pricingIndex)?product.pricing[pricingIndex]:null;
          const qty=Math.min(20,Math.max(1,Number(item.qty)||1));
          if(product&&option)target.push({key:product.id+'::'+pricingIndex,productId:product.id,name:product.name,label:option.label,price:option.price,qty});
        });
        if(target.length&&typeof renderCart==='function')renderCart();
      }
      const items=document.getElementById('cartItems');
      if(items)new MutationObserver(persistCart).observe(items,{childList:true,subtree:true});
      persistCart();
    }catch(_){}
  }

  function loadCheckoutDependency({src,selector,marker,ready,label}){
    return new Promise((resolve,reject)=>{
      if(ready())return resolve();
      const existing=document.querySelector(selector);
      const waitForReady=()=>{
        const timer=setInterval(()=>{if(ready()){clearInterval(timer);resolve();}},50);
        setTimeout(()=>{clearInterval(timer);if(ready())resolve();else reject(new Error(`${label} failed to load.`));},5000);
      };
      if(existing){waitForReady();return;}
      const script=document.createElement('script');
      script.src=src;
      script.async=false;
      script.setAttribute(marker,'1');
      script.onload=()=>ready()?resolve():reject(new Error(`${label} failed to initialize.`));
      script.onerror=()=>reject(new Error(`${label} failed to load.`));
      document.body.appendChild(script);
    });
  }

  async function ensureDirectWallet(){
    await loadCheckoutDependency({
      src:'/direct-wallet-checkout.js?v=20261128-catalog-retirement',
      selector:'script[data-nxt-direct-wallet],script[src*="direct-wallet-checkout.js"]',
      marker:'data-nxt-direct-wallet',
      ready:()=>typeof window.startDirectWalletCheckout==='function',
      label:'Direct-wallet checkout',
    });
  }

  function loadBankCheckout(){
    return loadCheckoutDependency({src:'/gms-checkout.js?v=20261206-local-pickup',selector:'script[data-nxt-gms-ach]',marker:'data-nxt-gms-ach',ready:()=>Boolean(window.NxtGmsCheckout),label:'GMS bank checkout'});
  }

  function loadFlytCheckout(){
    return loadCheckoutDependency({src:'/flyt-checkout.js?v=20261206-flyt-card',selector:'script[data-nxt-flyt-checkout]',marker:'data-nxt-flyt-checkout',ready:()=>Boolean(window.NxtFlytCheckout),label:'Card checkout'});
  }

  function loadPreviousBankCheckout(){
    return loadCheckoutDependency({src:'/plaid-checkout.js?v=20261120-recovery',selector:'script[data-nxt-ach]',marker:'data-nxt-ach',ready:()=>Boolean(window.NxtPlaidCheckout),label:'Previous bank payment'});
  }

  function loadCardLinkConfig(){
    if(!cardLinkConfigPromise){
      const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),12000);
      cardLinkConfigPromise=fetch('/api/card-payment-link-config',{headers:{Accept:'application/json'},signal:controller.signal})
        .then(response=>response.ok?response.json():Promise.reject(new Error('Unavailable')))
        .then(data=>({cryptoAvailable:data.cryptoAvailable===true,achAvailable:data.achAvailable===true&&data.achProvider==='gms',flytAvailable:data.flytAvailable===true&&typeof data.flytBase==='string',flytBase:data.flytBase,flytMinCents:data.flytMinCents,flytMaxCents:data.flytMaxCents,achProvider:data.achProvider,available:Boolean(data.available),email:Boolean(data.email),sms:Boolean(data.sms),both:Boolean(data.both||data.email&&data.sms)}))
        .catch(()=>({cryptoAvailable:false,flytAvailable:false,available:false,email:false,sms:false,both:false}))
        .finally(()=>clearTimeout(timeout));
    }
    return cardLinkConfigPromise;
  }

  function requestId(){
    if(window.crypto&&typeof window.crypto.randomUUID==='function')return window.crypto.randomUUID();
    const bytes=new Uint8Array(16);window.crypto?.getRandomValues?.(bytes);
    return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')||`${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function compactCart(){
    return cartItems().map(item=>({key:item.key,productId:item.productId,pricingIndex:Number(String(item.key||'').split('::').pop()),qty:Number(item.qty)}));
  }

  function showCardLinkResult(data){
    const overlay=document.createElement('div');
    overlay.className='nxt-checkout-overlay';
    const destination=data.destination?` to <strong>${String(data.destination).replace(/[<>&]/g,'')}</strong>`:'';
    overlay.innerHTML=`<div class="nxt-checkout-card nxt-link-status-card" role="dialog" aria-modal="true" aria-label="Payment link sent"><div class="nxt-link-status-icon">✓</div><div class="nxt-checkout-kicker">Secure hosted checkout</div><h2>Payment link sent</h2><p>We sent your private payment link${destination}. Open that message to see the eligible payment options on Stripe's secure website. A sent link is not a payment receipt.</p><div class="nxt-link-order">${data.orderId?'Order <strong>'+String(data.orderId).replace(/[<>&]/g,'')+'</strong><br>':''}Check your confirmation email for payment status. Contact support before retrying a payment that is still processing.</div><button type="button">Done</button></div>`;
    overlay.querySelector('button').onclick=()=>overlay.remove();
    document.body.appendChild(overlay);
  }

  function showCardLinkProgress(){
    const overlay=document.createElement('div');
    overlay.className='nxt-checkout-overlay';
    overlay.innerHTML='<div class="nxt-checkout-card nxt-link-status-card" role="dialog" aria-modal="true" aria-label="Sending payment link"><div class="nxt-link-status-icon">↗</div><div class="nxt-checkout-kicker">Secure hosted checkout</div><h2>Sending your link…</h2><p>We are creating your order-specific payment link. Eligible payment options appear on Stripe\'s secure website.</p></div>';
    document.body.appendChild(overlay);
    return overlay;
  }

  function showCardLinkError(message){
    const overlay=document.createElement('div');
    overlay.className='nxt-checkout-overlay';
    overlay.innerHTML=`<div class="nxt-checkout-card nxt-link-status-card" role="dialog" aria-modal="true" aria-label="Request error"><div class="nxt-link-status-icon">!</div><div class="nxt-checkout-kicker">Request not completed</div><h2>Please try again</h2><p>${String(message||'Unable to send the secure payment link.').replace(/[<>&]/g,'')}</p><button type="button">Return to checkout</button></div>`;
    overlay.querySelector('button').onclick=()=>{overlay.remove();runCheckout();};
    document.body.appendChild(overlay);
  }

  async function requestCardLink(details){
    const id=requestId();
    const options={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:id,items:compactCart(),fulfillment:details.fulfillment,customer:details.customer,promoCode:details.promoCode,researchApprovalCode:details.researchApprovalCode,channel:details.linkChannel,smsConsent:details.smsConsent===true})};
    let response;
    try{response=await fetch('/api/create-card-payment-link',options);}catch(_){response=await fetch('/api/create-card-payment-link',options);}
    let data=await response.json().catch(()=>({}));
    if(response.status>=500){
      await new Promise(resolve=>setTimeout(resolve,450));
      response=await fetch('/api/create-card-payment-link',options);
      data=await response.json().catch(()=>({}));
    }
    if(!response.ok||data.sent!==true)throw new Error(data.error||data.message||'Your payment link has not been confirmed as sent. Please contact support before trying again.');
    return data;
  }

  async function collectCheckoutDetails(cardConfig){
    await loadCheckoutDependency({src:'/fulfillment-rates.js?v=20261206-local-pickup',selector:'script[data-nxt-fulfillment]',marker:'data-nxt-fulfillment',ready:()=>Boolean(window.NxtFulfillment),label:'Fulfillment rates'});
    const rates=window.NxtFulfillment;
    return new Promise(resolve=>{
      const draft=readCheckoutDraft();
      let fulfillment=Object.prototype.hasOwnProperty.call(rates.OPTIONS,draft.fulfillment)?draft.fulfillment:'shipping';
      const availableMethods=[...(cardConfig.flytAvailable?['card']:[]),...(cardConfig.achAvailable?['ach']:[]),...(cardConfig.cryptoAvailable?['crypto']:[])];
      let preferredMethod = cardConfig.flytAvailable ? undefined : draft.paymentMethod;
      let paymentMethod;
      let paymentAsset=['USDT','BTC','ETH'].includes(draft.paymentAsset)?draft.paymentAsset:'USDT';
      let linkChannel=cardConfig.both?'both':cardConfig.email?'email':'sms';
      const base=subtotal();
      let applied = null;
      const netCents=()=>applied ? applied.discountedSubtotalCents : Math.round(base*100);
      const feeFor=mode=>rates.feeCents(mode,netCents())/100;
      const overlay=document.createElement('div');
      overlay.className='nxt-checkout-overlay';
      overlay.innerHTML=`<div class="nxt-checkout-card" role="dialog" aria-modal="true" aria-labelledby="researchReviewTitle">
        <div class="nxt-checkout-kicker">Secure guest checkout · No account needed</div>
        <h2 id="researchReviewTitle">Checkout</h2>
        <p class="nxt-checkout-intro">Choose how to pay and receive your order, then review the total. You won't be charged on this screen.</p>
        <section class="nxt-payment-choice" aria-label="Payment options">
          <strong class="nxt-pay-label">Choose a payment method</strong>
          <div class="nxt-payment-methods" role="group" aria-label="Payment method">
            ${cardConfig.flytAvailable ? '<button type="button" class="nxt-payment-method" data-payment="card" aria-pressed="false"><b>Debit card or credit card</b><span>Pay in a secure window. Review the card handling fee before paying.</span><em>Recommended</em></button>' : ''}
            ${cardConfig.achAvailable ? '<button type="button" class="nxt-payment-method" data-payment="ach" aria-pressed="false"><b>Bank account · ACH</b><span>Pay directly from your U.S. checking or savings account.</span><em hidden>Recommended</em></button>' : ''}
            ${cardConfig.cryptoAvailable ? '<button type="button" class="nxt-payment-method" data-payment="crypto" aria-pressed="false"><b>Cryptocurrency</b><span>Pay with USDT, Bitcoin or Ethereum.</span></button>' : ''}
          </div>
        </section>
        <details class="nxt-shipping-info"><summary>Have an approved PayGate order?</summary><p>Open the private link in your approval message to view your order. PayGate payments are currently disabled. <a href="https://checkout.nxtlvl-research.com/" target="_blank" rel="noopener noreferrer">Order review and support</a></p></details>
        <div class="nxt-fulfillment-grid" role="group" aria-label="Shipping, delivery or pickup">
          ${Object.entries(rates.OPTIONS).map(([mode,option])=>`<button type="button" class="nxt-fulfillment" data-mode="${mode}" aria-pressed="false"><strong>${option.label}</strong><span>${option.note}</span><span class="price">${feeFor(mode)===0?'Free':'$'+feeFor(mode).toFixed(2)}</span></button>`).join('')}
        </div><p class="nxt-shipping-info" id="nxtPickupPaymentNote" role="status" hidden></p><details class="nxt-shipping-info"><summary>Shipping, delivery &amp; pickup details</summary><p>Local pickup is free on every order. <a href="sms:+17542907210">Text 754-290-7210</a> to confirm the pickup location and time. Standard U.S. shipping is free above $200 after discounts. Overnight and local delivery are free above $475. Exactly $200 and $475 do not qualify for those thresholds. Local delivery and overnight availability must be confirmed before payment. <a href="/ordering-policy.html#fulfillment" target="_blank" rel="noopener">Full shipping policy</a>.</p></details>
        <div class="nxt-field-grid"><input id="nxtName" class="wide" autocomplete="name" placeholder="Full name *"><input id="nxtEmail" type="email" inputmode="email" enterkeyhint="next" autocomplete="email" placeholder="Email *"><input id="nxtPhone" type="tel" inputmode="tel" enterkeyhint="next" autocomplete="tel" placeholder="Phone number *"></div>
        <div class="nxt-address-fields"><div class="nxt-field-grid" style="margin-top:8px"><input id="nxtAddress" class="wide" autocomplete="street-address" placeholder="Street address *"><input id="nxtUnit" autocomplete="address-line2" placeholder="Apt / Unit"><input id="nxtCity" autocomplete="address-level2" placeholder="City *"><input id="nxtState" autocomplete="address-level1" autocapitalize="characters" maxlength="2" placeholder="U.S. state code (FL, NY…) *"><input id="nxtZip" autocomplete="postal-code" inputmode="numeric" maxlength="10" placeholder="U.S. ZIP code *"></div></div>
        <details class="nxt-coupon"><summary>Have a discount code?</summary><label for="nxtPromo">Discount code</label><div class="coupon-controls"><input id="nxtPromo" type="text" maxlength="24" autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="Code from your email"><button type="button" id="nxtPromoApply">Apply</button></div><p class="coupon-status" role="status"></p></details>
        <div class="nxt-order-summary"><div class="nxt-summary-row"><span>Subtotal</span><span>$${base.toFixed(2)}</span></div><div class="nxt-summary-row"><span>Email discount (10%)</span><span id="nxtSavings"></span></div><div class="nxt-summary-row"><span id="nxtShippingLabel">Shipping</span><span id="nxtShipping">$${feeFor(fulfillment).toFixed(2)}</span></div><div class="nxt-summary-row total"><span>Total</span><span id="nxtTotal">$${(base+feeFor(fulfillment)).toFixed(2)}</span></div><div class="nxt-no-tax">Amounts are in USD. Confirm fulfillment and any applicable tax with support before payment. This checkout does not calculate sales tax.</div></div>
        <div class="nxt-payment-choice" id="nxtWalletFields"><label for="nxtPaymentAsset"><strong>Pay directly to our wallet</strong></label><select id="nxtPaymentAsset" aria-describedby="nxtAssetNote"><option value="USDT">USDT · Ethereum (ERC-20)</option><option value="BTC">Bitcoin · Bitcoin Mainnet</option><option value="ETH">Ethereum · Ethereum Mainnet</option></select><p id="nxtAssetNote" class="nxt-checkout-intro">Next: your exact amount, receiving address and QR code. Your wallet asks you to confirm before sending.</p></div>
        <p class="nxt-checkout-intro nxt-final-sale"><strong>Final sale:</strong> No change-of-mind cancellations or returns after ordering. Your legal rights and required exceptions remain. <a href="/ordering-policy.html#refunds" target="_blank" rel="noopener">Full policy</a>.</p>
        <label class="nxt-research-attestation"><input id="nxtResearchAttestation" type="checkbox"><span>I am authorized to purchase solely for legitimate laboratory research—not human, veterinary or personal use, administration, diagnosis or treatment. I accept the <a href="/research-eligibility.html" target="_blank" rel="noopener">research eligibility</a> and <a href="/ordering-policy.html" target="_blank" rel="noopener">ordering/final-sale terms</a>, and have read the <a href="/privacy.html" target="_blank" rel="noopener">privacy notice</a>.</span></label><div class="nxt-checkout-error" role="alert"></div>
        <div class="nxt-checkout-actions"><button type="button" class="nxt-checkout-cancel">Cancel</button><button type="button" class="nxt-checkout-continue">Continue to payment →</button></div>
      </div>`;

      const shippingLabel=overlay.querySelector('#nxtShippingLabel');
      const shippingEl=overlay.querySelector('#nxtShipping');
      const totalEl=overlay.querySelector('#nxtTotal');
      const errorEl=overlay.querySelector('.nxt-checkout-error');
      const linkOptions=overlay.querySelector('.nxt-link-options');
      const smsConsent=overlay.querySelector('#nxtSmsConsent');
      const continueButton=overlay.querySelector('.nxt-checkout-continue');
      const fieldMap={name:'#nxtName',email:'#nxtEmail',phone:'#nxtPhone',address:'#nxtAddress',unit:'#nxtUnit',city:'#nxtCity',state:'#nxtState',zip:'#nxtZip'};
      Object.entries(fieldMap).forEach(([key,selector])=>{const input=overlay.querySelector(selector);if(input&&draft.customer&&draft.customer[key])input.value=draft.customer[key];});
      const contactFields = ['name', 'email', 'phone'];
      const shippingFields = ['address', 'unit', 'city', 'state', 'zip'];
      const addressSection = overlay.querySelector('.nxt-address-fields');
      function readCustomer() {
        const keys = fulfillment === 'pickup' ? contactFields : [...contactFields, ...shippingFields];
        return Object.fromEntries(keys.map(key => [key, overlay.querySelector(fieldMap[key]).value.trim()]));
      }
      const saveDraft=()=>{
        // Explicitly retain only ordinary form data, never approval codes,
        // bank details, or any consent/authorization acceptance.
        writeCheckoutDraft({fulfillment,paymentMethod,paymentAsset,customer:readCustomer()});
      };
      const pickupPaymentNote = overlay.querySelector('#nxtPickupPaymentNote');
      const refresh=()=>{
        const pickup = fulfillment === 'pickup';
        addressSection.hidden = pickup;
        const fee=feeFor(fulfillment);
        const totalCents = netCents() + Math.round(fee * 100);
        const cardInRange = totalCents >= cardConfig.flytMinCents && totalCents <= cardConfig.flytMaxCents;
        const supportedMethods = availableMethods.filter(method => method !== 'card' || (!pickup && cardInRange));
        paymentMethod = supportedMethods.includes(preferredMethod) ? preferredMethod : supportedMethods[0];
        pickupPaymentNote.hidden = !cardConfig.flytAvailable || supportedMethods.includes('card');
        if (!pickupPaymentNote.hidden) {
          const usd = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',maximumFractionDigits:0});
          const message = pickup
            ? 'Card payments require carrier tracking. Choose shipping to pay by card.'
            : 'Card payments are available for order totals from ' + usd.format(cardConfig.flytMinCents / 100) + ' to ' + usd.format(cardConfig.flytMaxCents / 100) + '.';
          if (pickupPaymentNote.textContent !== message) pickupPaymentNote.textContent = message;
        }
        const savings=overlay.querySelector('#nxtSavings');
        savings.parentElement.hidden=!applied;
        savings.textContent=applied?'−$'+(applied.discountCents/100).toFixed(2):'';
        overlay.querySelectorAll('[data-mode] .price').forEach(price=>{const amount=feeFor(price.closest('[data-mode]').dataset.mode);price.textContent=amount?'$'+amount.toFixed(2):'Free';});
        shippingLabel.textContent=rates.label(fulfillment);shippingEl.textContent='$'+fee.toFixed(2);totalEl.textContent='$'+(netCents()/100+fee).toFixed(2);
        overlay.querySelectorAll('.nxt-fulfillment').forEach(btn=>{const active=btn.dataset.mode===fulfillment;btn.classList.toggle('active',active);btn.setAttribute('aria-pressed',String(active));});
        overlay.querySelectorAll('.nxt-payment-method').forEach(btn => {
          const active = btn.dataset.payment === paymentMethod;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', String(active));
          btn.disabled = !supportedMethods.includes(btn.dataset.payment);
          const badge = btn.querySelector('em');
          if (badge) badge.hidden = btn.dataset.payment !== supportedMethods[0];
          if (btn.disabled) btn.setAttribute('aria-describedby', 'nxtPickupPaymentNote');
          else btn.removeAttribute('aria-describedby');
        });
        overlay.querySelectorAll('.nxt-link-channel').forEach(btn=>btn.classList.toggle('active',btn.dataset.channel===linkChannel));
        linkOptions?.classList.toggle('show',paymentMethod==='card-link');
        smsConsent?.closest('.nxt-link-consent')?.classList.toggle('show',paymentMethod==='card-link'&&(linkChannel==='sms'||linkChannel==='both'));
        overlay.querySelector('#nxtWalletFields').hidden = paymentMethod !== 'crypto';
        const nextStep = {ach:'Continue to bank details →', card:'Continue to secure card payment →', crypto:'Continue to crypto payment →'};
        continueButton.textContent = nextStep[paymentMethod] || 'Payment unavailable for this order';
        continueButton.disabled = continuing || !paymentMethod;
      };
      const promo=overlay.querySelector('#nxtPromo');
      const email=overlay.querySelector('#nxtEmail');
      const promoStatus=overlay.querySelector('.coupon-status');
      const applyButton=overlay.querySelector('#nxtPromoApply');
      let revision=0,pendingOffer=null,continuing=false,finished=false;
      function resetOffer() {
        revision++;applied=null;promoStatus.textContent='';applyButton.disabled=false;refresh();
      }
      promo.addEventListener('input',resetOffer);
      email.addEventListener('input',resetOffer);
      async function applyOffer() {
        const code=promo.value.trim().toUpperCase();
        if(!code){resetOffer();return true;}
        const address=email.value.trim().toLowerCase();
        if(applied?.code===code && applied.email===address)return true;
        if(pendingOffer?.code===code && pendingOffer.email===address && pendingOffer.ticket===revision)return pendingOffer.promise;
        if(!address||!email.validity.valid){promoStatus.textContent='Enter the email address that received the code.';email.focus();return false;}
        const ticket=++revision;applyButton.disabled=true;promoStatus.textContent='Checking code…';
        const pending={code,email:address,ticket,promise:null};
        pendingOffer=pending;
        pending.promise=(async()=>{
          try {
            const response=await fetch('/api/email-offer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'apply',code,email:address,items:compactCart(),fulfillment}),signal:AbortSignal.timeout(15000)});
            const result=await response.json();
            if(ticket!==revision||!overlay.isConnected)return false;
            if(!response.ok || !Number.isSafeInteger(result.discountCents) || !Number.isSafeInteger(result.discountedSubtotalCents))throw new Error(result.error||'Could not apply the code.');
            applied={code,email:address,...result};promoStatus.textContent='10% discount applied. Review your updated total, then continue.';refresh();return true;
          } catch(err) {
            if(ticket===revision&&overlay.isConnected){applied=null;promoStatus.textContent=err.name==='TypeError'||err.name==='TimeoutError'?'Could not check the code. Please try again.':err.message;refresh();}
            return false;
          } finally {if(pendingOffer===pending)pendingOffer=null;if(ticket===revision)applyButton.disabled=false;}
        })();
        return pending.promise;
      }
      applyButton.onclick=applyOffer;
      promo.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();applyOffer();}});
      const assetSelect=overlay.querySelector('#nxtPaymentAsset');assetSelect.value=paymentAsset;assetSelect.onchange=()=>{paymentAsset=assetSelect.value;refresh();saveDraft();};
      overlay.querySelectorAll('.nxt-fulfillment').forEach(btn=>btn.onclick=()=>{fulfillment=btn.dataset.mode;errorEl.classList.remove('show');refresh();saveDraft();});
      overlay.querySelectorAll('.nxt-payment-method').forEach(btn=>btn.onclick=()=>{preferredMethod=btn.dataset.payment;errorEl.classList.remove('show');refresh();saveDraft();});
      overlay.querySelectorAll('.nxt-link-channel').forEach(btn=>btn.onclick=()=>{linkChannel=btn.dataset.channel;errorEl.classList.remove('show');refresh();});
      overlay.querySelectorAll('input,textarea').forEach(input=>input.addEventListener('input',saveDraft));
      overlay.querySelector('.nxt-checkout-cancel').onclick=()=>{finished=true;saveDraft();overlay.remove();resolve(null);};
      overlay.querySelector('.nxt-checkout-continue').onclick=async()=>{
        if(continuing||finished||!overlay.isConnected||!paymentMethod)return;
        continuing=true;continueButton.disabled=true;continueButton.setAttribute('aria-busy','true');
        try{
        const customer = readCustomer();
        overlay.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
        errorEl.classList.remove('show');
        const showFieldError=(message,selector)=>{errorEl.textContent=message;errorEl.classList.add('show');const field=overlay.querySelector(selector);field?.setAttribute('aria-invalid','true');field?.focus();field?.scrollIntoView({block:'center',behavior:'smooth'});};
        const missingKey = Object.keys(customer).find(key => key !== 'unit' && !customer[key]);
        if(missingKey){showFieldError('Please complete this required field.',fieldMap[missingKey]);return;}
        if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)){showFieldError('Please enter a valid email address.','#nxtEmail');return;}
        if(paymentMethod==='card-link'&&(linkChannel==='sms'||linkChannel==='both')&&!smsConsent?.checked){errorEl.textContent='Please agree to receive the one-time payment-link text.';errorEl.classList.add('show');return;}
        const researchConsent={attestation:overlay.querySelector('#nxtResearchAttestation').checked,policyVersion:'2026-10-17-final-sale'};
        if(!researchConsent.attestation){showFieldError('Please read and accept the research-use and ordering terms.','#nxtResearchAttestation');return;}
        if (fulfillment !== 'pickup') {
          const regions='AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI AA AE AP'.split(' ');
          customer.state=customer.state.toUpperCase();
          if(!regions.includes(customer.state)){showFieldError('Enter a two-letter U.S. state or territory code, such as FL.','#nxtState');return;}
          if(!/^\d{5}(?:-\d{4})?$/.test(customer.zip)){showFieldError('Enter a valid U.S. ZIP code, such as 33137.','#nxtZip');return;}
        }
        if(promo.value.trim() && !applied){await applyOffer();return;}
        const shipping=feeFor(fulfillment);
        finished=true;saveDraft();
        overlay.remove();resolve({fulfillment,shipping,total:netCents()/100+shipping,promoCode:applied?.code,customer,researchConsent,paymentMethod,paymentAsset,linkChannel,smsConsent:Boolean(smsConsent?.checked)});
        }finally{continuing=false;if(!finished){continueButton.disabled=!paymentMethod;continueButton.removeAttribute('aria-busy');}}
      };
      const previousFocus=document.activeElement;
      overlay.querySelectorAll('.nxt-field-grid > input').forEach(input=>{const label=document.createElement('label');label.className=input.classList.contains('wide')?'wide':'';label.textContent=input.placeholder;input.before(label);label.appendChild(input);});
      overlay.addEventListener('keydown',event=>{if(event.key==='Escape'){finished=true;saveDraft();overlay.remove();previousFocus?.focus();resolve(null);}if(event.key==='Tab'){const fields=[...overlay.querySelectorAll('a,button,input,select,textarea,summary')].filter(el=>el.getClientRects().length&&!el.disabled);const first=fields[0],last=fields[fields.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}});
      document.body.appendChild(overlay);refresh();overlay.querySelector('#nxtName').focus();
    });
  }

  async function runCheckout(event){
    if(event){event.preventDefault();event.stopPropagation();event.stopImmediatePropagation?.();}
    if(checkoutOpening)return;
    if(window.resumeDirectWalletCheckout?.())return;
    if(!cartItems().length)return;
    checkoutOpening=true;
    window.dispatchEvent(new Event('nxt:checkout-start'));
    const checkoutButton=document.getElementById('cartCheckoutBtn');
    const originalLabel=checkoutButton?.textContent;
    if(checkoutButton){checkoutButton.disabled=true;checkoutButton.textContent='Opening secure checkout…';checkoutButton.setAttribute('aria-busy','true');}
    try {
    let details;
    try{
      cardLinkConfigPromise=null;
      const config=await loadCardLinkConfig();
      if(!config.cryptoAvailable && !config.achAvailable && !config.flytAvailable){
        const overlay=document.createElement('div');overlay.className='nxt-checkout-overlay';
        overlay.innerHTML='<div class="nxt-checkout-card" role="dialog" aria-modal="true" aria-labelledby="cryptoUnavailableTitle"><div class="nxt-checkout-kicker">Payment service status</div><h2 id="cryptoUnavailableTitle">Checkout is temporarily unavailable</h2><p class="nxt-checkout-intro">We cannot generate verified payment instructions right now. Your cart is saved. Please contact support before sending funds, and do not reuse an old payment address or quote.</p><p><a href="sms:+17542907210">Text 754-290-7210</a> · <a href="tel:+17542907210">Call support</a></p><div class="nxt-checkout-actions"><button type="button" class="nxt-checkout-cancel">Close</button></div></div>';
        overlay.querySelector('button').onclick=()=>overlay.remove();document.body.appendChild(overlay);overlay.querySelector('button').focus();return;
      }
      try{if(typeof closeCart==='function')closeCart();}catch(_){}
      details=await collectCheckoutDetails(config);
    }
    catch(err){alert(err.message||'Unable to open checkout. Please try again.');return;}
    if(!details)return;
    if(details.paymentMethod==='ach'){
      try {await loadBankCheckout();await window.NxtGmsCheckout.start(details,compactCart());}
      catch(error){showCardLinkError(error.message || 'Unable to open bank checkout.');}
      return;
    }
    if(details.paymentMethod==='card'){
      try {await loadFlytCheckout();await window.NxtFlytCheckout.start(details,compactCart());}
      catch(error){showCardLinkError(error.message || 'Unable to open card checkout.');}
      return;
    }
    window.nxtCheckoutDetails=details;
    if(details.paymentMethod==='card-link'){
      const progress=showCardLinkProgress();
      try{
        const data=await requestCardLink(details);
        progress.remove();
        showCardLinkResult(data);
      }catch(err){
        progress.remove();
        showCardLinkError(err.message||'Unable to send the secure payment link.');
      }
      return;
    }
    try{await ensureDirectWallet();await window.startDirectWalletCheckout(details.paymentAsset || 'USDT');}
    catch(err){alert(err.message||'Unable to open direct-wallet checkout. Please try again.');}
    } finally { checkoutOpening=false;if(checkoutButton){checkoutButton.disabled=false;checkoutButton.textContent=originalLabel;checkoutButton.removeAttribute('aria-busy');} }
  }

  window.proceedToCheckout=runCheckout;

  function bind(){
    const btn=document.getElementById('cartCheckoutBtn');if(!btn||btn.dataset.nxtDirectWallet==='1')return;
    btn.textContent='Continue to checkout →';btn.dataset.nxtDirectWallet='1';btn.removeAttribute('onclick');btn.onclick=null;btn.addEventListener('click',runCheckout,true);
  }
  setupCartPersistence();bind();new MutationObserver(bind).observe(document.body,{childList:true,subtree:true});
  const reviewUrl=new URL(window.location.href);
  if(reviewUrl.searchParams.get('ach_return')==='1'){
    reviewUrl.searchParams.delete('ach_return');
    window.history.replaceState(null,'',reviewUrl.pathname+reviewUrl.search+reviewUrl.hash);
    loadPreviousBankCheckout().then(()=>window.NxtPlaidCheckout.showStatus()).catch(()=>alert('Contact support with your bank payment order number.'));
  } else {
    // Recover existing payments independently of the new-payment feature gate.
    try{
      const saved=JSON.parse(sessionStorage.getItem('nxtPlaidOrderV1'));
      if(saved && /^NXT-[A-Z0-9]+-[A-F0-9]{6}$/.test(saved.orderId || '') && typeof saved.receipt==='string' && /^[a-f0-9]{64}$/.test(saved.receipt)){
        loadPreviousBankCheckout().catch(()=>{});
      }
    }catch(_){}
  }
  // A saved GMS receipt remains recoverable when new bank payments are disabled.
  try{
    const saved=JSON.parse(sessionStorage.getItem('nxtGmsOrderV1'));
    if(saved && /^NXT-[A-Z0-9]+-[A-F0-9]{6}$/.test(saved.orderId || '') && typeof saved.receipt==='string' && /^[a-f0-9]{64}$/.test(saved.receipt)){
      loadBankCheckout().catch(()=>{});
    }
  }catch(_){}
  if(reviewUrl.searchParams.get('flyt_payment')==='complete'){
    const orderId=reviewUrl.searchParams.get('order_id')||'';
    ['flyt_payment','order_id','flyt_payment_id'].forEach(name=>reviewUrl.searchParams.delete(name));
    window.history.replaceState(null,'',reviewUrl.pathname+reviewUrl.search+reviewUrl.hash);
    if(/^NXT-[A-Z0-9]+-[A-F0-9]{6}$/.test(orderId))loadFlytCheckout().then(()=>window.NxtFlytCheckout.showReturned(orderId)).catch(()=>{});
  }
  if(reviewUrl.searchParams.get('cart')==='review'){
    reviewUrl.searchParams.delete('cart');
    window.history.replaceState(null,'',reviewUrl.pathname+reviewUrl.search+reviewUrl.hash);
    if(typeof openCart==='function')openCart();
  }
})();



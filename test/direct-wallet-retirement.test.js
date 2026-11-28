'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../direct-wallet-checkout.js'), 'utf8');
const savedKey = 'nxtActiveDirectPaymentV3';
const hash = '0x' + 'a'.repeat(64);
const flush = () => new Promise(setImmediate);

// Exercise the unmodified browser entry points with a small DOM and observed
// storage, wallet, clipboard and API boundaries. No network request is real.
function fixture({ items, catalog = [{ id:'active-material' }, { id:'active-package' }],
  txid = '', detectedTxid = '', asset = 'USDT', walletImpl } = {}) {
  const quote = { quoteToken:'signed-existing-quote', orderId:'NXT-EXISTING-ABC123', asset,
    amount:'102.001234', amountUnits:'102001234', totalUsd:'102.00', network:'Ethereum Mainnet',
    address:'0x' + '1'.repeat(40), paymentUri:'ethereum:existing-payment-instructions',
    qrDataUrl:'data:image/png;base64,TEST-ONLY', expiresAt:Date.now() + 900000 };
  const context = { items:items || [{productId:'retired-material',key:'retired-material::0',qty:1}],
    details:{fulfillment:'shipping', customer:{name:'Example Buyer',email:'buyer@example.invalid'}} };
  const store = new Map([[savedKey, JSON.stringify({quote,context,txid,detectedTxid})]]);
  const calls = [], copied = [], walletCalls = [], fundingCalls = [], events = [], timers = new Map();
  const state = { verifyStatus:'confirming', edited:0 };
  let timerId = 0;
  const document = { activeElement:null, visibilityState:'visible', listeners:new Map() };
  const decode = value => String(value).replace(/&(?:amp|lt|gt|quot|#039);/g,
    entity => ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#039;':"'"})[entity]);
  class Element {
    constructor(tag) {
      this.tagName = tag.toLowerCase(); this.children = []; this.parentNode = null;
      this.attributes = new Map(); this.listeners = new Map(); this.className = '';
      this._text = ''; this.value = ''; this.hidden = false; this.disabled = false;
    }
    appendChild(child) { child.remove(); child.parentNode = this; this.children.push(child); return child; }
    remove() {
      if (this.parentNode?.children) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
    get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
    set textContent(value) { this.children.forEach(child => { child.parentNode = null; }); this.children = []; this._text = String(value); }
    set innerHTML(html) {
      this.textContent = '';
      const stack = [this], voids = new Set(['br','img','input','meta','link','hr']);
      for (const token of String(html).match(/<[^>]*>|[^<]+/g) || []) {
        if (token.startsWith('</')) { stack.pop(); continue; }
        const opening = /^<([a-z][a-z0-9-]*)\b/i.exec(token);
        if (!opening) { stack.at(-1)._text += decode(token); continue; }
        const node = new Element(opening[1]);
        const attributes = token.slice(opening[0].length).replace(/\/?\s*>$/, '');
        for (const attribute of attributes.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
          node.setAttribute(attribute[1], decode(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''));
        }
        stack.at(-1).appendChild(node);
        if (!voids.has(node.tagName) && !token.endsWith('/>')) stack.push(node);
      }
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name === 'class') this.className = String(value);
      if (name === 'id') this.id = String(value);
      if (name === 'hidden' || name === 'disabled' || name === 'open') this[name] = true;
    }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); if (name === 'hidden' || name === 'disabled') this[name] = false; }
    get classList() {
      const change = (name, enabled) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        if (enabled) names.add(name); else names.delete(name);
        this.className = [...names].join(' ');
      };
      return { add:name => change(name,true), remove:name => change(name,false), toggle:(name,enabled) => change(name,enabled) };
    }
    matches(selector) {
      const parts = selector.split(/\s+/), last = parts.pop();
      const simple = value => {
        if (value.startsWith('.')) return this.className.split(/\s+/).includes(value.slice(1));
        if (value.startsWith('#')) return this.id === value.slice(1);
        const match = /^([a-z][a-z0-9-]*)?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(value);
        return Boolean(match && (!match[1] || this.tagName === match[1]) && (!match[2] ||
          (this.attributes.has(match[2]) && (match[3] === undefined || this.attributes.get(match[2]) === match[3]))));
      };
      if (!simple(last)) return false;
      if (!parts.length) return true;
      for (let parent = this.parentNode; parent?.matches; parent = parent.parentNode) {
        if (parent.matches(parts.join(' '))) return true;
      }
      return false;
    }
    querySelectorAll(selector) {
      const options = selector.split(',').map(value => value.trim());
      return this.children.flatMap(child => [...(options.some(option => child.matches(option)) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() { document.activeElement = this; }
    getClientRects() { for (let node = this; node; node = node.parentNode) if (node.hidden) return []; return [{}]; }
    addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) || []), listener]); }
    click() { return this.onclick?.({currentTarget:this,preventDefault() {}}); }
  }
  document.head = new Element('head'); document.body = new Element('body');
  document.head.parentNode = document; document.body.parentNode = document;
  document.createElement = tag => new Element(tag);
  document.querySelector = selector => document.body.querySelector(selector) || document.head.querySelector(selector);
  document.addEventListener = (type, fn) => document.listeners.set(type, fn);
  const window = { cart:[], isSecureContext:true, matchMedia:() => ({matches:false}),
    addEventListener() {}, dispatchEvent:event => events.push(event), proceedToCheckout:() => { state.edited++; },
    NxtPaybisFunding:{buildCheckoutUrl:details => { fundingCalls.push(details); return 'https://funding.example.invalid/'; }},
    ethereum:{request:async request => {
      walletCalls.push(request);
      if (walletImpl) return walletImpl(request);
      return request.method === 'eth_requestAccounts' ? ['0x' + '2'.repeat(40)] : request.method === 'eth_chainId' ? '0x1' : hash;
    }} };
  const sessionStorage = { getItem:key => store.get(key) ?? null,
    setItem:(key,value) => store.set(key,value), removeItem:key => store.delete(key) };
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body); calls.push({url,body});
    assert.ok(['/api/find-direct-payment','/api/verify-direct-payment','/api/create-direct-payment-quote','/api/checkout-lead'].includes(url));
    const status = url === '/api/verify-direct-payment' && state.verifyStatus === 'paid' ? 200 : 202;
    const data = url === '/api/verify-direct-payment'
      ? {status:state.verifyStatus,orderId:quote.orderId,confirmationEmailSent:true,transactionUrl:'https://example.invalid/transaction'}
      : {status:'not_found'};
    return {ok:true,status,json:async () => data};
  };
  vm.runInNewContext(source, {window,document,sessionStorage,compounds:catalog,fetch,AbortController,
    URL,CustomEvent:class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    navigator:{clipboard:{writeText:async value => copied.push(value)},languages:['en-US'],language:'en-US'},
    setTimeout:(fn,delay) => { const id = ++timerId; timers.set(id,{fn,delay}); return id; }, clearTimeout:id => timers.delete(id)});
  const query = selector => document.body.querySelector(selector);
  const click = async selector => {
    const node = query(selector); assert.ok(node, 'Control exists: ' + selector);
    const event = {currentTarget:node,defaultPrevented:false,preventDefault() { this.defaultPrevented = true; }};
    await node.onclick?.(event); await flush(); return event;
  };
  const visibleText = (node = document.body) => node.hidden ? '' : node._text + node.children.map(child => visibleText(child)).join('');
  return {window,document,store,calls,copied,walletCalls,fundingCalls,events,state,quote,context,query,click,visibleText,catalog};
}

test('recovered unavailable products, key identities and components expose only payment recovery', async () => {
  const cases = [
    {productId:'retired-material',key:'retired-material::0',qty:1},
    {productId:'active-material',key:'retired-material::0',qty:1},
    {productId:'retired-material',key:'active-material::0',qty:1},
    {productId:'active-package',key:'active-package::0',qty:1,components:[{productId:'retired-material'}]},
    {key:'retired-material::0',qty:1}
  ];
  for (const item of cases) {
    const f = fixture({items:[item]}); assert.equal(f.window.resumeDirectWalletCheckout(), true);
    assert.equal(f.query('#nxtPayTitle').textContent, 'Check an existing payment');
    assert.match(f.visibleText(), /no longer available/); assert.match(f.visibleText(), /Do not send payment/);
    assert.ok(!f.visibleText().includes(f.quote.address)); assert.ok(!f.visibleText().includes(f.quote.amount));
    assert.ok(!f.visibleText().includes('Buy with Paybis'));
    assert.equal(f.query('.nxt-wallet-qr').hidden, true);
    assert.equal(f.query('[data-open-wallet]').getAttribute('href'), null);
    assert.equal(f.query('[data-buy-crypto]').getAttribute('href'), null);
    assert.ok(f.query('.nxt-wallet-support')); assert.equal(f.query('.nxt-wallet-verify').open, true);
    await f.click('[data-check]');
    assert.deepEqual(f.calls.map(call => call.url), ['/api/find-direct-payment']);
    assert.deepEqual(f.calls[0].body.items, [item]); assert.equal(f.calls[0].body.quoteToken, f.quote.quoteToken);
    assert.equal(JSON.parse(f.store.get(savedKey)).quote.quoteToken, f.quote.quoteToken);
  }
});

test('unavailable quotes cannot invoke hidden copy, wallet, funding or refresh handlers but allow unpaid editing', async () => {
  const f = fixture(); f.window.resumeDirectWalletCheckout();
  for (const selector of ['[data-copy-amount]','[data-copy-address]','[data-open-wallet]','[data-buy-crypto]',
    '[data-browser-pay]','[data-refresh]']) {
    const event = await f.click(selector);
    if (selector === '[data-open-wallet]' || selector === '[data-buy-crypto]') assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(f.copied, []); assert.deepEqual(f.walletCalls, []); assert.deepEqual(f.fundingCalls, []);
  assert.deepEqual(f.calls, []); assert.ok(f.store.has(savedKey));
  assert.equal(f.query('[data-edit]').hidden, false);
  await f.click('[data-edit]'); assert.equal(f.state.edited, 1); assert.equal(f.store.has(savedKey), false);
});

test('recovered transactions retain their hash and signed quote through verification and show a receipt only after paid', async () => {
  const f = fixture({txid:hash,detectedTxid:hash}); f.window.resumeDirectWalletCheckout();
  assert.equal(f.query('#nxtWalletTxid').value, hash); assert.equal(f.query('[data-edit]').hidden, true);
  await f.click('[data-edit]'); await f.click('[data-refresh]'); assert.equal(f.state.edited, 0);
  await f.click('[data-verify]');
  assert.equal(f.calls[0].url, '/api/verify-direct-payment'); assert.equal(f.calls[0].body.txid, hash);
  const saved = JSON.parse(f.store.get(savedKey));
  assert.equal(saved.txid, hash); assert.equal(saved.detectedTxid, hash); assert.equal(saved.quote.quoteToken, f.quote.quoteToken);
  assert.equal(f.query('#nxtPaidTitle'), null); assert.equal(f.events.length, 0);
  f.state.verifyStatus = 'paid'; await f.click('[data-verify]');
  assert.equal(f.query('#nxtPaidTitle').textContent, 'Payment verified — contact support');
  assert.match(f.visibleText(), /not fulfillment approval/); assert.match(f.visibleText(), /No further payment is needed/);
  assert.equal(f.events.length, 1); assert.equal(f.events[0].type, 'nxt:payment-confirmed');
  assert.ok(f.query('.nxt-wallet-support'));
  assert.ok(f.calls.every(call => call.url === '/api/verify-direct-payment'));
});

test('missing current catalog fails closed while active product recovery retains valid payment controls', async () => {
  for (const catalog of [null, []]) {
    const f = fixture({catalog,items:[{productId:'active-material',qty:1}]}); f.window.resumeDirectWalletCheckout();
    assert.equal(f.query('[data-browser-pay]').disabled, true);
    assert.equal(f.query('[data-copy-amount]').disabled, true);
    assert.equal(f.query('[data-open-wallet]').getAttribute('href'), null);
  }
  const f = fixture({items:[{productId:'active-material',key:'active-material::0',qty:1}]});
  f.window.resumeDirectWalletCheckout();
  assert.equal(f.query('#nxtPayTitle').textContent, 'Pay now with USDT');
  assert.equal(f.query('[data-copy-amount]').disabled, false);
  assert.equal(f.query('[data-open-wallet]').getAttribute('href'), f.quote.paymentUri);
  await f.click('[data-copy-amount]'); assert.deepEqual(f.copied, [f.quote.amount]);
});

test('retirement during a wallet connection prevents a new transaction from being sent', async () => {
  let release;
  const accounts = new Promise(resolve => { release = resolve; });
  const catalog = [{id:'active-material'}];
  const f = fixture({catalog,items:[{productId:'active-material',key:'active-material::0',qty:1}],
    walletImpl:request => request.method === 'eth_requestAccounts' ? accounts : '0x1'});
  f.window.resumeDirectWalletCheckout();
  const connecting = f.query('[data-browser-pay]').onclick();
  await flush(); assert.equal(f.walletCalls[0].method, 'eth_requestAccounts');
  catalog.length = 0; release(['0x' + '2'.repeat(40)]); await connecting;
  assert.ok(!f.walletCalls.some(call => call.method === 'eth_sendTransaction'));
  assert.equal(f.query('#nxtPayTitle').textContent, 'Check an existing payment');
  assert.equal(f.query('[data-open-wallet]').getAttribute('href'), null);
  assert.equal(JSON.parse(f.store.get(savedKey)).quote.quoteToken, f.quote.quoteToken);
});

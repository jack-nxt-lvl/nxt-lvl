'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const rates = require('../fulfillment-rates');

const source = fs.readFileSync(path.join(__dirname, '../customer-checkout-upgrade.js'), 'utf8');
const draftKey = 'nxtCheckoutDraftV1';
const flush = () => new Promise(setImmediate);
const customer = { name:'Example Buyer', email:'buyer@example.com', phone:'5555550100',
  address:'100 Laboratory Street', unit:'Suite 2', city:'Miami', state:'FL', zip:'33137' };
const customerFields = { name:'nxtName', email:'nxtEmail', phone:'nxtPhone', address:'nxtAddress',
  unit:'nxtUnit', city:'nxtCity', state:'nxtState', zip:'nxtZip' };

// A DOM fixture exercises the actual public checkout entry point, form events,
// and storage/network boundaries without replacing production form helpers.
function fixture({ draft, empty = false, config = {}, offer } = {}) {
  const store = new Map(draft ? [[draftKey, JSON.stringify(draft)]] : []);
  const local = new Map(), writes = [], calls = [], payments = [], events = [], steps = [], alerts = [];
  const state = { config:{ cryptoAvailable:true, achAvailable:true, achProvider:'gms', flytMinCents:1500, flytMaxCents:150000, ...config }, cartOpened:0 };
  const document = { activeElement:null };
  const decode = value => String(value).replace(/&(?:amp|lt|gt|quot|#039);/g,
    entity => ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#039;':"'"})[entity]);
  class Element {
    constructor(tag) {
      this.tagName = tag.toLowerCase(); this.children = []; this.parentNode = null;
      this.attributes = new Map(); this.listeners = new Map(); this.dataset = {};
      this.className = ''; this._text = ''; this._value = ''; this.hidden = false;
      this.disabled = false; this.checked = false; this.open = false;
    }
    get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
    get isConnected() {
      for (let node = this; node; node = node.parentNode) if (node === document) return true;
      return false;
    }
    get value() { return this._value || (this.tagName === 'select' ? this.children.find(child => child.tagName === 'option')?.value || '' : ''); }
    set value(value) { this._value = String(value); }
    get validity() { return {valid:this.type !== 'email' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.value)}; }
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
    appendChild(child) { child.remove(); child.parentNode = this; this.children.push(child); return child; }
    before(node) {
      const parent = this.parentNode; node.remove();
      parent.children.splice(parent.children.indexOf(this), 0, node); node.parentNode = parent;
    }
    remove() {
      if (this.parentNode?.children) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (['id','value','type','placeholder'].includes(name)) this[name] = String(value);
      if (name === 'class') this.className = String(value);
      if (['hidden','disabled','checked','open'].includes(name)) this[name] = true;
      if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value);
    }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); if (['hidden','disabled','open'].includes(name)) this[name] = false; }
    get classList() {
      const change = (name, enabled) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        if (enabled) names.add(name); else names.delete(name);
        this.className = [...names].join(' ');
      };
      return { add:name => change(name,true), remove:name => change(name,false),
        contains:name => this.className.split(/\s+/).includes(name),
        toggle:(name, enabled) => change(name, enabled ?? !this.className.split(/\s+/).includes(name)) };
    }
    matches(selector) {
      const direct = /^(.*?)\s*>\s*(\S+)$/.exec(selector);
      if (direct) return this.matches(direct[2]) && Boolean(this.parentElement?.matches(direct[1]));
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
      for (let parent = this.parentElement; parent; parent = parent.parentElement) if (parent.matches(parts.join(' '))) return true;
      return false;
    }
    closest(selector) { for (let node = this; node?.matches; node = node.parentElement) if (node.matches(selector)) return node; return null; }
    querySelectorAll(selector) {
      const options = selector.split(',').map(value => value.trim());
      return this.children.flatMap(child => [...(options.some(option => child.matches(option)) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    getClientRects() { for (let node = this; node; node = node.parentNode) if (node.hidden) return []; return this.isConnected ? [{}] : []; }
    addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) || []), listener]); }
    async fire(type, properties = {}) {
      const event = { type, target:this, currentTarget:this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...properties };
      return Promise.all([...(this.listeners.get(type) || []), ...(this['on' + type] ? [this['on' + type]] : [])].map(listener => listener(event)));
    }
    click() { return this.disabled ? Promise.resolve() : this.fire('click'); }
  }
  document.head = new Element('head'); document.body = new Element('body');
  document.head.parentNode = document; document.body.parentNode = document;
  document.createElement = tag => new Element(tag);
  document.querySelector = selector => document.body.querySelector(selector) || document.head.querySelector(selector);
  document.getElementById = id => document.querySelector('#' + id);
  for (const [tag, id] of [['div','cartItems'], ['button','cartCheckoutBtn']]) {
    const element = new Element(tag); element.id = id; document.body.appendChild(element);
  }
  const cart = empty ? [] : [{ productId:'bpc157-10', key:'bpc157-10::0', name:'BPC-157 — 10mg', label:'1 Vial', price:55, qty:1 }];
  const listeners = new Map();
  const window = { cart, NxtFulfillment:rates, location:{href:'https://www.nxtlvl-research.com/'}, history:{replaceState() {}},
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    dispatchEvent(event) { events.push(event); steps.push(event.type); for (const fn of listeners.get(event.type) || []) fn(event); return true; },
    startDirectWalletCheckout:async asset => payments.push({method:'crypto', asset, details:window.nxtCheckoutDetails}),
    NxtGmsCheckout:{start:async (details, items) => payments.push({method:'ach', details, items})},
    NxtFlytCheckout:{start:async (details, items) => payments.push({method:'card', details, items})},
    resumeDirectWalletCheckout:() => false };
  const sessionStorage = { getItem:key => store.get(key) ?? null, removeItem:key => store.delete(key),
    setItem(key, value) { writes.push({key, value}); store.set(key, value); } };
  const localStorage = { getItem:key => local.get(key) ?? null, setItem:(key, value) => local.set(key, value) };
  const fetch = async (url, options = {}) => {
    const call = {url, body:options.body ? JSON.parse(options.body) : null}; calls.push(call); steps.push('fetch:' + url);
    if (url === '/api/card-payment-link-config') return {ok:true, json:async () => state.config};
    assert.equal(url, '/api/email-offer', 'Only the capability and optional coupon endpoints may be called by this fixture');
    const result = offer ? await offer(call) : {discountCents:550, discountedSubtotalCents:4950, shippingCents:1200, totalCents:6150};
    return {ok:result.ok !== false, json:async () => result};
  };
  vm.runInNewContext(source, {window, document, sessionStorage, localStorage, fetch, Event, URL,
    AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval,
    MutationObserver:class {observe() {}}, alert:message => alerts.push(message), cart,
    compounds:[{id:'bpc157-10',category:'freeze-dried',pricing:[{price:55}]},{id:'bac-water-10ml',pricing:[{price:9}]}],
    closeCart() {}, openCart:() => {state.cartOpened++;}, addLineToCart:() => {throw new Error('Checkout must not add a product');} });
  return {window, document, store, writes, calls, payments, events, steps, alerts, state, cart};
}

async function open(f) {
  const completion = f.window.proceedToCheckout(); await flush();
  assert.deepEqual(f.alerts, []);
  const overlay = f.document.querySelector('.nxt-checkout-overlay'); assert.ok(overlay);
  return {overlay, completion};
}
async function set(overlay, id, value, event = 'input') {
  const field = overlay.querySelector('#' + id); assert.ok(field, id);
  field.value = value; await field.fire(event); return field;
}
async function fill(overlay, {application = false, consent = true} = {}) {
  for (const [key, id] of Object.entries(customerFields)) await set(overlay, id, customer[key]);
  if (application) await overlay.querySelector('[data-payment="ach"]').click();
  overlay.querySelector('#nxtResearchAttestation').checked = consent;
}
async function cancel({overlay, completion}) { await overlay.querySelector('.nxt-checkout-cancel').click(); await completion; }

test('checkout removes the water detour, keeps the coupon optional, and retains explicit terms consent', async () => {
  const f = fixture(), current = await open(f), before = JSON.stringify(f.cart);
  const {overlay} = current;
  assert.equal(overlay.querySelector('#checkoutAddWater'), null);
  assert.equal(overlay.querySelector('.package-supply-reminder'), null);
  const coupon = overlay.querySelector('.nxt-coupon');
  assert.equal(coupon.tagName, 'details'); assert.equal(coupon.open, false);
  assert.equal(coupon.querySelector('summary').textContent, 'Have a discount code?');
  assert.equal(overlay.querySelector('#nxtTotal').textContent, '$67.00');
  await fill(overlay, {consent:false});
  await overlay.querySelector('.nxt-checkout-continue').click();
  assert.equal(f.document.activeElement.id, 'nxtResearchAttestation');
  assert.equal(f.payments.length, 0); assert.equal(JSON.stringify(f.cart), before); assert.equal(f.state.cartOpened, 0);
  await cancel(current);
});

test('a data-free checkout-start event fires before asynchronous setup, once per nonempty opening', async () => {
  const f = fixture(), current = await open(f);
  await f.window.proceedToCheckout();
  assert.deepEqual(f.steps.slice(0,2), ['nxt:checkout-start','fetch:/api/card-payment-link-config']);
  assert.equal(f.events.length, 1); assert.equal(f.events[0].type, 'nxt:checkout-start');
  assert.equal('detail' in f.events[0], false); assert.equal(f.calls.length, 1);
  await cancel(current);
  const empty = fixture({empty:true}); await empty.window.proceedToCheckout();
  assert.equal(empty.events.length, 0); assert.equal(empty.calls.length, 0);
});


test('reopening preserves ordinary ACH details without retaining consents or sensitive account data', async () => {
  const f = fixture(), current = await open(f);
  assert.equal(current.overlay.querySelector('[data-payment="ach"]').getAttribute('aria-pressed'), 'true');
  assert.equal(current.overlay.querySelector('#nxtBankOrg'), null);
  assert.equal(current.overlay.querySelector('#nxtBankRole'), null);
  assert.equal(current.overlay.querySelector('#nxtBankWebsite'), null);
  assert.equal(current.overlay.querySelector('#nxtBankPurpose'), null);
  assert.equal(current.overlay.querySelector('#nxtReviewTerms'), null);
  await fill(current.overlay);
  await current.overlay.querySelector('#nxtResearchAttestation').fire('input');
  const saved = JSON.parse(f.store.get(draftKey));
  assert.equal(saved.paymentMethod, 'ach');
  assert.deepEqual(saved.customer, customer);
  assert.deepEqual(Object.keys(saved).sort(), ['customer','fulfillment','paymentAsset','paymentMethod']);
  for (const write of f.writes) {
    assert.doesNotMatch(write.value, /researchApprovalCode|attestation|authorization|routingNumber|accountNumber|research/);
  }
  await cancel(current);
  const reopened = await open(f);
  assert.equal(reopened.overlay.querySelector('[data-payment="ach"]').getAttribute('aria-pressed'), 'true');
  assert.equal(reopened.overlay.querySelector('#nxtWalletFields').hidden, true);
  assert.equal(reopened.overlay.querySelector('#nxtResearchAttestation').checked, false);
  await cancel(reopened);
});

test('saved payment method restores only while that method is available', async () => {
  const f = fixture({draft:{paymentMethod:'ach'},config:{achAvailable:false}});
  const current = await open(f);
  assert.equal(current.overlay.querySelector('#nxtBankFields'), null);
  await cancel(current);
  assert.equal(JSON.parse(f.store.get(draftKey)).paymentMethod, 'crypto');
  assert.equal(JSON.parse(f.store.get(draftKey)).research, undefined);
  const ach = fixture({draft:{paymentMethod:'crypto'},config:{cryptoAvailable:false}}), next = await open(ach);
  assert.equal(next.overlay.querySelector('[data-payment="ach"]').getAttribute('aria-pressed'), 'true');
  assert.equal(next.overlay.querySelector('#nxtWalletFields').hidden, true);
  await cancel(next);
});

test('ACH is displayed first and recommended, crypto is second, and choice is one tap', async () => {
  const f = fixture(), current = await open(f);
  const buttons = current.overlay.querySelectorAll('.nxt-payment-method');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].dataset.payment, 'ach');
  assert.equal(buttons[1].dataset.payment, 'crypto');
  assert.match(buttons[0].textContent, /Recommended/);
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'false');
  assert.equal(current.overlay.querySelector('#nxtWalletFields').hidden, true);
  assert.match(current.overlay.querySelector('.nxt-checkout-continue').textContent, /bank details/);
  await buttons[1].click();
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
  assert.equal(current.overlay.querySelector('#nxtWalletFields').hidden, false);
  assert.match(current.overlay.querySelector('.nxt-checkout-continue').textContent, /crypto payment/);
  await fill(current.overlay);
  await Promise.all([current.overlay.querySelector('.nxt-checkout-continue').click(), current.completion]);
  assert.equal(f.payments.length, 1);
  assert.equal(f.payments[0].method, 'crypto');
});

test('only one available payment method is displayed without a dead second option', async () => {
  const bank = fixture({config:{cryptoAvailable:false}}), b = await open(bank);
  assert.deepEqual(b.overlay.querySelectorAll('.nxt-payment-method').map(el=>el.dataset.payment), ['ach']);
  await cancel(b);
  const crypto = fixture({config:{achAvailable:false}}), c = await open(crypto);
  assert.deepEqual(c.overlay.querySelectorAll('.nxt-payment-method').map(el=>el.dataset.payment), ['crypto']);
  assert.equal(c.overlay.querySelector('#nxtWalletFields').hidden,false);
  await cancel(c);
});

test('invalid email and missing shipping details block ACH before a bank request', async () => {
  const f = fixture(), current = await open(f);
  await fill(current.overlay);
  await set(current.overlay, 'nxtEmail', 'not-an-email');
  await current.overlay.querySelector('.nxt-checkout-continue').click();
  assert.equal(f.document.activeElement.id, 'nxtEmail');
  assert.equal(f.payments.length, 0);
  await set(current.overlay, 'nxtEmail', customer.email);
  await set(current.overlay, 'nxtCity', '');
  await current.overlay.querySelector('.nxt-checkout-continue').click();
  assert.equal(f.document.activeElement.id, 'nxtCity');
  assert.equal(f.payments.length, 0);
  await cancel(current);
});

test('pickup removes the shipping fee and sends contact details only through ACH or crypto', async () => {
  for (const method of ['ach', 'crypto']) {
    const f = fixture({config:{flytAvailable:true, flytBase:'https://pay.flyt-tech.com'}});
    const current = await open(f);
    const {overlay} = current;
    await fill(overlay);
    await overlay.querySelector('[data-mode="pickup"]').click();
    await overlay.querySelector('[data-payment="' + method + '"]').click();
    assert.equal(overlay.querySelector('.nxt-address-fields').hidden, true);
    assert.equal(overlay.querySelector('#nxtShippingLabel').textContent, 'Local pickup');
    assert.equal(overlay.querySelector('#nxtShipping').textContent, '$0.00');
    assert.equal(overlay.querySelector('#nxtTotal').textContent, '$55.00');
    await Promise.all([overlay.querySelector('.nxt-checkout-continue').click(), current.completion]);
    const expectedContact = {name:customer.name, email:customer.email, phone:customer.phone};
    assert.deepEqual(JSON.parse(f.store.get(draftKey)).customer, expectedContact);
    assert.equal(f.payments.length, 1);
    assert.equal(f.payments[0].method, method);
    const {details} = f.payments[0];
    assert.equal(details.total, 55);
    assert.equal(details.fulfillment, 'pickup');
    assert.deepEqual({...details.customer}, expectedContact);
  }
});

test('pickup disables card, explains the restriction and selects an available alternative for current and saved choices', async () => {
  for (const restored of [false, true]) {
    const f = fixture({config:{achAvailable:!restored, flytAvailable:true, flytBase:'https://pay.flyt-tech.com'},
      draft:restored ? {fulfillment:'pickup', paymentMethod:'card'} : {}});
    const current = await open(f), {overlay} = current;
    const card = overlay.querySelector('[data-payment="card"]');
    if (!restored) {
      await card.click();
      await overlay.querySelector('[data-mode="pickup"]').click();
    }
    const alternative = restored ? 'crypto' : 'ach';
    const note = overlay.querySelector('#nxtPickupPaymentNote');
    assert.equal(note.hidden, false);
    assert.match(note.textContent, /carrier tracking/);
    assert.equal(card.disabled, true);
    assert.equal(card.getAttribute('aria-pressed'), 'false');
    assert.equal(overlay.querySelector('[data-payment="' + alternative + '"]').getAttribute('aria-pressed'), 'true');
    assert.equal(overlay.querySelector('.nxt-checkout-continue').disabled, false);
    await cancel(current);
    assert.equal(JSON.parse(f.store.get(draftKey)).paymentMethod, alternative);
  }
});

test('card-only pickup blocks payment and selecting shipping restores card checkout', async () => {
  const f = fixture({config:{achAvailable:false, cryptoAvailable:false, flytAvailable:true, flytBase:'https://pay.flyt-tech.com'}});
  const current = await open(f), {overlay} = current;
  const next = overlay.querySelector('.nxt-checkout-continue');
  await fill(overlay);
  await overlay.querySelector('[data-mode="pickup"]').click();
  assert.equal(next.disabled, true);
  assert.equal(overlay.querySelector('#nxtWalletFields').hidden, true);
  assert.match(overlay.querySelector('#nxtPickupPaymentNote').textContent, /Choose shipping to pay by card/);
  await next.onclick();
  assert.equal(f.payments.length, 0);
  await overlay.querySelector('[data-mode="shipping"]').click();
  assert.equal(overlay.querySelector('[data-payment="card"]').disabled, false);
  assert.equal(overlay.querySelector('[data-payment="card"]').getAttribute('aria-pressed'), 'true');
  assert.equal(overlay.querySelector('#nxtPickupPaymentNote').hidden, true);
  assert.equal(next.disabled, false);
  await Promise.all([next.click(), current.completion]);
  assert.equal(f.payments[0].method, 'card');
  assert.equal(f.payments[0].details.fulfillment, 'shipping');
});

test('a saved pickup selection reopens without shipping fields and switching to delivery restores its requirements', async () => {
  const f = fixture({draft:{fulfillment:'pickup', customer:{name:customer.name, email:customer.email, phone:customer.phone}}});
  const current = await open(f);
  const {overlay} = current;
  assert.equal(overlay.querySelector('[data-mode="pickup"]').getAttribute('aria-pressed'), 'true');
  assert.equal(overlay.querySelector('.nxt-address-fields').hidden, true);
  await overlay.querySelector('[data-mode="local-delivery"]').click();
  assert.equal(overlay.querySelector('.nxt-address-fields').hidden, false);
  assert.equal(overlay.querySelector('#nxtTotal').textContent, '$80.00');
  await overlay.querySelector('.nxt-checkout-continue').click();
  assert.equal(f.document.activeElement.id, 'nxtAddress');
  assert.equal(f.payments.length, 0);
  await cancel(current);
});

test('one research acknowledgment and one continuation take an eligible cart directly to ACH', async () => {
  const f = fixture(), current = await open(f);
  await fill(current.overlay, {application:true, consent:false});
  const button = current.overlay.querySelector('.nxt-checkout-continue');
  await button.click();
  assert.equal(f.document.activeElement.id, 'nxtResearchAttestation');
  assert.equal(f.payments.length, 0);
  current.overlay.querySelector('#nxtResearchAttestation').checked = true;
  await Promise.all([button.onclick(), button.onclick(), current.completion]);
  assert.equal(f.payments.length, 1);
  assert.equal(f.payments[0].method, 'ach');
  assert.equal(f.payments[0].details.achReview, undefined);
  assert.equal(f.payments[0].details.checkoutLink, undefined);
  assert.equal(f.payments[0].details.researchConsent.attestation, true);
  assert.equal(f.payments[0].details.customer.email, customer.email);
  assert.equal(f.calls.filter(call => call.url === '/api/card-payment-link-config').length, 1);
});

test('Apply and repeated Continue share one coupon check and require a deliberate updated-total continuation', async () => {
  let release;
  const f = fixture({offer:() => new Promise(resolve => {release=resolve;})}), current = await open(f);
  await fill(current.overlay); current.overlay.querySelector('.nxt-coupon').open = true;
  await set(current.overlay, 'nxtPromo', 'EMAIL10');
  const apply = current.overlay.querySelector('#nxtPromoApply').onclick();
  const button = current.overlay.querySelector('.nxt-checkout-continue');
  const first = button.onclick(), duplicate = button.onclick();
  assert.equal(f.calls.filter(call => call.url === '/api/email-offer').length, 1);
  assert.equal(button.disabled, true); assert.equal(f.payments.length, 0);
  release({discountCents:550,discountedSubtotalCents:4950,shippingCents:1200,totalCents:6150});
  await Promise.all([apply, first, duplicate]);
  assert.equal(current.overlay.isConnected, true); assert.equal(f.payments.length, 0);
  assert.equal(current.overlay.querySelector('#nxtTotal').textContent, '$61.50');
  assert.match(current.overlay.querySelector('.coupon-status').textContent, /Review your updated total/);
  assert.equal(button.disabled, false);
  await Promise.all([button.onclick(), button.onclick(), current.completion]);
  assert.equal(f.payments.length, 1); assert.equal(f.payments[0].details.total, 61.5);
  assert.equal(f.payments[0].details.promoCode, 'EMAIL10');
  assert.equal(f.calls.filter(call => call.url === '/api/email-offer').length, 1);
});

test('coupon failure retains the form and input for correction without starting payment', async () => {
  const f = fixture({offer:async () => ({ok:false,error:'The code could not be verified.'})}), current = await open(f);
  await fill(current.overlay); await set(current.overlay, 'nxtPromo', 'INVALID');
  await current.overlay.querySelector('.nxt-checkout-continue').click();
  assert.equal(current.overlay.isConnected, true); assert.equal(f.payments.length, 0);
  assert.equal(current.overlay.querySelector('#nxtPromo').value, 'INVALID');
  assert.equal(current.overlay.querySelector('#nxtEmail').value, customer.email);
  assert.equal(current.overlay.querySelector('#nxtTotal').textContent, '$67.00');
  assert.match(current.overlay.querySelector('.coupon-status').textContent, /could not be verified/);
  assert.equal(current.overlay.querySelector('.nxt-checkout-continue').disabled, false);
  await cancel(current);
});

test('editing a code invalidates an older coupon response and a cancelled form never resumes payment', async () => {
  const requests = [];
  const f = fixture({offer:() => new Promise(resolve => requests.push(resolve))}), current = await open(f);
  await fill(current.overlay); await set(current.overlay, 'nxtPromo', 'FIRST');
  const first = current.overlay.querySelector('#nxtPromoApply').onclick();
  await set(current.overlay, 'nxtPromo', 'SECOND');
  const second = current.overlay.querySelector('#nxtPromoApply').onclick();
  requests[0]({discountCents:550,discountedSubtotalCents:4950}); await first;
  assert.equal(current.overlay.querySelector('#nxtTotal').textContent, '$67.00');
  assert.equal(current.overlay.querySelector('#nxtPromoApply').disabled, true);
  await cancel(current);
  requests[1]({discountCents:550,discountedSubtotalCents:4950}); await second;
  assert.equal(f.payments.length, 0); assert.equal(f.document.querySelector('.nxt-checkout-overlay'), null);
});

test('card checkout through Flyt is offered only when configured and starts with the priced cart', async () => {
  const off = fixture(), o = await open(off);
  assert.equal(o.overlay.querySelector('[data-payment="card"]'), null);
  await cancel(o);
  const f = fixture({config:{flytAvailable:true, flytBase:'https://flyt-vendor-app-staging.fly.dev'}, draft:{paymentMethod:'ach'}}), current = await open(f);
  assert.deepEqual(current.overlay.querySelectorAll('.nxt-payment-method').map(el => el.dataset.payment), ['card','ach','crypto']);
  const card = current.overlay.querySelector('[data-payment="card"]');
  assert.equal(card.getAttribute('aria-pressed'), 'true');
  assert.equal(card.querySelector('em').hidden, false);
  assert.equal(current.overlay.querySelector('[data-payment="ach"] em').hidden, true);
  assert.equal(current.overlay.querySelector('#nxtWalletFields').hidden, true);
  assert.match(current.overlay.querySelector('.nxt-checkout-continue').textContent, /card payment/);
  await fill(current.overlay);
  await Promise.all([current.overlay.querySelector('.nxt-checkout-continue').click(), current.completion]);
  assert.equal(f.payments.length, 1);
  assert.equal(f.payments[0].method, 'card');
  assert.equal(f.payments[0].details.researchConsent.attestation, true);
  assert.equal(JSON.stringify(f.payments[0].items), JSON.stringify([{key:'bpc157-10::0', productId:'bpc157-10', pricingIndex:0, qty:1}]));
});

test('card checkout alone keeps checkout open when ACH and crypto are off', async () => {
  const f = fixture({config:{achAvailable:false, cryptoAvailable:false, flytAvailable:true, flytBase:'https://pay.flyt-tech.com'}}), current = await open(f);
  assert.deepEqual(current.overlay.querySelectorAll('.nxt-payment-method').map(el => el.dataset.payment), ['card']);
  await cancel(current);
});

test('an order above the Flyt limit falls back to ACH', async () => {
  const f = fixture({config:{flytAvailable:true, flytBase:'https://pay.flyt-tech.com'}});
  f.cart[0].price = 1500.01;
  const current = await open(f);
  const {overlay} = current;
  assert.equal(overlay.querySelector('[data-payment="card"]').disabled, true);
  assert.equal(overlay.querySelector('[data-payment="ach"]').getAttribute('aria-pressed'), 'true');
  assert.match(overlay.querySelector('#nxtPickupPaymentNote').textContent, /\$1,500/);
  await cancel(current);
});

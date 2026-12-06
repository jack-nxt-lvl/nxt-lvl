const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'gms-checkout.js'), 'utf8');
const linkPage = readFileSync(join(__dirname, '..', 'approved-checkout.js'), 'utf8');
const checkoutLink = 'RR-' + 'a'.repeat(32) + '.' + 'b'.repeat(64);
const receipt = {orderId:'NXT-ABC123-ABCDEF', receipt:'a'.repeat(64)};
const prepared = {...receipt, totalCents:12345, status:'awaiting_authorization',
  authorization:{version:'test-authorization-v1', text:'I authorize a one-time debit of $123.45 USD for this order.'}};
const details = {total:123.45, fulfillment:'shipping', checkoutLink,
  researchConsent:{attestation:true, policyVersion:'2026-10-17-final-sale'},
  customer:{name:'Example Research Buyer', email:'buyer@example.com', phone:'5555550100',
    address:'100 Test Avenue', unit:'Suite 2', city:'Miami', state:'FL', zip:'33137'}};
const bank = {accountHolder:'Example Research Buyer', accountType:'C', routingNumber:'021000021',
  accountNumber:'987654321012', confirmAccountNumber:'987654321012',
  address:'100 Test Avenue Suite 2', city:'Miami', state:'FL', zip:'33137'};
const accepted = {version:'test-authorization-v1', text:'I authorize <this exact text> for $123.45 USD.',
  acceptedAt:'2026-11-28T15:00:00.000Z', accountType:'C', accountMask:'••••1012'};

// Minimal DOM fixture for the public form/events API. Network and storage are observed
// at their boundaries; no production helper functions are replaced or exported.
function fixture({initial, fetchImpl, storageAvailable = true} = {}) {
  const store = new Map(initial ? [['nxtGmsOrderV1', JSON.stringify(initial)]] : []);
  const writes = [], calls = [];
  const document = {activeElement:null};
  class Element {
    constructor(tag) {
      this.tagName = tag.toLowerCase(); this.children = []; this.parentNode = null;
      this.attributes = new Map(); this.listeners = new Map(); this.className = '';
      this.value = ''; this.checked = false; this.disabled = false; this.hidden = false; this._text = '';
    }
    get isConnected() {
      for (let node = this; node; node = node.parentNode) if (node === document) return true;
      return false;
    }
    get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
    set textContent(text) {
      this.children.forEach(child => { child.parentNode = null; });
      this.children = []; this._text = String(text);
    }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    appendChild(child) {
      child.remove(); child.parentNode = this; this.children.push(child); return child;
    }
    remove() {
      if (this.parentNode?.children) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    get classList() {
      return {add:(...names) => { this.className = [...new Set(this.className.split(/\s+/).filter(Boolean).concat(names))].join(' '); }};
    }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    getClientRects() {
      for (let node = this; node && node !== document; node = node.parentNode) if (node.hidden) return [];
      return this.isConnected ? [{}] : [];
    }
    addEventListener(type, listener) {
      this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
    }
    async fire(type, properties = {}) {
      const event = {type, preventDefault() {}, ...properties};
      return Promise.all((this.listeners.get(type) || []).map(listener => listener(event)));
    }
    matches(selector) {
      if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
      if (selector.startsWith('#')) return this.id === selector.slice(1);
      const match = selector.match(/^([a-z][a-z0-9-]*)?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/);
      if (!match || (match[1] && this.tagName !== match[1])) return false;
      if (!match[2]) return true;
      const value = this.attributes.get(match[2]) ?? this[match[2]];
      return match[3] !== undefined ? String(value) === match[3] : value !== undefined;
    }
    querySelectorAll(selector) {
      const options = selector.split(',').map(value => value.trim());
      const result = [];
      for (const child of this.children) {
        if (options.some(option => child.matches(option))) result.push(child);
        result.push(...child.querySelectorAll(selector));
      }
      return result;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  document.head = new Element('head'); document.head.parentNode = document;
  document.body = new Element('body'); document.body.parentNode = document;
  document.createElement = tag => new Element(tag);
  document.getElementById = id => document.body.querySelector('#' + id) || document.head.querySelector('#' + id);
  const sessionStorage = {
    getItem:key => store.get(key) ?? null,
    setItem(key, value) {
      if (!storageAvailable) throw new Error('Storage unavailable');
      writes.push({key, value}); store.set(key, value);
    }
  };
  const window = {};
  const fetch = async (path, options) => {
    const call = {path, body:JSON.parse(options.body)};
    calls.push(call);
    const result = fetchImpl ? await fetchImpl(call, {store, writes, calls}) :
      (call.body.action === 'prepare' ? prepared : {...receipt, totalCents:12345, status:'pending', authorization:accepted});
    return {ok:result?.ok !== false, status:result?.httpStatus || (result?.ok === false ? 400 : 200), json:async () => result};
  };
  vm.runInNewContext(source, {window, document, sessionStorage, fetch, AbortSignal, Intl});
  return {window, document, store, writes, calls};
}

async function openForm(f, checkout = details) {
  const completion = f.window.NxtGmsCheckout.start(checkout, [{key:'material::0', qty:1}]);
  await new Promise(setImmediate);
  const form = f.document.body.querySelector('form');
  assert.ok(form, 'Bank authorization form is visible');
  return {form, completion};
}

function fill(form, overrides = {}) {
  for (const [name, value] of Object.entries({...bank, ...overrides})) {
    const input = form.querySelector('[name="' + name + '"]');
    assert.ok(input, name + ' has a form control');
    input.value = value;
  }
  form.querySelector('input[type="checkbox"]').checked = true;
}

function close(f) {
  f.document.body.querySelectorAll('button').find(button => ['Cancel', 'Close'].includes(button.textContent)).onclick();
}

test('opening a private link shows the approved order and requires Yes before requesting ACH preparation', async () => {
  const f = fixture({fetchImpl:async ({body}) => {
    assert.equal(body.action, 'prepare');
    return prepared;
  }});
  const elements = {};
  for (const [id, tag] of Object.entries({
    'link-status':'p', 'approved-order':'section', 'order-number':'p', 'order-items':'ul',
    fulfillment:'p', discount:'p', 'order-total':'p', 'approved-payment':'form', 'payment-terms':'select', 'terms-error':'p'
  })) {
    const el = f.document.createElement(tag);
    el.id = id;
    elements[id] = el;
    f.document.body.append(el);
  }
  const form = elements['approved-payment'];
  const continueButton = f.document.createElement('button');
  form.append(continueButton);
  const historyChanges = [];
  f.window.NxtFulfillment = {label:() => 'Standard shipping'};
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    f.calls.push({path:url, body});
    return { ok:true, json:async () => ({ orderId:receipt.orderId, totalCents:12345,
      items:[{ name:'Reference material', label:'1 vial', quantity:2 }], mode:'shipping', shippingCents:1200 }) };
  };
  await vm.runInNewContext(linkPage, {window:f.window, document:f.document, fetch, AbortSignal, Intl,
    location:{hash:'#' + checkoutLink, pathname:'/approved-checkout.html'},
    history:{replaceState:(_, __, url) => historyChanges.push(url)}});
  assert.deepEqual(historyChanges, ['/approved-checkout.html']);
  assert.deepEqual(f.calls.map(call => call.body), [{ action:'review', checkoutLink }]);
  assert.match(elements['order-items'].textContent, /2 × Reference material/);
  assert.match(elements['order-total'].textContent, /123\.45/);
  elements['payment-terms'].value = 'no';
  await form.fire('submit');
  assert.equal(f.calls.length, 1);
  elements['payment-terms'].value = 'yes';
  const completion = form.fire('submit');
  await new Promise(setImmediate);
  assert.deepEqual(f.calls[1].body, { action:'prepare', checkoutLink,
    researchConsent:{ attestation:true, policyVersion:'2026-10-17-final-sale' }, confirmedTotalCents:12345 });
  assert.equal(f.document.body.querySelector('input[type="checkbox"]').checked, false);
  assert.equal(f.writes.some(write => write.value.includes(checkoutLink)), false);
  close(f);
  await completion;
});

test('bank authorization starts unchecked, shows the server total, and requires explicit consent', async () => {
  const f = fixture();
  const {form, completion} = await openForm(f);
  const consent = form.querySelector('input[type="checkbox"]');
  assert.equal(consent.checked, false);
  assert.match(f.document.body.textContent, /\$123\.45 USD/);
  assert.match(form.textContent, /I authorize a one-time debit of \$123\.45 USD/);
  assert.equal(form.querySelector('[name="address"]').maxLength, 160);
  fill(form);
  consent.checked = false;
  await form.fire('submit');
  assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
  assert.equal(consent.getAttribute('aria-invalid'), 'true');
  assert.equal(f.document.activeElement, consent);
  close(f); await completion;
  assert.equal(form.querySelector('[name="accountNumber"]').value, '');
});

test('prefilled buyer details remain editable and focus starts on the first incomplete bank field', async () => {
  for (const accountHolder of ['Reviewed Buyer', '', 'A', 'A'.repeat(121), 'Buyer\u0000Name']) {
    const f = fixture({fetchImpl:async () => ({...prepared, accountHolder})});
    const {form, completion} = await openForm(f, {...details, customer:{...details.customer, name:accountHolder}});
    const holder = form.querySelector('[name="accountHolder"]');
    assert.equal(holder.value, accountHolder);
    assert.equal(f.document.activeElement.name, accountHolder === 'Reviewed Buyer' ? 'accountType' : 'accountHolder');
    assert.equal(form.querySelector('[name="accountType"]').value, '');
    assert.equal(form.querySelector('input[type="checkbox"]').checked, false);
    for (const name of ['address','city','state','zip']) assert.equal(form.querySelector('[name="' + name + '"]').value, bank[name]);
    assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
    close(f); await completion;
  }
});

test('pickup opens the separate billing section and requires the bank billing address before submission', async () => {
  const f = fixture();
  const {name, email, phone} = details.customer;
  const {form, completion} = await openForm(f, {total:details.total, fulfillment:'pickup',
    researchConsent:details.researchConsent, customer:{name, email, phone}});
  const billing = form.querySelector('.nxt-gms-billing');
  assert.equal(billing.open, true);
  assert.equal(billing.querySelector('summary').textContent, 'Bank billing address');
  assert.equal(form.querySelector('[name="address"]').value, '');
  fill(form, {address:''});
  await form.fire('submit');
  assert.equal(f.document.activeElement.name, 'address');
  assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
  form.querySelector('[name="address"]').value = bank.address;
  await form.fire('submit');
  await completion;
  assert.equal(f.calls[0].body.fulfillment, 'pickup');
  assert.deepEqual(f.calls[0].body.customer, {name, email, phone});
  assert.equal(f.calls[1].body.bank.address, bank.address);
});

test('cancel and receipt close restore the connected checkout launcher across intermediate dialogs', async () => {
  for (const outcome of ['cancel','submitted']) {
    const f = fixture();
    const launcher = f.document.createElement('button'); launcher.textContent = 'Checkout';
    f.document.body.append(launcher); launcher.focus();
    const {form, completion} = await openForm(f);
    if (outcome === 'submitted') { fill(form); await form.fire('submit'); await completion; }
    close(f); await completion;
    assert.equal(f.document.activeElement, launcher);
    assert.equal(f.document.activeElement.isConnected, true);
    assert.deepEqual(f.calls.map(call => call.body.action), outcome === 'cancel' ? ['prepare'] : ['prepare','submit']);
  }
});

test('dialog close uses the recovery control when the original checkout launcher was removed', async () => {
  const f = fixture(), launcher = f.document.createElement('button');
  f.document.body.append(launcher); launcher.focus();
  const {completion} = await openForm(f); launcher.remove();
  close(f); await completion;
  assert.equal(f.document.activeElement, f.document.getElementById('nxtGmsPaymentRecovery'));
});

test('the removed customer Continue button and disabled checkout button in a closed cart are not focus targets', async () => {
  for (const hideRecovery of [false, true]) {
    const f = fixture(), continueButton = f.document.createElement('button');
    f.document.body.append(continueButton); continueButton.focus(); continueButton.remove();
    const closedCart = f.document.createElement('div'); closedCart.hidden = true;
    const checkout = f.document.createElement('button'); checkout.id = 'cartCheckoutBtn'; checkout.disabled = true;
    closedCart.append(checkout); f.document.body.append(closedCart);
    const opener = f.document.createElement('button'); opener.id = 'cartToggle'; f.document.body.append(opener);
    const {completion} = await openForm(f);
    const recovery = f.document.getElementById('nxtGmsPaymentRecovery'); recovery.hidden = hideRecovery;
    close(f); await completion;
    assert.equal(f.document.activeElement, hideRecovery ? opener : recovery);
    assert.notEqual(f.document.activeElement, checkout);
    assert.equal(f.document.activeElement.disabled, false);
    assert.equal(f.document.activeElement.isConnected, true);
  }
});

test('preparation failure with no receipt restores the visible cart opener instead of body or disabled checkout', async () => {
  const f = fixture({fetchImpl:async () => ({ok:false,httpStatus:503,error:'Temporarily unavailable.'})});
  f.document.body.focus();
  const checkout = f.document.createElement('button'); checkout.id = 'cartCheckoutBtn'; checkout.disabled = true;
  const opener = f.document.createElement('button'); opener.id = 'cartToggle';
  f.document.body.append(checkout, opener);
  await f.window.NxtGmsCheckout.start(details, [{key:'material::0',qty:1}]);
  assert.equal(f.document.getElementById('nxtGmsPaymentRecovery'), null);
  close(f);
  assert.equal(f.document.activeElement, opener);
});

test('consent validation retains the full authorization association and clears only temporary error descriptions', async () => {
  const f = fixture(), {form, completion} = await openForm(f);
  fill(form);
  const consent = form.querySelector('input[type="checkbox"]');
  const authorizationId = form.querySelector('.nxt-gms-authorization').id;
  const errorId = form.querySelector('.nxt-checkout-error').id;
  consent.checked = false;
  await form.fire('submit');
  assert.deepEqual(consent.getAttribute('aria-describedby').split(/\s+/), [authorizationId, errorId]);
  consent.checked = true;
  const routing = form.querySelector('[name="routingNumber"]'); routing.value = 'invalid';
  await form.fire('submit');
  assert.equal(consent.getAttribute('aria-describedby'), authorizationId);
  assert.equal(consent.getAttribute('aria-invalid'), null);
  assert.equal(routing.getAttribute('aria-describedby'), errorId);
  assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
  close(f); await completion;
});

test('a preparation validation rejection offers Review cart without retrying or deleting an existing receipt', async () => {
  for (const httpStatus of [400, 409, 403, 503]) {
    const f = fixture({initial:receipt, fetchImpl:async () => ({ok:false,httpStatus,
      error:'An item in this order is no longer available. Review the cart.'})});
    let opened = 0; f.window.openCart = () => { opened++; };
    const saved = f.store.get('nxtGmsOrderV1');
    await f.window.NxtGmsCheckout.start(details, [{key:'retired-material::0',qty:1}]);
    assert.equal(f.document.body.querySelector('form'), null);
    const reviewCart = f.document.body.querySelectorAll('button').find(button => button.textContent === 'Review cart');
    if (httpStatus === 400 || httpStatus === 409) { assert.ok(reviewCart); reviewCart.onclick(); assert.equal(opened, 1); }
    else { assert.equal(reviewCart, undefined); assert.equal(opened, 0); }
    assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
    assert.equal(f.store.get('nxtGmsOrderV1'), saved);
    assert.equal(f.writes.length, 0);
  }
});

test('a mismatched prepared amount never requests bank authorization or submits a debit', async () => {
  const f = fixture({fetchImpl:async () => ({...prepared, totalCents:12346})});
  await f.window.NxtGmsCheckout.start(details, []);
  assert.equal(f.calls[0].body.confirmedTotalCents, 12345);
  assert.equal(f.document.body.querySelector('form'), null);
  assert.match(f.document.body.textContent, /total could not be verified/);
  assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
  assert.equal(f.writes.length, 0);
});

test('invalid bank fields fail locally without stranding a payment at the server', async t => {
  const cases = [
    ['routing checksum', {routingNumber:'021000022'}, 'routingNumber'],
    ['zero routing', {routingNumber:'000000000'}, 'routingNumber'],
    ['zero account', {accountNumber:'0000', confirmAccountNumber:'0000'}, 'accountNumber'],
    ['account mismatch', {confirmAccountNumber:'987654321013'}, 'confirmAccountNumber'],
    ['unsupported state', {state:'AE'}, 'state'],
    ['long address', {address:'A'.repeat(161)}, 'address'],
    ['long city', {city:'A'.repeat(81)}, 'city'],
    ['invalid holder', {accountHolder:'Name\u0000Here'}, 'accountHolder']
  ];
  for (const [label, values, field] of cases) await t.test(label, async () => {
    const f = fixture();
    const {form, completion} = await openForm(f);
    fill(form, values);
    await form.fire('submit');
    assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
    assert.equal(form.querySelector('[name="' + field + '"]').getAttribute('aria-invalid'), 'true');
    close(f); await completion;
  });
});

test('double submission and a lost response send one debit only, with a receipt saved before the request', async () => {
  let rejectSubmit;
  const f = fixture({fetchImpl:async (call, observed) => {
    if (call.body.action === 'prepare') return prepared;
    if (call.body.action === 'submit') {
      assert.deepEqual(JSON.parse(observed.store.get('nxtGmsOrderV1')), receipt);
      assert.equal(call.body.bank.accountNumber, bank.accountNumber);
      assert.equal(call.body.authorization.accepted, true);
      assert.equal(call.body.authorization.version, prepared.authorization.version);
      return new Promise((_resolve, reject) => { rejectSubmit = reject; });
    }
    return {...receipt, totalCents:12345, status:'pending', authorization:accepted};
  }});
  const {form, completion} = await openForm(f);
  fill(form);
  const first = form.fire('submit');
  const second = form.fire('submit');
  assert.equal(f.calls.filter(call => call.body.action === 'submit').length, 1);
  assert.equal(form.querySelector('[name="accountNumber"]').value, '');
  rejectSubmit(Object.assign(new Error('Response lost'), {name:'TimeoutError'}));
  await Promise.all([first, second, completion]);
  assert.equal(f.calls.filter(call => call.body.action === 'submit').length, 1);
  assert.match(f.document.body.textContent, /Bank payment needs review/);
  assert.match(f.document.body.textContent, /Do not submit another payment/);
  for (const write of f.writes) {
    assert.equal(write.key, 'nxtGmsOrderV1');
    assert.deepEqual(JSON.parse(write.value), receipt);
    assert.ok(!write.value.includes(bank.accountNumber));
    assert.ok(!write.value.includes(bank.routingNumber));
  }
  const recovery = f.document.getElementById('nxtGmsPaymentRecovery');
  await recovery.onclick();
  assert.deepEqual(f.calls.map(call => call.body.action), ['prepare', 'submit', 'status']);
  assert.match(f.document.body.textContent, /Bank payment pending/);
});

test('accepted authorization remains available after submission and is rendered as text with a masked account', async () => {
  const f = fixture({fetchImpl:async call => call.body.action === 'prepare' ? prepared :
    {...receipt, totalCents:12345, status:'approved', providerReference:'GMS-TEST-42', authorization:accepted}});
  const {form, completion} = await openForm(f);
  fill(form);
  await form.fire('submit'); await completion;
  const copy = f.document.body.querySelector('.nxt-gms-authorization-copy');
  assert.equal(copy.hidden, false);
  assert.match(copy.textContent, /I authorize <this exact text>/);
  assert.match(copy.textContent, /2026-11-28T15:00:00\.000Z/);
  assert.match(copy.textContent, /Checking account ••••1012/);
  assert.match(copy.textContent, /test-authorization-v1/);
  assert.match(f.document.body.textContent, /not a guarantee of final settlement/);
  assert.equal(copy.querySelector('script'), null);
  assert.ok(!f.document.body.textContent.includes(bank.accountNumber));
});

test('saved receipts recover status and authorization without any new debit request', async () => {
  const f = fixture({initial:{...receipt, action:'submit', totalCents:1}, fetchImpl:async () =>
    ({...receipt, totalCents:12345, status:'pending', authorization:accepted})});
  assert.equal(f.calls.length, 0);
  const recovery = f.document.getElementById('nxtGmsPaymentRecovery');
  assert.equal(recovery.textContent, 'Check bank payment');
  await recovery.onclick();
  assert.deepEqual(f.calls, [{path:'/api/gms-ach', body:{action:'status', ...receipt}}]);
  assert.equal(f.document.body.querySelector('.nxt-gms-authorization-copy').hidden, false);
  close(f);
  assert.equal(f.document.getElementById('nxtGmsPaymentRecovery'), recovery);
  await recovery.onclick();
  assert.ok(f.calls.every(call => call.body.action === 'status'));
});

test('unknown status or an unrelated response is not presented as approved', async () => {
  for (const data of [
    {...receipt, totalCents:12345, status:'unexpected_state', authorization:accepted},
    {...receipt, orderId:'NXT-OTHER-ABCDEF', totalCents:12345, status:'approved', authorization:accepted}
  ]) {
    const f = fixture({initial:receipt, fetchImpl:async () => data});
    await f.window.NxtGmsCheckout.showStatus();
    assert.match(f.document.body.textContent, /Bank payment needs review/);
    assert.doesNotMatch(f.document.body.textContent, /Bank payment approved by GMS/);
    if (data.orderId !== receipt.orderId) assert.equal(f.document.body.querySelector('.nxt-gms-authorization-copy').hidden, true);
  }
});

test('unavailable receipt storage prevents bank entry and any debit submission', async () => {
  const f = fixture({storageAvailable:false});
  await f.window.NxtGmsCheckout.start(details, []);
  assert.equal(f.document.body.querySelector('form'), null);
  assert.deepEqual(f.calls.map(call => call.body.action), ['prepare']);
  assert.match(f.document.body.textContent, /No bank payment has been submitted/);
});

test('a stale approved response shows its last check time and cannot look like a fresh approval', async () => {
  const lastCheckedAt = Date.parse('2026-11-28T15:05:00.000Z');
  let refreshes = 0;
  const f = fixture({initial:receipt, fetchImpl:async () => {
    refreshes++;
    return {...receipt, totalCents:12345, status:'approved', authorization:accepted,
      lastCheckedAt:lastCheckedAt + (refreshes > 1 ? 60000 : 0), statusCheckUnavailable:refreshes === 1};
  }});
  await f.window.NxtGmsCheckout.showStatus();
  assert.equal(f.document.body.querySelector('h2').textContent, 'Current bank status unavailable');
  assert.match(f.document.body.textContent, /current GMS status could not be refreshed/);
  assert.match(f.document.body.textContent, /last reported status was approved/);
  assert.match(f.document.body.textContent, /not a fresh confirmation/);
  const checked = f.document.body.querySelector('.nxt-gms-checked-at');
  assert.equal(checked.textContent, 'Last checked with GMS: ' + new Intl.DateTimeFormat('en-US', {
    year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short'
  }).format(lastCheckedAt));
  assert.equal(f.document.body.querySelector('.nxt-gms-authorization-copy').hidden, false);
  const oldTime = checked.textContent;
  const refresh = f.document.body.querySelectorAll('button').find(button => button.textContent === 'Refresh status');
  await refresh.onclick();
  assert.equal(f.document.body.querySelector('h2').textContent, 'Bank payment approved by GMS');
  assert.doesNotMatch(f.document.body.textContent, /not a fresh confirmation/);
  assert.notEqual(checked.textContent, oldTime);
  assert.ok(f.calls.every(call => call.body.action === 'status'));
});

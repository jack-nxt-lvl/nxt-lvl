(function () {
  'use strict';
  if (window.NxtGmsCheckout) return;

  const savedKey = 'nxtGmsOrderV1';
  const statuses = new Set(['awaiting_authorization', 'submitting', 'pending', 'approved', 'declined', 'failed', 'needs_review']);
  const states = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI'.split(' '));
  let starting = false;
  let activeView = null;
  let returnFocus = null;
  let viewNumber = 0;

  const style = document.createElement('style');
  style.textContent = `
    .nxt-gms-fields{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:16px 0}.nxt-gms-fields>.wide{grid-column:1/-1}.nxt-gms-fields label{min-width:0}.nxt-gms-fields input,.nxt-gms-fields select{display:block;margin-top:5px;box-sizing:border-box}.nxt-gms-total{font-size:24px;font-weight:800;color:#e7dcff;margin:16px 0}.nxt-gms-order{font-size:13px;color:#c4b5fd;overflow-wrap:anywhere}.nxt-gms-authorization{white-space:pre-line;overflow-wrap:anywhere;font-size:13px;line-height:1.6;padding:15px;border:1px solid #65517c;border-radius:12px;background:#17131f}.nxt-checkout-card .nxt-gms-consent{display:flex;align-items:flex-start;gap:12px;margin:18px 0;font-size:14px}.nxt-checkout-card .nxt-gms-consent input{width:20px;min-width:20px;height:20px;min-height:20px;flex-shrink:0;margin-top:3px;padding:0}.nxt-gms-help{font-size:12px;line-height:1.6;color:#b8b2c4}.nxt-gms-status{font-size:14px;line-height:1.6;color:#d8d1e4}.nxt-gms-reference{font-size:12px;overflow-wrap:anywhere}.nxt-gms-support{display:inline-block;margin-top:12px;font-size:14px}.nxt-gms-billing{margin:12px 0 20px;border:1px solid #494053;border-radius:12px;padding:2px 12px}.nxt-gms-billing summary{cursor:pointer;padding:12px 0;min-height:44px;line-height:1.4;font-size:13px;font-weight:700;color:#eee}.nxt-gms-billing[open] summary{border-bottom:1px solid #494053;margin-bottom:10px}.nxt-gms-billing .nxt-gms-fields{margin:10px 0}.nxt-gms-form h3{font-size:17px;margin:22px 0 8px}.nxt-gms-form [aria-invalid=true]{border-color:#fca5a5}.nxt-gms-form .nxt-checkout-error{font-size:14px;line-height:1.5}.nxt-gms-form [hidden]{display:none!important}body:has(#nxtBankPaymentRecovery) .nxt-gms-recovery{bottom:calc(max(16px,env(safe-area-inset-bottom)) + 58px)}
    @media(max-width:620px){.nxt-gms-fields{grid-template-columns:1fr}.nxt-gms-fields input,.nxt-gms-fields select{font-size:16px}.nxt-gms-authorization,.nxt-gms-help{font-size:14px}}
  `;
  document.head.appendChild(style);

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = String(text);
    return el;
  }

  function dollars(cents) {
    return new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'}).format(cents / 100) + ' USD';
  }

  function validReceipt(value) {
    return value && typeof value === 'object' && /^NXT-[A-Z0-9]+-[A-F0-9]{6}$/.test(value.orderId || '') &&
      typeof value.receipt === 'string' && /^[a-f0-9]{64}$/.test(value.receipt)
      ? {orderId:value.orderId, receipt:value.receipt} : null;
  }

  function readReceipt() {
    try { return validReceipt(JSON.parse(sessionStorage.getItem(savedKey))); } catch (_) { return null; }
  }

  function saveReceipt(value) {
    const receipt = validReceipt(value);
    if (!receipt) throw new Error('The bank-payment receipt could not be verified. Contact support before continuing.');
    try {
      // Persist only the order identifier and its status token, never bank fields.
      sessionStorage.setItem(savedKey, JSON.stringify(receipt));
      const saved = readReceipt();
      if (!saved || saved.orderId !== receipt.orderId || saved.receipt !== receipt.receipt) throw new Error('Storage unavailable');
    } catch (_) {
      throw new Error('Your browser could not save the payment receipt. No bank payment has been submitted. Allow browser session storage before continuing.');
    }
    recoveryControl();
    return receipt;
  }

  async function post(path, body) {
    // A payment submission is sent once. A timeout must be reconciled through status.
    const response = await fetch(path, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body), signal:AbortSignal.timeout(30000)
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data !== 'object') {
      const failure = new Error(typeof data?.error === 'string' ? data.error : 'The bank-payment service did not return a confirmed result.');
      failure.httpStatus = response.status;
      throw failure;
    }
    return data;
  }

  function canRestoreFocus(node) {
    if (!node?.isConnected || node === document.body || node.disabled || node.hidden ||
        node.getAttribute('aria-disabled') === 'true' || !node.getClientRects().length) return false;
    const visibility = window.getComputedStyle?.(node)?.visibility;
    return visibility !== 'hidden' && visibility !== 'collapse';
  }

  function dialog(title, message) {
    if (activeView) activeView.close(false);
    // Keep the checkout launcher through progress, bank-entry and receipt views.
    if (!canRestoreFocus(returnFocus)) {
      const focused = document.activeElement;
      returnFocus = canRestoreFocus(focused) ? focused : null;
    }
    const overlay = element('div', 'nxt-checkout-overlay');
    const card = element('div', 'nxt-checkout-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    const heading = element('h2', '', title);
    heading.id = 'nxtGmsDialog' + (++viewNumber);
    heading.tabIndex = -1;
    card.setAttribute('aria-labelledby', heading.id);
    const messageEl = element('p', 'nxt-gms-status', message);
    messageEl.setAttribute('role', 'status');
    messageEl.setAttribute('aria-live', 'polite');
    const body = element('div');
    const actions = element('div', 'nxt-checkout-actions');
    const closeButton = element('button', 'nxt-checkout-cancel', 'Close');
    closeButton.type = 'button';
    actions.append(closeButton);
    card.append(heading, messageEl, body, actions);
    overlay.append(card);
    const view = {
      overlay, card, heading, message:messageEl, body, actions, closeButton, onClose:null,
      remove() {
        overlay.remove();
        if (activeView === view) activeView = null;
      },
      close(restoreFocus = true) {
        view.remove();
        if (view.onClose) view.onClose();
        if (restoreFocus) {
          const target = [returnFocus, document.getElementById('nxtGmsPaymentRecovery'),
            document.getElementById('cartToggle'), document.getElementById('cartCheckoutBtn')].find(canRestoreFocus);
          returnFocus = null;
          target?.focus();
        }
      }
    };
    closeButton.onclick = () => view.close();
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!closeButton.disabled) view.close();
      }
      if (event.key !== 'Tab') return;
      const focusable = [...card.querySelectorAll('a[href],button,input,select,textarea,[tabindex="0"]')]
        .filter(el => !el.disabled && !el.hidden && el.getClientRects().length);
      if (!focusable.length) { event.preventDefault(); heading.focus(); return; }
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === heading)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    });
    activeView = view;
    document.body.append(overlay);
    heading.focus();
    return view;
  }

  function recoveryControl() {
    if (!readReceipt() || document.getElementById('nxtGmsPaymentRecovery')) return;
    const button = element('button', 'nxt-bank-payment-recovery nxt-gms-recovery', 'Check bank payment');
    button.type = 'button';
    button.id = 'nxtGmsPaymentRecovery';
    button.setAttribute('aria-label', 'Check GMS bank payment');
    button.onclick = () => showStatus();
    document.body.append(button);
  }

  function checkedStatus(data, receipt, expectedTotal) {
    if (!data || data.orderId !== receipt.orderId || !Number.isSafeInteger(data.totalCents) || data.totalCents <= 0 ||
        (expectedTotal !== undefined && data.totalCents !== expectedTotal)) return null;
    return {...data, status:statuses.has(data.status) ? data.status : 'needs_review'};
  }

  async function showStatus(initialResult, receiptOverride) {
    const receipt = validReceipt(receiptOverride) || readReceipt();
    if (!receipt) {
      dialog('Bank payment status', 'For your bank payment status, check your email or contact NXT LVL with your order number.');
      return;
    }
    const view = dialog('Checking bank payment', 'Order ' + receipt.orderId);
    const summary = element('p', 'nxt-gms-order');
    const reference = element('p', 'nxt-gms-reference');
    const checkedAt = element('p', 'nxt-gms-checked-at nxt-gms-reference');
    const authorizationCopy = element('section', 'nxt-gms-authorization-copy');
    authorizationCopy.setAttribute('aria-label', 'Your accepted ACH authorization');
    authorizationCopy.hidden = true;
    const support = element('a', 'nxt-gms-support', 'Contact support about this order');
    support.href = '/about.html#support';
    view.body.append(summary, reference, checkedAt, authorizationCopy, support);
    const refresh = element('button', 'nxt-checkout-continue', 'Refresh status');
    refresh.type = 'button';
    view.actions.append(refresh);

    function render(data) {
      const current = checkedStatus(data, receipt);
      const status = current?.status || 'needs_review';
      const messages = {
        awaiting_authorization:['Awaiting bank authorization', 'No bank payment has been submitted for this order. Reopen your private checkout link to review and authorize it.'],
        submitting:['Bank payment processing', 'Your bank payment is being processed. Keep this order number and check its status before taking any further payment action.'],
        pending:['Bank payment pending', 'Your payment request is pending with GMS. This is not a confirmation of settled funds. Do not submit another payment for this order.'],
        approved:['Bank payment approved by GMS', 'GMS reports this payment as approved. Payment and fulfillment review still apply; this is not a guarantee of final settlement. Contact support before paying again.'],
        declined:['Bank payment declined', 'GMS declined this payment. Contact support with this order number before trying another payment.'],
        failed:['Bank payment could not be completed', 'Contact support with this order number before trying another payment.'],
        needs_review:['Bank payment needs review', 'The payment result needs confirmation. Do not submit another payment. Refresh the status or contact support with this order number.']
      };
      const stale = current?.statusCheckUnavailable === true;
      const lastStatus = {awaiting_authorization:'awaiting authorization', submitting:'processing', pending:'pending',
        approved:'approved', declined:'declined', failed:'failed', needs_review:'needs review'}[status];
      view.heading.textContent = stale ? 'Current bank status unavailable' : messages[status][0];
      view.message.textContent = stale
        ? 'The current GMS status could not be refreshed. The last reported status was ' + lastStatus + '. This is not a fresh confirmation. Do not submit another payment; refresh the status or contact support. Order fulfillment remains subject to review.'
        : messages[status][1];
      summary.textContent = 'Order ' + receipt.orderId + (current ? ' · ' + dollars(current.totalCents) : '');
      reference.textContent = typeof current?.providerReference === 'string' && current.providerReference
        ? 'GMS reference: ' + current.providerReference : '';
      const checkedTime = ['number', 'string'].includes(typeof current?.lastCheckedAt) ? new Date(current.lastCheckedAt) : null;
      checkedAt.textContent = checkedTime && Number.isFinite(checkedTime.getTime())
        ? 'Last checked with GMS: ' + new Intl.DateTimeFormat('en-US', {year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short'}).format(checkedTime)
        : stale ? 'No successful status-check time is available.' : '';
      authorizationCopy.textContent = '';
      authorizationCopy.hidden = true;
      const authorization = current?.authorization;
      if (typeof authorization?.text === 'string' && authorization.text.trim() &&
          typeof authorization.version === 'string' && authorization.version.trim() &&
          typeof authorization.acceptedAt === 'string' && Number.isFinite(Date.parse(authorization.acceptedAt))) {
        const type = {C:'Checking', S:'Savings'}[authorization.accountType] || 'Bank';
        const mask = typeof authorization.accountMask === 'string' && /^[•*Xx]{2,}\d{1,4}$/.test(authorization.accountMask)
          ? authorization.accountMask : '(masked account unavailable)';
        authorizationCopy.append(
          element('h3', '', 'Your accepted ACH authorization'),
          element('div', 'nxt-gms-authorization', authorization.text),
          element('p', 'nxt-gms-reference', 'Accepted: ' + new Date(authorization.acceptedAt).toISOString()),
          element('p', 'nxt-gms-reference', type + ' account ' + mask),
          element('p', 'nxt-gms-reference', 'Authorization version: ' + authorization.version)
        );
        authorizationCopy.hidden = false;
      }
    }

    async function check() {
      if (refresh.disabled) return;
      refresh.disabled = true;
      refresh.setAttribute('aria-busy', 'true');
      try {
        const data = await post('/api/gms-ach', {action:'status', ...receipt});
        if (view.overlay.isConnected) render(data);
      } catch (_) {
        if (view.overlay.isConnected) {
          view.heading.textContent = 'Bank status temporarily unavailable';
          view.message.textContent = 'We could not confirm your payment status. Do not submit another payment. Check again or contact support with your order number.';
          summary.textContent = 'Order ' + receipt.orderId;
          reference.textContent = '';
        }
      } finally {
        refresh.disabled = false;
        refresh.removeAttribute('aria-busy');
      }
    }
    refresh.onclick = check;
    if (initialResult) render(initialResult); else await check();
  }

  function bankForm(prepared, details, receipt) {
    return new Promise(resolve => {
      let submitted = false;
      const view = dialog('Secure ACH payment', 'Enter your bank details, then authorize the exact amount below. No debit is submitted until you select Authorize & pay.');
      const order = element('p', 'nxt-gms-order', 'Order ' + receipt.orderId);
      const total = element('p', 'nxt-gms-total', dollars(prepared.totalCents));
      const form = element('form', 'nxt-gms-form');
      form.id = 'nxtGmsBankForm' + viewNumber;
      form.noValidate = true;
      form.autocomplete = 'off';
      const fields = {};

      function field(parent, name, label, options = {}) {
        const wrapper = element('label', options.wide ? 'wide' : '', label);
        const input = element('input');
        input.id = form.id + '-' + name;
        input.name = name;
        input.type = options.type || 'text';
        input.required = true;
        input.autocomplete = options.autocomplete || 'off';
        input.spellcheck = false;
        if (options.maxLength) input.maxLength = options.maxLength;
        if (options.inputMode) input.inputMode = options.inputMode;
        if (options.value) input.value = String(options.value);
        wrapper.htmlFor = input.id;
        wrapper.append(input);
        parent.append(wrapper);
        fields[name] = input;
        return input;
      }

      const bankFields = element('div', 'nxt-gms-fields');
      field(bankFields, 'accountHolder', 'Account holder name', {wide:true, maxLength:120, value:prepared.accountHolder || prepared.defaultAccountHolder || details.customer?.name});
      const accountLabel = element('label', '', 'Bank account type');
      const accountType = element('select');
      accountType.id = form.id + '-accountType';
      accountType.name = 'accountType';
      accountType.required = true;
      for (const [value, label] of [['', 'Select an account type'], ['C', 'Checking'], ['S', 'Savings']]) {
        const option = element('option', '', label);
        option.value = value;
        accountType.append(option);
      }
      accountLabel.htmlFor = accountType.id;
      accountLabel.append(accountType);
      bankFields.append(accountLabel);
      fields.accountType = accountType;
      field(bankFields, 'routingNumber', 'Routing number (9 digits)', {maxLength:9, inputMode:'numeric'});
      field(bankFields, 'accountNumber', 'Account number (3–17 digits)', {type:'password', maxLength:17, inputMode:'numeric'});
      field(bankFields, 'confirmAccountNumber', 'Confirm account number', {type:'password', maxLength:17, inputMode:'numeric'});

      const billingFields = element('div', 'nxt-gms-fields');
      const customer = details.fulfillment === 'pickup' ? {} : (details.customer || {});
      const hasShippingAddress = Boolean(customer.address && customer.city && customer.state && customer.zip);
      field(billingFields, 'address', 'Bank billing street address', {wide:true, maxLength:160, value:[customer.address, customer.unit].filter(Boolean).join(' '), autocomplete:'billing street-address'});
      field(billingFields, 'city', 'Billing city', {maxLength:80, value:customer.city, autocomplete:'billing address-level2'});
      field(billingFields, 'state', 'Billing state (2-letter code)', {maxLength:2, value:customer.state, autocomplete:'billing address-level1'});
      fields.state.autocapitalize = 'characters';
      field(billingFields, 'zip', 'Billing ZIP code', {maxLength:10, inputMode:'numeric', value:customer.zip, autocomplete:'billing postal-code'});

      const billingSection = element('details', 'nxt-gms-billing');
      billingSection.open = !hasShippingAddress;
      const billingSummary = element('summary', '', hasShippingAddress ? 'Billing address · Same as shipping (edit if different)' : 'Bank billing address');
      billingSection.append(billingSummary,
        element('p', 'nxt-gms-help', hasShippingAddress ? 'The billing address should match your bank’s records. Your shipping address is prefilled.' : 'Enter the billing address on file with your bank.'),
        billingFields);
      const authorization = element('div', 'nxt-gms-authorization', prepared.authorization.text);
      authorization.id = form.id + '-authorization';
      const consentLabel = element('label', 'nxt-gms-consent');
      const consent = element('input');
      consent.type = 'checkbox';
      consent.id = form.id + '-consent';
      consent.checked = false;
      consent.required = true;
      consent.setAttribute('aria-describedby', authorization.id);
      consentLabel.htmlFor = consent.id;
      consentLabel.append(consent, element('span', '', 'I authorize this one-time ACH debit of ' + dollars(prepared.totalCents) + ' under the authorization above.'));
      const error = element('p', 'nxt-checkout-error');
      error.id = form.id + '-error';
      error.setAttribute('role', 'alert');
      error.hidden = true;
      form.append(
        bankFields, billingSection,
        element('h3', '', 'Your one-time ACH authorization'), authorization, consentLabel, error
      );
      view.body.append(order, total, form);
      const submit = element('button', 'nxt-checkout-continue', 'Authorize & pay ' + dollars(prepared.totalCents));
      submit.type = 'submit';
      submit.setAttribute('form', form.id);
      view.actions.append(submit);
      view.closeButton.textContent = 'Cancel';

      function clearBankFields() {
        Object.values(fields).forEach(input => { input.value = ''; });
        consent.checked = false;
      }
      view.onClose = () => { clearBankFields(); if (!submitted) resolve(); };

      function invalid(message, input) {
        error.textContent = message;
        error.hidden = false;
        error.classList.add('show');
        input.setAttribute('aria-invalid', 'true');
        if ([fields.address,fields.city,fields.state,fields.zip].includes(input)) billingSection.open = true;
        const descriptions = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
        descriptions.add(error.id);
        input.setAttribute('aria-describedby', [...descriptions].join(' '));
        input.focus();
        input.scrollIntoView({block:'center', behavior:'smooth'});
      }

      const safeText = (value, min, max) => value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submitted) return;
        error.hidden = true;
        [...Object.values(fields), consent].forEach(input => {
          input.removeAttribute('aria-invalid');
          const descriptions = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== error.id);
          if (descriptions.length) input.setAttribute('aria-describedby', descriptions.join(' '));
          else input.removeAttribute('aria-describedby');
        });
        const bank = Object.fromEntries(Object.entries(fields).map(([name, input]) => [name, input.value.trim()]));
        bank.state = bank.state.toUpperCase();
        if (!safeText(bank.accountHolder, 2, 120)) return invalid('Enter a valid account holder name (2–120 characters).', fields.accountHolder);
        if (!['C', 'S'].includes(bank.accountType)) return invalid('Select checking or savings.', fields.accountType);
        if (!/^\d{9}$/.test(bank.routingNumber) || /^0+$/.test(bank.routingNumber) ||
            [...bank.routingNumber].reduce((sum, digit, index) => sum + Number(digit) * [3, 7, 1][index % 3], 0) % 10 !== 0) {
          return invalid('Enter a valid 9-digit U.S. routing number.', fields.routingNumber);
        }
        if (!/^\d{3,17}$/.test(bank.accountNumber) || /^0+$/.test(bank.accountNumber)) return invalid('Enter a valid account number containing 3–17 digits.', fields.accountNumber);
        if (bank.accountNumber !== bank.confirmAccountNumber) return invalid('The account numbers do not match.', fields.confirmAccountNumber);
        if (!safeText(bank.address, 3, 160)) return invalid('Enter the bank account’s billing street address (3–160 characters).', fields.address);
        if (!safeText(bank.city, 2, 80)) return invalid('Enter a valid billing city (2–80 characters).', fields.city);
        if (!states.has(bank.state)) return invalid('Enter a valid 2-letter U.S. state or territory code.', fields.state);
        if (!/^\d{5}(?:-\d{4})?$/.test(bank.zip)) return invalid('Enter a valid billing ZIP code.', fields.zip);
        if (!consent.checked) return invalid('Read the authorization and check the box to authorize the exact amount.', consent);
        try { saveReceipt(receipt); }
        catch (failure) { error.textContent = failure.message; error.hidden = false; error.classList.add('show'); return; }

        submitted = true;
        submit.disabled = true;
        clearBankFields();
        view.remove();
        const progress = dialog('Submitting bank payment', 'Order ' + receipt.orderId + ' · ' + dollars(prepared.totalCents) + '. Please wait for the result. Do not submit another payment.');
        progress.closeButton.disabled = true;
        let result;
        try {
          const response = await post('/api/gms-ach', {action:'submit', ...receipt, bank,
            authorization:{accepted:true, version:prepared.authorization.version}});
          result = checkedStatus(response, receipt, prepared.totalCents);
        } catch (_) {
          // A lost response does not establish a failed debit. Never retry submission here.
          result = null;
        } finally {
          Object.keys(bank).forEach(key => { bank[key] = ''; });
          progress.remove();
        }
        await showStatus(result || {orderId:receipt.orderId, totalCents:prepared.totalCents, status:'needs_review'}, receipt);
        resolve();
      });
      // Account type starts unselected; avoid focusing the already-complete name.
      (safeText(fields.accountHolder.value.trim(), 2, 120) ? fields.accountType : fields.accountHolder).focus();
    });
  }

  async function start(details, items) {
    if (starting) return;
    starting = true;
    const progress = dialog('Preparing bank payment', 'Checking the cart and exact total before requesting bank details.');
    progress.closeButton.disabled = true;
    try {
      const common = {items, fulfillment:details.fulfillment, customer:details.customer, promoCode:details.promoCode};
      const request = details.checkoutLink
        ? {action:'prepare', checkoutLink:details.checkoutLink}
        : {action:'prepare', ...common};
      const prepared = await post('/api/gms-ach', {...request,
        researchConsent:details.researchConsent, confirmedTotalCents:Math.round(details.total * 100)});
      const receipt = validReceipt(prepared);
      if (!receipt || !Number.isSafeInteger(prepared.totalCents) || prepared.totalCents <= 0 || prepared.totalCents !== Math.round(details.total * 100)) {
        throw new Error('The order or payment total could not be verified. No bank details have been submitted. Contact support before continuing.');
      }
      saveReceipt(receipt);
      progress.remove();
      if (prepared.status !== 'awaiting_authorization') { await showStatus(prepared, receipt); return; }
      if (!prepared.authorization || typeof prepared.authorization.version !== 'string' || !prepared.authorization.version.trim() ||
          typeof prepared.authorization.text !== 'string' || !prepared.authorization.text.trim()) {
        throw new Error('The bank authorization could not be loaded. No bank payment has been submitted. Contact support before continuing.');
      }
      await bankForm(prepared, details, receipt);
    } catch (failure) {
      progress.remove();
      const unavailable = dialog('Bank checkout unavailable', failure?.name === 'TimeoutError' || failure?.name === 'AbortError'
        ? 'The bank checkout request timed out before bank authorization. No bank details were submitted. Check any existing bank payment before trying again.'
        : String(failure?.message || 'Unable to prepare the bank checkout. Contact support before continuing.'));
      if ([400, 409].includes(failure?.httpStatus) && typeof window.openCart === 'function') {
        const reviewCart = element('button', 'nxt-checkout-continue', 'Review cart');
        reviewCart.type = 'button';
        reviewCart.onclick = () => { unavailable.close(); window.openCart(); };
        unavailable.actions.append(reviewCart);
      }
    } finally { starting = false; }
  }

  window.NxtGmsCheckout = {start, showStatus};
  recoveryControl();
})();

# NXT LVL

Static single-page catalog site — "NXT LVL | Premium Research Compounds".

## Files

| File | Purpose |
| --- | --- |
| `index.html` | The entire site — markup, CSS, and app JS in one file |
| `products-data.js` | Product catalog (names, descriptions, categories, pricing) |
| `nxt-lvl-qr.png` | QR code image (1024×1024) |
| `direct-wallet-checkout.js` | BTC, ETH, and ERC-20 USDT direct-wallet checkout UI |
| `api/create-direct-payment-quote.js` | Trusted cart calculation, live quote, signed order token, and QR code |
| `api/find-direct-payment.js` | Automatic BTC and ERC-20 USDT payment discovery |
| `api/verify-direct-payment.js` | Mature-chain verification and fulfillment release |
| `lib/payment-ledger.js` | Atomic Redis locks, quote reservations, and permanent payment claims |
| `lib/checkout-localization.js` | Geo/locale currency display and region-aware wallet-funding guidance |
| `package.json` | Runtime dependencies for QR generation and Ethereum address handling |

## Running it locally

Run `npm run build` after catalog or pricing changes, then serve the folder. The build generates product pack information and the complete directory from the checkout catalog. `npm run check:catalog` detects stale generated content; Vercel also runs the build before publishing.

```bash
npx serve .
```

## Editing the catalog

Active catalog entries live in `products-data-original.js` and the supplemental material scripts. Keep supplemental prices consistent with `lib/direct-payment.js`, which is authoritative at checkout. Use `npm run build`, `npm run check:catalog` and `npm test` after edits. Archived offers must remain unavailable unless explicitly reviewed and restored.

## Contact / ordering

Orders route to WhatsApp at `+1 754-290-7210`, linked from `index.html`. Update
the `wa.me/17542907210` links there to change the destination number.

## Deploying

Hosted on Vercel. Current URLs:

- Public: 
https://nxtlvl-research.com
- Preview URLs under
https://nxt-lvl-seven.vercel.app & `*-parker-4210s-projects.vercel.app` are SSO-protected and
  only load for members of that Vercel account.

Deploy from this folder with:

```bash
npx vercel --prod
```

## Direct-wallet checkout configuration

Payments are sent directly to the configured public receiving addresses. The
application never receives or stores wallet private keys. The checkout requires:

- `CRYPTO_QUOTE_SECRET`: a long random value used only to sign temporary quotes.
- `RESEND_API_KEY`: sends checkout-lead and blockchain-confirmed order emails.
- `ORDER_EMAIL_FROM`: optional verified sender address for Resend.
- `ORDER_NOTIFICATION_EMAIL`: merchant inbox for checkout and payment notices.
- `ETHEREUM_RPC_URL`: optional dedicated Ethereum Mainnet JSON-RPC endpoint.
- `ETHEREUM_BACKUP_RPC_URL`: optional independent backup Mainnet endpoint.
- `BITCOIN_API_URL` and `BITCOIN_BACKUP_API_URL`: optional Esplora-compatible
  endpoints. The defaults are mempool.space and Blockstream.
- `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or the equivalent
  `UPSTASH_REDIS_REST_*` names): required. Checkout fails closed without the
durable ledger.

## Separate hosted card-payment links

The customer-information screen can also offer **Send me a card link**. This
does not embed a card form and never accepts card data on NXT LVL. The server
recalculates the cart from the trusted catalog, creates an order-specific Stripe
Checkout Session, and sends the `checkout.stripe.com` URL by email or SMS. The
browser only receives a sent/not-sent result; it never receives the hosted URL.

This option stays hidden in production until every safety dependency is ready:

- `STRIPE_SECRET_KEY`: a live Stripe server key (`sk_live_...`).
- `STRIPE_WEBHOOK_SECRET`: signing secret for
  `https://www.nxtlvl-research.com/api/stripe-card-webhook`.
- Upstash/KV credentials listed above, for idempotency and rate limiting.
- Email delivery: `RESEND_API_KEY` and a verified `ORDER_EMAIL_FROM`.
- Text delivery: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and either
  `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_FROM_NUMBER`.

Configure the Stripe webhook to send `checkout.session.completed`. The handler
checks the raw-body signature, timestamp, event replay state, payment status,
and integration metadata before sending a `CARD PAYMENT CONFIRMED` notice.
Customers can choose email, text, or both; when both delivery services are
configured, both is the recommended default. Customers must explicitly consent
before any one-time transactional SMS is sent.
Use only a processor account that has reviewed and approved the actual business
and catalog; the integration does not bypass provider underwriting or rules.

The server recalculates totals from `products-data-original.js`; browser prices
are never trusted. Signed quotes are also bound to the normalized customer,
cart, fulfillment method, exact amount, and expiration time. Exact quote
amounts are reserved atomically so active orders cannot share a fingerprint.
BTC requires six canonical confirmations agreed by two independent providers.
ETH and ERC-20 USDT require 64-block depth, finalized canonical inclusion, and
agreement from two independent RPC providers. BTC and ERC-20 USDT are
discovered automatically by exact amount. The customer UI uses held-request
long polling to show Bitcoin mempool detection or an ERC-20 transfer in the
latest Ethereum block quickly, but order fulfillment never runs until the
confirmation rules above pass. ETH browser-wallet payments fill the hash
automatically; manual paste remains as a fallback for every asset.

Once a transaction hash is bound to its signed order, the amount policy accepts
all overpayments and any payment at or above exactly 90% of the invoice amount.
Those payments follow the normal confirmation rules and auto-complete without
an amount warning. A payment below 90% is not flagged until it has reached the
same safe confirmation/finality depth; it is then durably bound to that order
and sent to manual review. Automatic address discovery remains exact-match only
because the receiving addresses are shared and the fractional quote amount is
the safe order identifier. Customers who intentionally send a different amount
must supply the transaction hash (browser-wallet payments do this automatically).

Bitcoin QR codes and wallet buttons use BIP-21 to prefill the receiving address
and exact BTC amount. ETH and USDT use EIP-681-style wallet links. Customer
country metadata from Vercel and browser locale preferences are used for an
approximate local-currency display; the signed order and exact crypto amount
remain USD-denominated. Payment-method wording is informational guidance for
the separate Paybis purchase page. NXT LVL does not process cards or receive
the personal or payment information entered on Paybis.

The checkout also offers an optional "Buy crypto" funding button that opens the
official Paybis product page in a separate tab. The checkout does not suggest
or copy a dollar amount. It tells customers to purchase enough crypto to cover
the order plus provider and network fees, and to confirm that Paybis's “You
receive” value covers the exact crypto invoice. The signed quote's receiving
address remains available to copy and paste into Paybis. The Paybis purchase is
not treated as payment confirmation; fulfillment still requires the normal
on-chain checks. Customer-facing copy explains that the dollar total becomes a
unique exact crypto amount, whose small fractional ending identifies the order
on-chain. Exact payments are discovered automatically; a payment inside the
accepted amount buffer must include its transaction hash so it can be matched
to the signed order. The funding card is written for first-time crypto buyers with
payment-method guidance, four numbered steps, automatic address copying, a
visible copy-again control, network-specific USDT guidance, and a clear
return-to-checkout instruction. Any Paybis account or wallet belongs to the
customer, and Paybis is independent from NXT LVL.

Copy controls provide visible success feedback. The cart persists in the
browser, and an active quote can be resumed after an accidental refresh in the
same tab. Network/RPC services can be temporarily unavailable even though funds
remain in the receiving wallet.

Run the automated chain-verification tests with `npm test` before deployment.


## Direct crypto checkout restoration (October 17, 2026)

At the owner's request, public crypto checkout again collects order details and a research-use acknowledgment, then opens the existing BTC / ETH / USDT flow without a private purchaser approval code. `lib/crypto-checkout-access.js` is a separate gate: `DIRECT_CRYPTO_CHECKOUT_ENABLED=true`, a signing secret of at least 32 characters, and the existing Redis REST configuration are required. The owner requested all sales final once an order is placed and crypto for any required refund. The published policy excludes change-of-mind refunds, preserves mandatory remedies, and returns the original crypto asset and amount for the refunded portion unless law requires otherwise. Final-sale notices appear before acknowledgment and beside payment instructions. The production switch enables the restored flow, but checkout additionally checks that the existing payment ledger responds. If storage is unavailable, no payment instructions are issued; the cart is preserved and support details are shown. Cards remain disabled.

The new gate checks the current policy acknowledgment, a U.S. state/territory code and ZIP format, and an IP-hashed limit of 30 quotes per hour. It fails closed if storage is unavailable. A valid ZIP format does not verify that an address exists or is serviceable. Signed quotes still bind customer, cart, fulfillment and current rates; unique amounts and independent blockchain verification remain in place. No wallet addresses changed. Existing quotes can still be reconciled.

Acknowledgment and payment are not evidence of purchaser eligibility or lawful product supply. The seller remains responsible for batch documentation, purchaser and destination eligibility, local fulfillment confirmation, and applicable tax. The checkout does not calculate sales tax; public instructions require confirmation with support before payment. No regulatory, processor or merchant-account approval is claimed.

Card routes retain `lib/research-access.js`, private expiring approval codes, `RESEARCH_COMMERCE_ENABLED`, and the additional `STRIPE_RESEARCH_APPROVED` account/catalog acceptance requirement. Restoring crypto does not set either flag or enable cards. The private `scripts/research-review.cjs` tool and existing request API remain available for operator use and are not part of the public crypto path. Operator evidence, credentials, personal data and approval-code outputs must remain outside the public repository. Never dispatch merely because a payment email arrived.

The public guide is `how-to-order.html`, with supporting instructions in the homepage and `shipping-and-payments.html`. U.S. rates and the research-use acknowledgment remain visible before the customer chooses a crypto asset. The user's existing cart and archived products are preserved.


## Fulfillment rates — October 16, 2026

The owner confirmed Priority Mail $12, overnight $30, free pickup, and same-day local delivery $25 around ZIP codes 33137 and 33315. All fulfillment fees, including overnight, are waived when the merchandise subtotal is strictly above $475. Coverage, carrier cutoff/dispatch date and local availability still require confirmation before payment. Shipped orders normally dispatch 1–2 business days after acceptance and payment; carrier transit is additional.

`fulfillment-rates.js` is shared between the request form and server calculations. Unknown methods are rejected and every non-pickup option requires a full address. New quotes include the pricing version; reconciliation of older signed quotes preserves the original $10 standard shipping rate. Browser-supplied prices and rate versions do not control new quotes. Crypto uses its dedicated acknowledgment gate; card routes retain purchaser and processor approval guards.


### Search and shopping pages

`/catalog.html` is the complete, crawlable material directory. `scripts/catalog-paths.json` maps active catalog IDs to their public pages. `scripts/build-catalog-pages.cjs` reads existing product sources and uses the trusted checkout normalizer for all 300 pack prices. It does not create payments or access customer records. The five newer material pages and complete directory are generated in full; older material pages preserve their existing content outside marked shopping sections. Run the build and tests before committing catalog edits. When adding a material, supply an accurate page path and update the sitemap. Do not add unverified availability, purity, reviews, or medical claims to structured data.

Public discovery checks: all sitemap URLs should respond successfully, self-canonicalize, contain one main heading, link internally, and have valid JSON-LD. `/404.html` is intentionally noindex and excluded from the sitemap. Batch reports use a no-store cache exception after the general HTML rule.


### Pricing and merchandising — November 2, 2026

Premium single-vial prices have been individually reviewed against public supplier listings. All 31 materials remain available. Quantity pack discounts are 2% for 2 vials, 5% for 3–4, 8% for 5–9 and 12% for 10. Six fixed-content research packages save 5%, without stacking another quantity discount. Copper-material and peptide-material category packs state exact component amounts. No human-use instructions or outcome claims were added.

Standard Priority Mail remains $12 and is free strictly above $200 in merchandise after discounts. Overnight remains $30, local delivery $25, and appointment pickup free. The existing premium fulfillment waiver strictly above $475 remains. Exactly $200 does not qualify for free standard shipping. Buyer and seller costs were not provided, so profitability and conversion gains are unverified.

As of November 28, 2026, cart and checkout omit optional supply upsells. Products must be selected deliberately from the catalog; starting checkout suppresses automatic email-offer popups for the browser session. The previous trusted catalog and fulfillment version are retained for reconciliation of existing signed quotes. New quotes always use current prices.

### SEO and product-page purchasing (2026-11-02)

`npm run build` generates product metadata, Product/Offer/Breadcrumb structured data,
three collection pages, the research purchasing guide and the XML/image sitemap
from the trusted catalog. Update catalog data and rebuild; do not hand-edit generated
prices. The sitemap intentionally omits `lastmod` rather than inventing update dates.

Product-page Add to cart stores only product IDs and quantities under the existing
`nxtCartV1` key, then opens the storefront cart. Server checkout still determines
prices and fulfillment charges. If browser storage is unavailable, the native GET
form retains the chosen product and pack for review in the storefront.

Cards and Apple Pay are not activated by this change. The forthcoming merchant
provider needs its actual integration documentation, approved account configuration
and verified payment callbacks before enabling a new payment option. Existing
payment verification, research eligibility and quote recovery remain in place.

### Research reference content

Material-specific notes, original literature links, comparison questions and the explicit sample-report mapping are maintained in `scripts/research-content.cjs`. Literature is context, not evidence for a stock lot. Keep report links restricted to the correct labeled presentation and disclose BTLabs verification. Update source-check dates only after reviewing the relevant sources. Regenerate with `node scripts/build-catalog-pages.cjs`; the material-reference tests check catalog coverage, citations, unique sections and report assignment.

## GMS ACH checkout

New bank payments use Gulf Management Systems (GMS). The server implementation
adapts the merchant-supplied `GMS_Plugin_Wordpress 2.0.5.zip` for this custom Vercel
site; WordPress and WooCommerce are not required. The authoritative source for
request fields and status mapping is the supplied plugin's `includes/class.php`.
The vendor ZIP is not published or executed by the site.

### Production configuration

Keep `GMS_API_ID`, `GMS_ID`, and `GMS_API_KEY` as production-only sensitive Vercel
variables. The existing private Redis REST ledger, `CRYPTO_QUOTE_SECRET` (at least
32 characters), and Resend are also required. Configure a random production
`CRON_SECRET` of at least 32 characters. No credential belongs in this public
repository, client JavaScript, URLs or logs.

`GMS_ACH_ENABLED=true` enables the GMS option when the other prerequisites are
healthy. `RESEARCH_COMMERCE_ENABLED=true` opens the existing independently reviewed
order workflow. Buyers confirm the attestations in one Yes/No question and provide the organization, role,
website, and intended-use details needed for independent review. The attestations
record applicant statements. Operators verify the purchaser, organization, exact
order and product eligibility before approving.

Run `node scripts/research-review.cjs approve RR-reference private-evidence.json private-checkout-link.txt`
only after independent review. Send the link privately to the verified purchaser
after the command succeeds. It expires in seven days and is bound to the approved
buyer, delivery details, materials, quantities, fulfillment, and total. The browser
removes its fragment after opening and keeps the token in memory. Reopen the original
message after a reload. Use `node scripts/research-review.cjs reissue RR-reference private-checkout-link.txt`
to replace a prior credential for an active, unchanged approval. Reissuing preserves
the order number and expiration. If a legacy discounted order can no longer be
repriced from the stored record, request a fresh review. Stripe, Plaid, and crypto retain their existing
payment gates. Changing Vercel variables requires redeployment.

### Optional direct guest ACH checkout (December 3, 2026)

Direct guest checkout is available only if the merchant has confirmed that its ACH processor and applicable rules permit the specific product catalog and its customers. Set `GMS_DIRECT_CHECKOUT_ENABLED=true` **only after** that confirmation. The merchant must explicitly list eligible trusted product IDs in `GMS_DIRECT_PRODUCT_IDS` (comma-separated); unset or empty means that guest ACH remains unavailable. Research packages must contain only approved component IDs. Neither the frontend nor the customer's checkbox can expand this allowlist.

When enabled, the customer selects products, gives delivery details, accepts the laboratory-use and ordering policies, and enters bank information with a separate, clear one-time debit authorization. No organization/role/website/intended-use questionnaire, private link, or manual application approval is part of this direct path. The server still validates the catalog, allowed product IDs, customer details, current pricing and discount, exact total, bank authorization, Redis one-attempt claim, and GMS status reporting. This does **not** remove restrictions for any items ineligible for direct sales. Existing previously reviewed private links and payment receipts remain redeemable.

Direct ACH is withheld from the public payment selector unless the direct mode is fully configured. The new switch is off by default, and existing research review flags remain separate. Make sure production Vercel environment variables are set correctly before promoting this branch; no GMS production charge is appropriate as a test without the account holder's permission.

### Payment and recovery behavior

- `/api/gms-ach` accepts link-authenticated `review`, `prepare`, `submit`, and receipt-authenticated `status`
  requests. The server calculates the price from the trusted catalog and existing
  email discount, and binds it to the approved order. Preparation expires after
  30 minutes; an expired order requires a new review before payment.
- The customer enters checking/savings details and a billing address, then accepts
  the versioned authorization for the exact USD total. The checkbox is unchecked
  initially. Bank credentials pass to GMS over verified TLS through the server.
  Full routing/account numbers are not saved in the ledger or browser storage.
- Before contacting GMS, a Redis Lua transaction durably records the authorization
  and a permanent one-attempt claim. Only that claimant may originate the debit.
  `InstantResponseACH` uses a unique numeric merchant reference. Request timeouts,
  ambiguous responses, restarts and duplicate requests never trigger another debit.
- The vendor's initial `Pending` response is shown as pending. It is not a paid or
  settled order. `InstantTransactionResponseByID` checks the provider transaction
  ID; each response must match the merchant reference, provider ID and amount.
  Unknown states, identity mismatches and unexpected state regressions require
  manual review. A later apparently successful response cannot erase that hold.
- Customers can reopen **Check bank payment** in the same browser tab. Only the
  order ID and private receipt token are stored there. A copy of the accepted
  authorization, with masked account details, is shown on the receipt and sent
  by email. Buyer and merchant deliveries are tracked separately and retried
  independently; email failure never causes another debit.
- A protected Vercel cron runs `/api/gms-ach-reconcile` every five minutes on the
  current Pro plan and drains due work in bounded batches. Pending payments are
  normally due hourly, approved payments daily, and review/email failures every
  15 minutes. Customer status requests also refresh eligible records. Check cron
  responses for failures or a persistent backlog; the schedule alone does not
  guarantee provider availability.

### Operations and verification limits

With the same cron bearer credential, a GET to `/api/gms-ach-reconcile?check=ledger`
checks the exact atomic claim script, duplicate rejection and queue permissions
using isolated temporary probe keys. It does not call GMS, create a customer order,
or send an email. The probe removes its keys before returning.

Approval reported by GMS is not a guarantee of irreversible settlement. Fulfillment
remains a manual eligibility and payment review. The plugin supplies no webhook,
sandbox, or comprehensive later-return contract. Continue checking GMS reporting
for ACH returns/reversals and handling them with the processor. Do not automatically
fulfill or refund on an initial response. A lost origination response may have no
provider ID; use its saved merchant reference to locate the transaction in GMS
reporting before taking any further payment action. A timeout is not permission
to submit a replacement debit.

Authorization/order records expire three years after their last update. Permanent
attempt/reference markers prevent a previously attempted order from being reused.
The automated monitor continues for up to two years plus 95 days after submission;
that polling period is a conservative operating choice, not proof that this GMS
endpoint reports every late return. Protect the private ledger, limit operator
access, and retain required records under the merchant's actual obligations.

`npm test` includes mocked protocol, approval, duplicate submission, timeout, ledger
failure, mail recovery, status, API and browser-form tests. Mocked tests do not
originate funds or establish real bank settlement. The merchant-supplied package
points at production, so never use invented or third-party bank details for a
live test. Any first real payment must be explicitly authorized by its account
holder and reconciled against GMS reporting.

### Legacy Plaid receipts

The old Plaid module and return handler remain only for recovery of any prior
payments. New checkout loads `gms-checkout.js` and never starts Plaid. Keep legacy
reconciliation available if a prior transfer exists, but do not configure or
enable new Plaid payments for this GMS setup.

### PayGate order review with payments disabled

Use the private operator command `node scripts/research-review.cjs approve-view RR-reference evidence.json private-link.txt` for a pending order after independent review. Share the resulting link only with the verified purchaser. The link opens on checkout.nxtlvl-research.com. It automatically checks the saved approval, purchaser, fulfillment, price, items and expiry. This link can display an order summary only. Reissue rotates its token and revoke invalidates it. GMS uses a separate token and its existing debit authorization.

On first verified access, the API pins the complete Polygon payout address to the approved order, preserving its expiry and revocation state. Reopening the order cannot replace that address. The checkout resolves private links via `https://api.nxtlvl-research.com/reviewed-order`. The read-only `/status` route checks the dedicated provider directory and shows the configured Polygon wallet suffix. Set `PAYGATE_API_ORIGIN` and `PAYGATE_POLYGON_PAYOUT_ADDRESS` on the Vercel project. Neither setting enables charges or payout transfers.

## Flyt card checkout (December 6, 2026)

Card payments through Flyt (https://pay.flyt-tech.com). When Flyt is configured, checkout recommends and preselects **Debit card or credit card** for eligible orders. The server prices the cart (`api/create-flyt-payment.js`, the same pricing and research-terms checks as direct ACH), stores the order in Redis under `nxt:flyt:v1:order:<order id>` and creates a Flyt payment. The buyer pays in Flyt's overlay (`flyt-checkout.js` loads Flyt's `flyt.js`) without leaving the site. Only Flyt's signed webhook (`api/flyt-webhook.js`) marks the order paid and emails the merchant (`ORDER_NOTIFICATION_EMAIL`) and the buyer. A paid notice that does not match the stored order (amount, payment id, test vs live) sends the merchant a "needs review" email instead.

Vercel environment variables (Production, and Preview for testing):

- `FLYT_API_KEY`: the secret key from Flyt's Developers page. `flyt_sk_test_…` talks to Flyt's test environment (https://flyt-vendor-app-staging.fly.dev); `flyt_sk_live_…` to live Flyt. A test key never switches card checkout on in Production.
- `FLYT_WEBHOOK_SECRET`: the `flyt_whsec_…` signing secret from the same page.
- `FLYT_CHECKOUT_ENABLED=true` switches the option on once both are set.

On Flyt's Developers page:

- Webhook URL: `https://www.nxtlvl-research.com/api/flyt-webhook`
- Checkout overlay sites: `https://www.nxtlvl-research.com` and `https://nxtlvl-research.com` (plus the Preview address for testing).

Limits: Flyt takes $15.00 to $1,500.00 per payment; outside that the buyer is told to choose another method. When an order ships, add its tracking number to the payment on Flyt's dashboard: the payout for it waits until then.

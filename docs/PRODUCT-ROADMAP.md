# Product Roadmap

## Shipped (MVP)

- Pure calculation engine with versioned rule tables and ~250 boundary tests
- Personal-exemption engine: exact-hours tiers, the C$200 cliff, per-traveller isolation
- FX with Bank of Canada reference rate, card markup, weekend fallback, cached offline
- U.S. sales tax with category exemptions and per-item thresholds
- Duty estimation as a range when origin is unknown; surtax categories flagged
- Canadian tax for all 13 provinces and territories, retail and border variants
- BUY / MAYBE / SKIP with configurable thresholds and full reason codes
- Barcode scanning with duplicate suppression, flash, and a manual fallback
- Photo extraction with a mandatory confirmation screen; secure server-side OpenAI proxy
- Manual entry that works with no camera, no network and no credentials
- Trip basket with per-traveller exemption tracking and full recalculation on every change
- Canadian offer ranking with package-size normalization
- en-CA and fr-CA, Canadian currency and date formatting
- Light/dark themes, dynamic type, screen-reader labels, 48dp touch targets
- Ten demo scenarios, all clearly labelled as sample data
- Supabase schema, RLS, rate limiting, and six edge functions

---

## Next three, highest value first

### 1. Direct rule verification and a scheduled re-check

**Why first:** every number the app produces rests on rule tables currently marked
`verificationMethod: 'search_summary'`, because this build environment could not reach the
CBSA and CRA domains. Until that is `'direct'`, the app's core claim is unverified at the
source. Nothing else matters as much.

- Re-read D2-3-1, D2-3-6, the CRA rate page and the Customs Tariff directly
- Flip each source to `'direct'` and refresh `lastVerifiedAt`
- Add a CI job that fails when any `lastVerifiedAt` is more than 90 days old
- Add a rule-diff report so an update shows exactly which numbers moved

### 2. Country-of-origin capture

**Why second:** origin is the largest single source of uncertainty in the product. Most
items currently land in the unknown-origin path, which caps the verdict at MAYBE and shows
a wide duty range. Capturing it converts a hedge into an answer.

- Add "Made in ___" as an explicit prompt in the vision extraction
- Let the user photograph just the origin label as a second, cheaper capture
- Remember origin per barcode, so scanning the same product later is instant
- Show the confidence delta live: "Add the country of manufacture → narrows duty by C$14"

### 3. Real Canadian price coverage

**Why third:** without a Canadian baseline the verdict is always MAYBE, no matter how good
the U.S. price is. This is the difference between a calculator and a decision tool.

- Integrate a licensed shopping-search API behind the existing adapter
- Add retailer affiliate feeds where terms permit
- Crowd-source prices: let users contribute a Canadian price they have seen, with
  confidence weighting by recency and corroboration
- Cache aggressively by GTIN, since Canadian prices move slowly

---

## Later

**Trip and basket**

- Receipt line auto-matching to basket items
- Multi-currency trips (Mexico)
- Trip templates for regular crossings
- Export a declaration summary for the border

**Calculation**

- HS code lookup for a precise duty rate
- Alcohol and tobacco allowances (a separate, carefully-scoped module)
- Provincial liquor-board markup modelling
- Historical FX so a past trip re-explains at the rate actually used

**Product**

- Watchlist: alert when a Canadian price drops enough to change the verdict
- Store-level price history from user contributions
- Widget: exemption remaining at a glance
- Apple Wallet / Google Wallet pass for the trip declaration

**Platform**

- Optional account with encrypted sync
- Maestro end-to-end flows in CI
- Offline barcode database for common products
- Accessibility audit with real screen-reader users

---

## Explicitly not planned

Guaranteed customs rulings · automated legal advice · commercial importation · business
inventory · shipping forwarders · cannabis, weapons or ammunition · vehicle importation ·
payment processing · social features · retailer scraping.

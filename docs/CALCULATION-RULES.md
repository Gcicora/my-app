# BorderWorth Calculation Rules

Every formula, rounding convention, rule source and assumption in the engine.

**Rule set:** `2026.07.0` · **Effective:** 2026-07-01 · **Last verified:** 2026-07-27

> ⚠️ **Verification status.** The values below were verified through search results citing
> the official CBSA and CRA pages named in each source block. This build environment's
> network policy returns HTTP 403 for `cbsa-asfc.gc.ca`, `canada.ca` and
> `bankofcanada.ca`, so those pages could not be fetched and read directly. Every rule
> table records `verificationMethod: 'search_summary'` and the app surfaces a warning in
> Settings. **Re-verify against the primary sources and change the method to `'direct'`
> before any production release.**

---

## 1. Money and rounding

### Representation

All monetary amounts are **integer minor units** (cents). No floating-point value is ever
used for a monetary total.

```ts
interface Money {
  currency: 'CAD' | 'USD';
  minor: number;
} // 7999 === $79.99
```

Rates are **integer nano-units** (1e-9), so 9.975% is exactly `99_750_000` — not
`0.09975000000000001`.

### Rounding convention

**Half away from zero** ("half up" for positive amounts), applied once at each monetary
step. This matches CBSA and Canadian retail invoicing practice.

```
round(0.5)  =  1        round(-0.5) = -1
round(0.49) =  0        round(1.5)  =  2
```

Rate multiplication uses a `BigInt` intermediate, because `1e8 cents × 1e9 nano ≈ 1e17`
exceeds `Number.MAX_SAFE_INTEGER`:

```ts
multiplyByRate(money, rate) = round(BigInt(minor) × BigInt(rate) / 1e9)
```

### Where rounding happens

| Step                              | Rounded?                          |
| --------------------------------- | --------------------------------- |
| Shelf price × quantity            | No — exact integer multiplication |
| Sales tax on the line subtotal    | **Yes**, once                     |
| USD → CAD conversion              | **Yes**, once                     |
| Duty on the dutiable value        | **Yes**, once                     |
| GST/HST and PST/QST at the border | **Yes**, each once                |
| Canadian retail tax               | **Yes**, once                     |
| Sums of already-rounded amounts   | No — integer addition             |

Tax is computed on the **line total**, not per unit. Three US$3.33 items are
`round(9.99 × 7%) = 0.70`, not `3 × round(3.33 × 7%) = 0.69`.

### Input validation

Rejected outright, never silently coerced:

- More than two decimal places (`1.005` is ambiguous — the caller must round first)
- Negative prices, quantities, or tax rates
- Non-finite values (`NaN`, `Infinity`)
- Mixing currencies in one operation
- A sale price above the regular shelf price
- A return time before the departure time

`percentOf(part, whole)` returns `null` when `whole` is zero. There is no silent `0%` or
`Infinity`.

---

## 2. U.S. checkout

```
shelfSubtotal      = unitShelfPrice × quantity
discountedSubtotal = (salePrice ?? shelfPrice) × quantity
usDiscount         = shelfSubtotal − discountedSubtotal
taxableSubtotal    = discountedSubtotal, less any category exemption
usSalesTax         = round(taxableSubtotal × combinedRate)
usCheckoutTotal    = discountedSubtotal + usSalesTax
```

### Taxability

| Status                | Behaviour                                                       |
| --------------------- | --------------------------------------------------------------- |
| `exempt`              | Taxable subtotal is zero                                        |
| `taxable` + threshold | Exempt when the **per-item** price is _below_ the threshold     |
| `taxable`             | Fully taxable                                                   |
| `unknown`             | Treated as taxable — the conservative direction, with a warning |

The threshold is a **per-item cliff**, not a deduction. New York exempts clothing under
US$110 *per item*, so five US$100 shirts are all exempt even though the line is US$500;
one US$120 coat is fully taxable. The threshold is applied to the **discounted** price, so
a US$120 coat marked down to US$99 becomes exempt.

Unknown taxability defaults to taxable because understating cost could turn a SKIP into a
false BUY.

**Source:** state revenue department guidance, `packages/providers/src/sales-tax/rate-tables.ts`.
Only a hand-verified set of Vermont and New York ZIPs resolves exactly; every other
lookup is returned as `approximate` with `isStateLevelApproximation: true`.

---

## 3. Foreign exchange

Three rate concepts are kept strictly distinct, because conflating them is how a shopping
app quietly understates cost by 2–3%:

| Concept                     | Meaning                                             |
| --------------------------- | --------------------------------------------------- |
| **Official reference rate** | What the Bank of Canada published (`FXUSDCAD`)      |
| **Effective card rate**     | Reference × (1 + markup) — what is actually applied |
| **User-entered rate**       | Whatever the user typed, used verbatim              |

```
effectiveRate  = baseUsdCadRate × (1 + cardMarkupPercent / 100)
convertedCad   = round(usdAmount × effectiveRate)
```

**Default markup: 2.5%**, editable from 0 upward (0 for a no-FX-fee card).

Worked example: `1.36 × 1.025 = 1.394` exactly, computed in integer nano-space.
`US$79.99 × 1.394 = C$111.50606 → C$111.51`.

### Weekend and holiday fallback

The Bank of Canada publishes once per business day. When the newest observation predates
the requested date the snapshot is flagged `isFallbackObservation: true`, the result is
downgraded to `approximate`, and the UI shows _"The exchange rate is from the most recent
business day (YYYY-MM-DD)."_ The rate is still used — it is correct, just not from today.

A cached rate older than **36 hours** is additionally flagged stale.

**Source:** Bank of Canada Valet, `https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json`.
Keyless and public.

---

## 4. Personal exemption

The most consequential rules in the product.

### Tiers

| Absence      | Tariff item | Allowance | Behaviour over the limit          | Goods must accompany      |
| ------------ | ----------- | --------- | --------------------------------- | ------------------------- |
| < 24h        | —           | **None**  | Everything dutiable               | —                         |
| ≥ 24h, < 48h | 9804.40.00  | **C$200** | ⚠️ **Entire exemption forfeited** | Yes                       |
| ≥ 48h        | 9804.10.00  | **C$800** | Only the excess is dutiable       | Yes                       |
| ≥ 7 days     | 9804.20.00  | **C$800** | Only the excess is dutiable       | No (declaration required) |

Tier selection compares **exact fractional hours** with `>=`. Exactly 24.000 hours
qualifies; 23.999 does not. Elapsed time is computed in milliseconds — never by comparing
calendar dates. Leaving Friday 19:00 and returning Saturday 09:00 spans two dates but is
14 hours, so no exemption applies.

### The C$200 cliff

Per D2-3-1, tariff item 9804.40.00 may be claimed **only if** the total value of goods
does not exceed CAN$200. Exceeding it **forfeits the exemption entirely** — duty and taxes
may apply to the whole amount, not merely the excess.

```
declaredTotal = C$200.00  →  exempt C$200.00, dutiable C$0.00
declaredTotal = C$200.01  →  exempt   C$0.00, dutiable C$200.01   ← the whole amount
```

Modelling this as a threshold rather than a cliff would understate the cost of a basket
just over C$200 by roughly the tax on C$200. The engine models it as a cliff, warns when
the basket comes within C$20 of the limit, and raises a `critical` warning when a pending
purchase would trigger it.

### Individuality

Exemptions are **per traveller** and **non-transferable**. This is enforced structurally,
not by convention: `calculateForTraveller` receives only that traveller's own items and
never sees the others' allowances, so there is no code path by which one traveller's
unused C$800 could offset another's bill. A single item worth more than one traveller's
allowance is flagged (`singleItemExceedsAllowance`) and never split.

### Basis and allocation

Usage is computed from the **complete trip basket**, not just the current item. Within a
traveller, the exemption is applied to items in **descending declared value** (ties broken
by item id for determinism) — which is both what a traveller would rationally declare and
the allocation that minimises total duty.

Declared value = the U.S. checkout total (including U.S. sales tax) converted to CAD at
the effective rate.

**Source:** CBSA Memorandum D2-3-1 — Personal Exemptions for Residents Returning to Canada.
Last verified 2026-07-27 (`search_summary`).

---

## 5. Duty

```
duty = round(dutiableValue × dutyRate)
```

`dutiableValue` comes from the exemption engine — the portion above the allowance (or the
entire declared value when the C$200 exemption was forfeited).

### Rate selection

| Origin known? | CUSMA eligible? | Rate range         | Confidence |
| ------------- | --------------- | ------------------ | ---------- |
| Yes           | Yes (US/MX/CA)  | 0%                 | 0.85       |
| Yes           | No              | MFN low – MFN high | 0.6–0.8    |
| **No**        | Unknown         | **0% – MFN high**  | **0.35**   |

The unknown-origin confidence of 0.35 sits deliberately below the BUY threshold of 0.6, so
an unknown-origin item can never produce a confident BUY on duty grounds alone.

The verdict always uses the **high** (worst-case) scenario. BorderWorth errs toward
overstating border cost rather than producing a false BUY.

### Category table

| Category                  | MFN low | MFN high | CUSMA | Surtax flag |
| ------------------------- | ------- | -------- | ----- | ----------- |
| Clothing                  | 16%     | 18%      | 0%    | —           |
| Footwear                  | 16%     | 20%      | 0%    | —           |
| Consumer electronics      | 0%      | 0%       | 0%    | —           |
| Small appliances          | 0%      | 9%       | 0%    | ⚠️          |
| Toys and games            | 0%      | 8%       | 0%    | —           |
| Cosmetics / personal care | 0%      | 6.5%     | 0%    | —           |
| Household goods           | 0%      | 11%      | 0%    | ⚠️          |
| Grocery / packaged food   | 0%      | 20%      | 0%    | —           |
| Furniture / home décor    | 0%      | 9.5%     | 0%    | ⚠️          |
| Automotive accessories    | 0%      | 8.5%     | 0%    | ⚠️          |
| Books and media           | 0%      | 0%       | 0%    | —           |

Notes on the wide ranges: apparel and footwear genuinely carry the highest MFN rates in
the tariff, and most U.S.-sold clothing is manufactured in Asia and therefore does _not_
qualify for CUSMA — the single biggest surprise for cross-border shoppers. Grocery spans
0–20% because staples are duty-free while supply-managed goods (dairy, poultry, eggs) can
be prohibitive over quota.

**Surtaxes are flagged, not calculated.** Categories that may attract steel, aluminium or
automotive special measures carry `mayAttractSurtax: true` and surface a "verify current
rules" warning. The engine reports `surtax: 0` and says so, rather than inventing a rate
that changes month to month.

**CUSMA requires the goods to _originate_ in the U.S., Mexico or Canada** — not merely to
be sold there. This is stated in the UI wherever origin matters.

**Source:** Canadian Customs Tariff MFN rates via CBSA duty-rate guidance.

---

## 6. Canadian taxes

### Rates by province

| Province       | Federal | Provincial | Combined    | Regime   | Label | CBSA collects provincial? |
| -------------- | ------- | ---------- | ----------- | -------- | ----- | ------------------------- |
| AB, NT, NU, YT | 5%      | 0%         | 5%          | GST only | —     | n/a                       |
| ON             | 5%      | 8%         | **13%**     | HST      | HST   | Yes                       |
| NS             | 5%      | 9%         | **14%**     | HST      | HST   | Yes                       |
| NB, NL, PE     | 5%      | 10%        | **15%**     | HST      | HST   | Yes                       |
| BC             | 5%      | 7%         | **12%**     | GST+PST  | PST   | Yes                       |
| SK             | 5%      | 6%         | **11%**     | GST+PST  | PST   | Yes                       |
| MB             | 5%      | 7%         | **12%**     | GST+RST  | RST   | Yes                       |
| QC             | 5%      | 9.975%     | **14.975%** | GST+QST  | QST   | Yes                       |

Nova Scotia's rate reflects the 15% → 14% reduction effective 2025-04-01.

### Formulas

Both portions apply to the **pre-tax base**; no province currently compounds. Quebec
de-compounded QST from GST in 2013, which is why a single formula works everywhere:

```
retail:  federal    = round(base × federalRate)
         provincial = round(base × provincialRate)
         total      = federal + provincial

border:  base       = dutiableValue + dutyPayable          ← tax applies to value + duty
         (provincial portion only where CBSA has a collection agreement)
```

Worked example — C$100 in Quebec: GST `round(100 × 5%) = C$5.00`, QST
`round(100 × 9.975%) = C$9.98` (not C$10.47, which is what compounding would give).

### Border collection

CBSA collects GST/HST on all casual imports. The provincial portion is collected on
behalf of participating provinces (BC, SK, MB, QC via agreement; HST provinces inherently).
Alberta and the territories have no provincial sales tax, so only GST applies.

### Product taxability

Supported via a `taxability` property, because not all products are treated alike:

| Status       | Effect                                   |
| ------------ | ---------------------------------------- |
| `standard`   | Full GST/HST + provincial                |
| `zero_rated` | 0% (basic groceries, prescription drugs) |
| `exempt`     | No tax charged                           |

Packaged groceries default to `zero_rated` with the caveat that many snacks and prepared
foods are _not_ — the user can override.

**Source:** CRA GST/HST rates by province; provincial PST/QST/RST authorities;
CBSA Memorandum D2-3-6 for border collection.

---

## 7. Canadian price comparison

### Match tiers

| Tier                | Criteria                                         | Base score |
| ------------------- | ------------------------------------------------ | ---------- |
| `exact_upc`         | Same GTIN-13                                     | 1.00       |
| `exact_model`       | Manufacturer model number found in the title     | 0.92       |
| `brand_title_size`  | Same brand, Jaccard ≥ 0.85, same normalized size | 0.80       |
| `brand_close_title` | Same brand, containment ≥ 0.55                   | 0.62       |
| `similar_only`      | Anything weaker                                  | 0.35       |

Barcodes are compared as canonical GTIN-13, so a UPC-A and its EAN-13 form match.

### Package-size normalization

**An offer for a different package size is never scored as an exact match.** When sizes
differ but share a dimension, the Canadian price is rescaled onto the U.S. package size
and the score is multiplied by 0.9, with a `sizeNormalized` caution the user always sees.

```
rescaled = round(offerPrice × targetBaseQuantity / offerBaseQuantity)
```

Example: C$19.99 for 2.72 L → `round(1999 × 1470/2720) = C$10.80` for 1.47 L.

Mass, volume, length, count and area are separate dimensions. Grams are never compared
against millilitres — `sizeRatio` returns `null` and the score is multiplied by 0.6.

Unit prices are computed per base unit (g, mL, m, item, m²) for cost-per-unit display.

### Score penalties

| Condition             | Multiplier |
| --------------------- | ---------- |
| Size normalized       | ×0.9       |
| Sizes not comparable  | ×0.6       |
| Offer size unknown    | ×0.85      |
| Target size unknown   | ×0.9       |
| Out of stock          | ×0.7       |
| Availability unknown  | ×0.95      |
| Shipping cost unknown | ×0.95      |

The price driving the verdict is the **landed** price: normalized price + shipping.
Offers are ranked by match quality first, then by landed price — comparing against a cheap
but _wrong_ product is worse than against a correct, pricier one.

A **manually entered** Canadian price always overrides a search result. The user standing
in front of a Canadian shelf knows more than any API.

---

## 7b. Canadian baseline validation

A single Canadian listing is a weak baseline. It can be a different model, a
marketplace reseller at 3× retail, a stale cached price, or a clearance outlier.
Comparing a U.S. shelf price against one such number and calling it BUY is
exactly the failure this app exists to prevent.

So the engine asks a different question: **do independent sources agree?**

```
Amazon.ca        C$64.99
Walmart.ca       C$66.99     → 3 independent sources within 6%
Google Shopping  C$62.49     → CORROBORATED, consensus C$64.99

Amazon.ca        C$64.99
Reseller         C$189.99    → 192% above the median → REJECTED as an outlier
```

### Consensus: weighted median

```
weight = sourceTrust × matchScore × freshnessDecay
consensus = the price at which cumulative weight crosses half the total
```

**Median, not mean.** One wrong listing must not drag the baseline; the median
is unmoved by a single extreme value. It also always returns a price _someone is
actually charging_ — a weighted mean could return C$62,500, which no retailer
offers.

**Freshness decay** is exponential with a 14-day half-life. A month-old price is
evidence, just weaker evidence.

### Outlier rejection: MAD, not standard deviation

```
MAD    = median(|price − median|)
cutoff = 3 × MAD          (or ±15% of consensus when MAD is 0)
```

**Standard deviation is computed _from_ the outlier**, so a bad value inflates
the very threshold meant to exclude it. MAD is computed from the median and is
not affected by the value under test. A test pins this: `[100, 101, 102, 9999]`
must reject the 9999.

When MAD is zero (all prices identical) a relative band is used instead —
otherwise every non-identical price would be rejected.

### Independence

**Corroboration is counted by distinct `sourceId`, not by listing.** Five
listings from one aggregator are ONE observation: a single upstream error would
affect all five identically. Two sources is the threshold for `corroborated`.

### Status

| Status          | Condition                             |
| --------------- | ------------------------------------- |
| `corroborated`  | ≥ 2 independent sources, spread ≤ 15% |
| `conflicting`   | ≥ 2 independent sources, spread > 15% |
| `single_source` | Exactly 1 independent source          |
| `insufficient`  | Nothing usable                        |

### Confidence

```
confidence = bestMatchScore × agreementFactor
```

| Status          | Agreement factor                       |
| --------------- | -------------------------------------- |
| `corroborated`  | `min(1.0, 0.9 + 0.05 × (sources − 2))` |
| `single_source` | 0.80                                   |
| `conflicting`   | 0.45 — below the 0.6 BUY floor         |

Multiplying rather than banding by status matters in both directions:

- Three agreeing _"similar product"_ listings are still three guesses about a
  product we have not identified, so weak matching caps the result.
- Corroboration must **never score below a single exact match** — if it did,
  gathering more evidence would make the app _less_ certain. A regression test
  pins this ordering.

### Effect on the verdict

| Baseline status | Effect                                                             |
| --------------- | ------------------------------------------------------------------ |
| `corroborated`  | Counts as an **exact** comparison; can support BUY                 |
| `single_source` | Reported; does not block BUY (the confidence penalty is the lever) |
| `conflicting`   | **Caps the verdict at MAYBE**, however large the apparent saving   |
| `insufficient`  | No baseline → MAYBE                                                |

Excluded observations are **shown, not hidden**. A user who sees "Reseller
C$1,899.99 — excluded, 192% above the others" can tell the app was being careful;
one who sees a silently cleaned number has to take it on faith.

### Baseline precedence

1. A price the user typed — they are at a Canadian shelf; they know best.
2. An offer the user explicitly selected.
3. The cross-source consensus.
4. Nothing → MAYBE, never a false BUY.

Rule 1 and 2 skip validation entirely: the user has already made the choice a
consensus would make.

---

## 8. Item calculation chain

```
usShelfPriceUsd                                     shelf price × quantity
usDiscountUsd                                       shelf − discounted
usTaxableSubtotalUsd                                after category exemptions
usSalesTaxUsd            = round(taxable × rate)
usCheckoutTotalUsd       = discounted + salesTax
                        ↓
baseUsdCadRate                                      Bank of Canada reference
cardMarkupPercent                                   user setting, default 2.5
effectiveUsdCadRate      = base × (1 + markup/100)
usCheckoutTotalCad       = round(usCheckoutTotalUsd × effectiveRate)
                        ↓
estimatedBorderDutyCad          = round(dutiable × dutyRate)
estimatedCanadianImportTaxesCad = GST/HST on (dutiable + duty)
estimatedSurtaxCad              = 0 (flagged, not calculated)
estimatedAllInUsPurchaseCad     = usCheckoutTotalCad + borderTotal
                        ↓
canadianShelfPriceCad                               manual entry or selected offer
canadianSalesTaxCad      = round(shelf × provincialCombinedRate)
canadianCheckoutTotalCad = shelf + tax
                        ↓
estimatedSavingsCad      = canadianCheckoutTotal − allInUsPurchase
estimatedSavingsPercent  = savings / canadianCheckoutTotal × 100   (null if 0)
```

---

## 9. Confidence

Confidence is **multiplicative**, not averaged — a chain of estimates is only as
trustworthy as its weakest link, and averaging would let a certain FX rate mask an unknown
duty rate.

```
overall = identification × salesTax × customs × comparison
```

| Component      | Typical values                                                                   |
| -------------- | -------------------------------------------------------------------------------- |
| Identification | manual 0.8 · barcode 0.9 · vision = model's own confidence                       |
| Sales tax      | exact ZIP 0.9 · manual 0.95 · state average 0.55                                 |
| Customs        | CUSMA-known 0.85 · MFN single rate 0.8 · MFN range 0.6 · **unknown origin 0.35** |
| Comparison     | the match score, or 0.95 for a manual price                                      |

| Band   | Range       |
| ------ | ----------- |
| High   | ≥ 0.75      |
| Medium | 0.45 – 0.75 |
| Low    | < 0.45      |

---

## 10. Verdict

Rules applied in order. The logic is deliberately asymmetric: telling someone BUY when the
item is not cheaper is much worse than telling them MAYBE when it is. Every uncertainty
degrades a BUY toward MAYBE; nothing upgrades a SKIP.

| Verdict     | Condition                                               |
| ----------- | ------------------------------------------------------- |
| **SKIP**    | All-in U.S. cost ≥ Canadian after-tax cost              |
| **MAYBE**   | No Canadian comparison at all                           |
| **MAYBE**   | Saving positive but below either threshold              |
| **MAYBE**   | Confidence < 0.6                                        |
| **MAYBE**   | Customs spread > 50% of the estimated saving            |
| **MAYBE**   | Comparison not exact / origin unknown / cliff triggered |
| **BUY**     | Everything above passed                                 |
| **BLOCKED** | Regulated category — no calculation at all              |

### Default thresholds (user-configurable in Settings)

| Threshold                  | Default     |
| -------------------------- | ----------- |
| Minimum saving             | **C$10.00** |
| Minimum saving %           | **10%**     |
| Minimum confidence for BUY | 0.6         |
| Uncertainty band fraction  | 0.5         |

A missing Canadian comparison yields MAYBE **regardless of how good the U.S. price looks** —
there is no baseline against which "good" means anything.

Every verdict carries machine-readable reason codes rendered as user-facing text:
_"Good price, but not a large saving"_, _"Canadian comparison may not be the exact model"_,
_"Border charges could change this result"_, _"Exchange rate is from [date]"_.

---

## 11. Regulated categories

Checked **before** any calculation runs. There is no override.

Alcohol · Tobacco · Cannabis · Weapons · Ammunition · Prescription medication ·
Controlled substances · Gambling products · Vehicles

Detection uses both the assigned category and a keyword scan of the product name, brand
and retailer category, with plural-aware patterns — deliberately broad, since a false
positive costs one tap while a false negative gives shopping advice on restricted goods.

The app shows exactly:

> This product category is not supported by BorderWorth. Consult the applicable official
> Canadian import rules.

No price, no verdict, no calculation.

---

## 12. Rule sources and verification

| Table                 | Source                       | Last verified | Method           |
| --------------------- | ---------------------------- | ------------- | ---------------- |
| Personal exemption    | CBSA Memorandum D2-3-1       | 2026-07-27    | `search_summary` |
| Border tax collection | CBSA Memorandum D2-3-6       | 2026-07-27    | `search_summary` |
| GST/HST/PST/QST       | CRA + provincial authorities | 2026-07-27    | `search_summary` |
| Duty (MFN)            | Canadian Customs Tariff      | 2026-07-27    | `search_summary` |
| U.S. sales tax        | State revenue departments    | 2026-07-27    | `search_summary` |
| Exchange rate         | Bank of Canada Valet         | live          | API              |

`verificationMethod` is recorded per source in
`packages/calculation-engine/src/rules/ruleset-2026-07.ts` and in the `rule_version`
table. Anything not `'direct'` must be re-verified before production.

BorderWorth does **not** scrape or reverse-engineer any official government calculator.

---

## 13. Rule update process

1. **Do not edit a published rule set.** Add a new one:
   `packages/calculation-engine/src/rules/ruleset-YYYY-MM.ts`.
2. Bump `id` (e.g. `2026.10.0`) and set `effectiveDate`.
3. Update each `RuleSource` with the URL, `lastVerifiedAt`, and `verificationMethod`
   (`'direct'` only if you actually read the page).
4. Register it in `packages/calculation-engine/src/rules/index.ts` and point
   `CURRENT_RULESET` at it.
5. Add a migration inserting the row into `rule_version`.
6. Add or update boundary tests for anything that changed. **A rule change without a test
   change is a red flag.**
7. Run `npm run verify`.
8. Update this document's header and the source table above.

Stored results keep the `ruleVersionId` they were computed with, so `resolveRuleSet` can
replay a historical trip with the rules that were in force at the time. If the recorded
version is unknown it falls back to the current set and reports `isFallback: true` — it
never pretends the original rules were used.

# Providers

Every external dependency sits behind an interface with at least three implementations:
**real**, **mock/demo**, and **manual**. The app is fully functional with none configured.

All methods return `ProviderResult<T>` — never a bare value, never a thrown error.

---

## The result contract

| Status            | Meaning                     | UI response                       |
| ----------------- | --------------------------- | --------------------------------- |
| `ok`              | Exact value                 | Use it                            |
| `approximate`     | Usable, with caveats        | Use it **and show the warnings**  |
| `manual_required` | Cannot answer; the user can | **Show an input**, not an error   |
| `retryable_error` | Transient                   | Offer retry, optionally queue     |
| `unsupported`     | Permanent                   | Explain and offer the manual path |

`manual_required` is a normal outcome. "No Canadian price found" is not a failure — it is
the app asking a question it cannot answer itself.

---

## ExchangeRateProvider

```ts
getUsdCadRate(request?): Promise<ProviderResult<ExchangeRateSnapshotData>>
```

| Implementation                     | Credentials | Notes                                      |
| ---------------------------------- | ----------- | ------------------------------------------ |
| `BankOfCanadaExchangeRateProvider` | **None**    | Valet `FXUSDCAD`, keyless and public       |
| `ManualExchangeRateProvider`       | None        | A rate the user typed                      |
| `MockExchangeRateProvider`         | None        | Fixed 1.36, badged as demo                 |
| `withExchangeRateCache`            | None        | Wrapper: falls back to the last known rate |

The Bank of Canada publishes once per business day. When the newest observation predates
the requested date, `isFallbackObservation` is set and the result becomes `approximate`
with `fx.warning.mostRecentBusinessDay`. The rate is still used — it is correct, just not
from today.

A cache fallback is explicit: `approximate` + `fx.warning.usingCachedRate`, never a stale
rate shown as if live.

---

## USSalesTaxProvider

```ts
getRate(request): Promise<ProviderResult<SalesTaxEstimateData>>
```

| Implementation           | Credentials      | Returns `ok` when                                                  |
| ------------------------ | ---------------- | ------------------------------------------------------------------ |
| `TableSalesTaxProvider`  | **None**         | No-tax state, statewide category exemption, or a hand-verified ZIP |
| `ManualSalesTaxProvider` | None             | The user supplied the rate                                         |
| `MockSalesTaxProvider`   | None             | Same tables, badged demo                                           |
| `TaxApiProvider`         | TaxJar / Avalara | A vendor-resolved jurisdiction rate                                |

**The invariant:** a rate the provider could not resolve to a specific jurisdiction is
returned as `approximate` with `isStateLevelApproximation: true`. Presenting a state
average as an exact checkout rate is the most misleading thing this app could do.

Providers **report** category thresholds (New York's US$110 clothing exemption) but do not
apply them — the engine decides, because the threshold is a per-item cliff whose
application depends on quantity and discount.

Chained via `chainSalesTaxProviders`, manual first.

---

## BarcodeProvider

```ts
lookup(request): Promise<ProviderResult<ProductLookup>>
```

| Implementation              | Credentials      | Coverage                                                   |
| --------------------------- | ---------------- | ---------------------------------------------------------- |
| `OpenFoodFactsProvider`     | **None**         | Packaged food, personal care. Blind to electronics/apparel |
| `DemoBarcodeProvider`       | None             | Bundled catalogue                                          |
| `ManualBarcodeProvider`     | None             | Terminal — always asks the user                            |
| `CommercialBarcodeProvider` | UPC database key | Broad; documented stub pending a credential                |
| `withBarcodeCache`          | None             | Read-through cache wrapper                                 |

Open Food Facts is crowd-sourced, so even a hit returns `approximate` — the data is
frequently incomplete and sometimes wrong, and the user must confirm.

**Origin is deliberately not inferred from `countries_tags`.** That field records where a
product is _sold_, which is far more reliable than where it is _made_ — but only the latter
affects duty. Using it would produce confidently wrong duty estimates.

Barcodes are normalized to canonical GTIN-13 before cache lookups, so a UPC-A and its
EAN-13 form are one product. An 8-digit code is genuinely ambiguous between EAN-8 and
UPC-E; the scanner's reported symbology is used when available, otherwise EAN-8 wins if
its checksum validates.

`chainBarcodeProviders` continues past a `retryable_error`, so an offline device still
reaches the demo catalogue and then the manual prompt.

---

## CanadaPriceProvider

```ts
search(request): Promise<ProviderResult<readonly RetailOfferData[]>>
```

| Implementation                | Credentials         | Notes                                           |
| ----------------------------- | ------------------- | ----------------------------------------------- |
| `ManualCanadianPriceProvider` | **None**            | Returns `ok` with a synthetic exact-match offer |
| `MockCanadianPriceProvider`   | None                | Demo catalogue, keyword or barcode matched      |
| `ShoppingApiProvider`         | Shopping-search key | Proxied server-side                             |

**No scraping.** There is no HTML-parsing code path anywhere in this package. Legitimate
sources only: an approved shopping-search API, a licensed retailer/affiliate feed, demo
data, or the user typing a price they can see.

Providers must **not** assert their own match quality — `matchTier` is left at
`similar_only` and the engine's `rankOffers` does the scoring, because ranking requires
package-size normalization the provider does not perform.

Without credentials the chain ends in `manual_required`, which the UI renders as
_"Canadian price search is unavailable. Enter a Canadian price manually."_

---

## VisionProvider

```ts
extractProduct(request): Promise<ProviderResult<VisionExtraction>>
extractReceipt(request): Promise<ProviderResult<ReceiptExtraction>>
```

| Implementation              | Credentials               | Notes                                          |
| --------------------------- | ------------------------- | ---------------------------------------------- |
| `EdgeVisionProvider`        | `OPENAI_API_KEY` (server) | Calls our function, never OpenAI directly      |
| `DemoVisionProvider`        | None                      | Fixed extraction with fields deliberately null |
| `UnavailableVisionProvider` | —                         | Returns `unsupported`, never fails silently    |

Results are **always `approximate`**, never `ok`. A vision extraction is a proposal the
user must confirm, not a fact. The demo provider leaves `countryOfOrigin` and `barcode`
null on purpose, so the confirmation screen has real work to do.

The model is instructed to return `null` rather than guess, Structured Outputs enforces
the schema, and Zod validates the response.

---

## Adding a provider

1. Implement the interface in `packages/providers/src/<domain>/`.
2. Return `ProviderResult` for every path — no throws, no nulls.
3. `ok` only when the value is genuinely exact. When in doubt, `approximate` + warnings.
4. Set `isDemoData: true` on any sample data.
5. If it needs a key, add an edge-function proxy — never call the vendor from the client.
6. Wire it into `createProviderRegistry` behind a config flag.
7. Add tests covering success, empty, and failure.

## Registry

`createProviderRegistry` turns runtime configuration into a working stack. **Every branch
produces a fully functional app** — the worst case is that everything falls through to
manual entry, which is a supported workflow rather than a failure state.

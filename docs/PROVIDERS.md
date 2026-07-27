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

## CanadaPriceProvider and the baseline

### Access reality — verified 2026-07-27

**None of the three big Canadian retail sources are open data**, despite being
commonly described that way. This is the single most important fact about this
part of the system, and the code says so wherever it matters.

| Source              | Real access path                                                                                                                                                                                                                                  | Open? |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| **Amazon.ca**       | Creators API. PA-API 5.0 was **retired 2026-05-15**. Requires an Amazon Associates account for the **CA marketplace specifically** (a US account does not grant CA access), plus **10 qualified sales in the trailing 30 days** to retain access. | ❌    |
| **Walmart.ca**      | **No public product API exists.** walmart.io affiliate APIs serve walmart.com (US) only; developer.walmart.com's CA Marketplace APIs are seller-facing (manage _your own_ items). Requires a negotiated affiliate (e.g. Impact) or supplier feed. | ❌    |
| **Google Shopping** | Google publishes **no** Shopping search API. The Merchant API (ex-Content API for Shopping, retiring 2026-08) covers a merchant's _own_ listings and explicitly cannot read competitor pricing. Requires a licensed search-data provider.         | ❌    |
| **OFF Open Prices** | `prices.openfoodfacts.org/api/v1`. OdBL licence, public read, **no account, no key**.                                                                                                                                                             | ✅    |

A source with no credential returns **`unsupported`** naming that source, which
the UI renders as "Walmart.ca — not set up on this build". It is never silently
missing from the results.

**There is no scraping fallback.** No HTML fetching or parsing exists anywhere in
this package or in the edge function.

### Implementations

| Implementation                   | Credentials              | Trust              | Notes                                              |
| -------------------------------- | ------------------------ | ------------------ | -------------------------------------------------- |
| `ManualCanadianPriceProvider`    | None                     | `user`             | Always beats everything else                       |
| `OpenPricesProvider`             | **None**                 | `community`        | Real open data; barcode-indexed; Canada + CAD only |
| `AmazonCaProvider`               | Associates + sales quota | `primary_retailer` | Proxied server-side                                |
| `WalmartCaProvider`              | Negotiated feed          | `primary_retailer` | Proxied server-side                                |
| `GoogleShoppingProvider`         | Licensed SERP provider   | `aggregator`       | Proxied server-side                                |
| `MockCanadianPriceProvider`      | None                     | `demo`             | Bundled sample data                                |
| `MultiSourceCanadaPriceProvider` | —                        | —                  | Parallel fan-out over the above                    |

### Source trust

`sourceTrust` is about **directness and independence**, not brand quality:

| Trust              | Meaning                          | Weight |
| ------------------ | -------------------------------- | ------ |
| `user`             | The user typed it                | 1.00   |
| `primary_retailer` | The retailer's own feed          | 1.00   |
| `community`        | Open contributed data            | 0.70   |
| `aggregator`       | Reporting someone else's listing | 0.65   |
| `demo`             | Sample data                      | 0.50   |

An aggregator is second-hand: it may be stale or mis-attributed. Critically,
**several results from one aggregator are ONE source** for corroboration.

### Parallel fan-out

`createMultiSourceCanadaPriceProvider` queries every configured source **in
parallel**, because a shopper in an aisle will not wait for four sequential round
trips and a slow source must not delay a fast one. A test asserts three 60 ms
sources complete in under 150 ms.

One source failing never fails the search. Each outcome is reported individually:

```ts
const { offers, outcomes } = await registry.multiSource.searchAll(query);
// outcomes: [
//   { sourceId: 'amazon-ca',      status: 'ok',          offerCount: 2 },
//   { sourceId: 'walmart-ca',     status: 'unsupported', reasonCode: 'baseline.source.notConfigured' },
//   { sourceId: 'open-prices',    status: 'approximate', offerCount: 1 },
// ]
```

### Response contract

Every source maps onto the same shape server-side, so swapping a vendor never
touches the client:

```ts
{
  retailer: string;
  title: string;
  priceCad: number; // major units
  shippingCad: number | null; // null = unknown, NOT free
  availability: 'in_stock' | 'out_of_stock' | 'unknown';
  url: string | null;
  gtin: string | null; // enables exact-UPC matching
  packageSize: string | null; // e.g. "500 g"
  retrievedAt: string; // ISO — drives freshness decay
}
```

A source must **never** assert its own match quality. `matchTier` is fixed at
`similar_only` and `matchScore` at 0; ranking is the engine's job, because it
requires package-size normalization the source does not perform.

### Attribution

Open Prices data is OdBL-licensed, which obliges attribution. The UI credits Open
Food Facts wherever an Open Prices observation contributes, via the
`canadaPrice.warning.attribution` warning.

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

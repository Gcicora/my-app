# BorderWorth

**Know what it really costs before you cross back.**

BorderWorth helps Canadian residents shopping in the United States decide whether an
item is actually worth buying. Scan a barcode, photograph a shelf label, or type a
price, and it answers one question in under ten seconds:

> **BUY**, **MAYBE**, or **SKIP** — and exactly why.

Getting there means chaining five estimates that shoppers routinely get wrong:

```
US$79.99 shelf price
  + U.S. state/local sales tax     (varies by ZIP; Vermont exempts clothing entirely)
  × effective USD/CAD rate         (Bank of Canada reference rate + your card's ~2.5% FX fee)
  + Canadian border charges        (duty depends on where it was MADE, not where you bought it)
  vs the Canadian price after tax  (GST/HST/PST/QST for your province)
  = verdict
```

The Canadian side is the shakiest link, so BorderWorth cross-checks it. With two
or more price sources configured it validates them against each other — a
consensus that **independent sources agree on** can support a BUY, a single
unverified listing cannot, and outright disagreement caps the verdict at MAYBE.
A marketplace reseller at 3× retail is rejected as an outlier rather than
quietly dragging the baseline up.

Plus the part almost nobody gets right: your **personal exemption**. On a 24–48 hour
trip the C$200 allowance is a **cliff, not a threshold** — go one cent over and you lose
the exemption on the _entire_ basket, not just the excess. BorderWorth tracks this across
every purchase on the trip and warns you _before_ you reach the till.

> **BorderWorth is an estimation and shopping-decision tool.** Its border calculations are
> not legally binding, not guaranteed, and not customs or legal advice. A border services
> officer makes the final determination.

---

## Table of contents

- [Screenshots](#screenshots)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Running the app](#running-the-app)
- [Environment variables](#environment-variables)
- [Demo mode](#demo-mode)
- [Running Supabase locally](#running-supabase-locally)
- [Configuring OpenAI image extraction](#configuring-openai-image-extraction)
- [Configuring optional providers](#configuring-optional-providers)
- [Testing](#testing)
- [Repository structure](#repository-structure)
- [Known limitations](#known-limitations)
- [Legal disclaimer](#legal-disclaimer)

---

## Screenshots

Screenshots are not committed to the repository. To reproduce them:

```bash
npm run web                       # starts Metro on http://localhost:8081
# then, in a browser at a 420×900 viewport, visit:
#   /            → Scan (three primary actions)
#   /demo        → the ten demo scenarios
#   /trip        → basket + exemption meter (load demo scenario 3 to see the C$200 cliff)
#   /scan/manual → manual entry
#   /settings    → preferences, privacy, rule provenance
```

For device screenshots, run `npm run android` or `npm run ios` and use the platform's
normal screenshot capture.

---

## Prerequisites

| Requirement                | Version | Notes                                         |
| -------------------------- | ------- | --------------------------------------------- |
| Node.js                    | ≥ 20.19 | Tested on 22.x                                |
| npm                        | ≥ 10    | Workspaces are required                       |
| Expo Go **or** a dev build | SDK 57  | Camera needs a dev build or a physical device |
| Android Studio             | latest  | Only for native Android builds                |
| Xcode                      | latest  | macOS only, for iOS builds                    |
| Supabase CLI               | ≥ 1.200 | Optional — only for the backend               |

No paid credentials are required to run, develop, or demo the app.

---

## Installation

```bash
git clone <repository-url>
cd my-app
npm install          # installs all workspaces
cp .env.example .env # optional; the app runs without it
```

`npm install` links the workspace packages (`@borderworth/config`, `shared`,
`calculation-engine`, `providers`) into `node_modules`. The packages are **source-only** —
there is no build step and nothing to watch.

---

## Running the app

```bash
npm start            # Metro bundler, then choose a platform
npm run android      # Android emulator or connected device
npm run ios          # iOS simulator (macOS only)
npm run web          # browser at http://localhost:8081
```

### Android

```bash
npm run android
```

Runs in Expo Go by default. Barcode scanning needs native camera access, so for the full
experience build a development client:

```bash
cd apps/mobile
npx expo prebuild --platform android   # generates android/
npx expo run:android                   # builds and installs the dev client
```

If the emulator has no camera, the barcode screen's **manual barcode field** is always
available and exercises the identical lookup path — try `0027242920217`.

### iOS

```bash
npm run ios
```

For a dev build with camera access:

```bash
cd apps/mobile
npx expo prebuild --platform ios
npx expo run:ios
```

### Web

```bash
npm run web
```

Web has no camera, so the barcode screen shows the manual field and an explanation.
Everything else — manual entry, trip basket, exemption engine, verdict, breakdown,
settings, both languages — works fully.

---

## Environment variables

Copy `.env.example` to `.env`. **Every variable is optional**; with none set the app runs
in demo mode with full functionality.

### Client (safe to bundle)

Only `EXPO_PUBLIC_*` variables reach the mobile bundle.

| Variable                        | Purpose                                                 |
| ------------------------------- | ------------------------------------------------------- |
| `EXPO_PUBLIC_SUPABASE_URL`      | Supabase project URL. Enables the backend functions.    |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key. Publishable by design, not a secret. |
| `EXPO_PUBLIC_DEMO_MODE`         | `true` (default) uses sample data throughout.           |
| `EXPO_PUBLIC_APP_ENV`           | `development` \| `staging` \| `production`.             |

### Server-only (NEVER in the client)

Set these as Supabase function secrets. `scripts/check-no-secrets.mjs` fails the build if
any of these names appears under `apps/mobile/src`.

| Variable                                                                                     | Purpose                                                                |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY`                                                                  | Server-side database access for cache and rate limiting.               |
| `OPENAI_API_KEY`                                                                             | Photo and receipt extraction. Without it those endpoints return `501`. |
| `OPENAI_VISION_MODEL`                                                                        | Defaults to `gpt-4.1-mini`.                                            |
| `BARCODE_PROVIDER` / `BARCODE_PROVIDER_API_KEY` / `BARCODE_PROVIDER_ENDPOINT`                | Optional commercial UPC database.                                      |
| `CANADA_PRICE_PROVIDER` / `CANADA_PRICE_PROVIDER_API_KEY` / `CANADA_PRICE_PROVIDER_ENDPOINT` | Optional shopping-search API.                                          |
| `US_TAX_PROVIDER` / `US_TAX_PROVIDER_API_KEY`                                                | Optional TaxJar or Avalara.                                            |

---

## Demo mode

Demo mode is **on by default** and needs no credentials.

```bash
npm start          # demo mode is already active
```

Toggle it in **Settings → Calculation → Demo mode**, or set `EXPO_PUBLIC_DEMO_MODE=false`.

Open **Scan → Try a demo scenario** for ten pre-built scenarios:

| #   | Scenario                              | Demonstrates                                         |
| --- | ------------------------------------- | ---------------------------------------------------- |
| 1   | QC, 30h, US$79.99 clothing in Vermont | A clean BUY; Vermont exempts clothing from sales tax |
| 2   | Basket under C$200                    | Exemption tracking with headroom remaining           |
| 3   | Basket crosses C$200                  | **The cliff** — the whole basket becomes taxable     |
| 4   | ON, 52h, US$499 electronics           | C$800 tier; Canadian price is actually competitive   |
| 5   | BC, same-day trip                     | No exemption at all under 24 hours                   |
| 6   | Exact barcode match                   | High confidence, BUY reachable                       |
| 7   | Non-exact match                       | Package-size normalization, capped at MAYBE          |
| 8   | Unknown country of origin             | Duty shown as a range, verdict drops to MAYBE        |
| 9   | Offline manual entry                  | Full result with approximations clearly marked       |
| 10  | Regulated category (whiskey)          | Refuses to give a verdict at all                     |

All demo prices are **invented sample data**, labelled with a "Demo data" badge wherever
they appear. Nothing was scraped and nothing represents a real current price.

---

## Running Supabase locally

The app is fully functional without Supabase. The backend adds server-side caching, the
OpenAI proxy, and keyed provider proxies.

```bash
npm run supabase:start                  # starts local Postgres + API on :54321
npm run supabase:reset                  # applies migrations and seeds rule versions
cp supabase/.env.example supabase/.env.local
npm run supabase:functions               # serves the edge functions

# point the app at it
export EXPO_PUBLIC_SUPABASE_URL=http://localhost:54321
export EXPO_PUBLIC_SUPABASE_ANON_KEY=<printed by supabase start>
npm start
```

Deploying:

```bash
supabase link --project-ref <ref>
supabase db push
supabase functions deploy vision-extract receipt-extract barcode-lookup \
                          canada-price us-tax exchange-rate
supabase secrets set OPENAI_API_KEY=sk-...
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the full procedure.

---

## Configuring OpenAI image extraction

The API key lives **only** in the Supabase Edge Function. The mobile bundle never sees it
and never calls OpenAI directly.

```bash
supabase secrets set OPENAI_API_KEY=sk-...
supabase secrets set OPENAI_VISION_MODEL=gpt-4.1-mini   # optional
supabase functions deploy vision-extract receipt-extract
```

Then turn off demo mode in Settings.

How it works:

1. The client resizes to 1600 px on the longest edge and re-encodes as JPEG at quality
   0.7 — which also strips EXIF, so no GPS data leaves the device.
2. The image is posted to `/functions/v1/vision-extract`.
3. The function calls the model with **Structured Outputs** against the JSON Schema in
   `packages/shared/src/schemas.ts`, at `temperature: 0`.
4. The response is validated with Zod. Unreadable fields come back `null` — the model is
   instructed never to guess.
5. The image is dropped; it is never stored and never logged.
6. The user **must** confirm every field on a review screen before any calculation runs.

Without `OPENAI_API_KEY` the endpoint returns `501 not_configured` and the app tells the
user to enter details manually. It never fails silently.

---

## Configuring optional providers

All three are opt-in and all keep credentials server-side.

**Canadian price baseline.** The most valuable optional configuration. With two
or more sources enabled, BorderWorth cross-checks them and reports whether they
_agree_ — a corroborated consensus can support a BUY; disagreement caps the
verdict at MAYBE.

> ⚠️ **None of the three retail sources are open data**, despite being commonly
> described that way. Verified 2026-07-27:
>
> | Source          | Access                                                                                                               | Open?      |
> | --------------- | -------------------------------------------------------------------------------------------------------------------- | ---------- |
> | Amazon.ca       | Creators API (PA-API retired 2026-05-15). Needs a **CA-marketplace** Associates account + 10 qualified sales/30 days | ❌         |
> | Walmart.ca      | **No public product API.** walmart.io is US-only; developer.walmart.com CA is seller-facing. Needs a negotiated feed | ❌         |
> | Google Shopping | **No Shopping search API exists.** Merchant API cannot read competitor data. Needs a licensed SERP provider          | ❌         |
> | OFF Open Prices | `prices.openfoodfacts.org`, OdBL, public read                                                                        | ✅ **Yes** |

**Open Food Facts Open Prices works out of the box** — genuinely open data, no
key, enabled by default. It is barcode-indexed and covers food and grocery.

```bash
# Amazon.ca
supabase secrets set AMAZON_CA_ENDPOINT=<url> \
                     AMAZON_CA_ACCESS_KEY=<key> \
                     AMAZON_CA_PARTNER_TAG=<tag>

# Walmart.ca (negotiated affiliate or supplier feed)
supabase secrets set WALMART_CA_ENDPOINT=<url> WALMART_CA_API_KEY=<key>

# Google Shopping (licensed search-data provider)
supabase secrets set GOOGLE_SHOPPING_ENDPOINT=<url> GOOGLE_SHOPPING_API_KEY=<key>
```

Each unconfigured source returns `501 not_configured` and the UI says so by
name — "Walmart.ca — not set up on this build" — rather than that source
silently vanishing. The baseline forms from whichever sources _did_ answer.

BorderWorth **never scrapes**: there is no HTML fetching or parsing anywhere in
the codebase. Manual Canadian price entry always remains available and always
overrides every source.

**Commercial barcode database.** Open Food Facts (keyless, no configuration) covers
packaged food and personal care. For electronics and apparel, add a commercial provider:

```bash
supabase secrets set BARCODE_PROVIDER=<name> \
                     BARCODE_PROVIDER_API_KEY=<key> \
                     BARCODE_PROVIDER_ENDPOINT=<url>
```

**U.S. sales tax.** Built-in state tables always work but are labelled _approximate_
outside the hand-verified ZIPs. For exact local rates:

```bash
supabase secrets set US_TAX_PROVIDER=taxjar US_TAX_PROVIDER_API_KEY=<key>
```

See [docs/PROVIDERS.md](docs/PROVIDERS.md) for the full interface contracts.

---

## Testing

```bash
npm test              # everything (262 engine + 16 component)
npm run test:unit     # Vitest — pure engine and providers
npm run test:mobile   # Jest + React Native Testing Library
npm run typecheck     # tsc across packages and the app
npm run lint          # ESLint
npm run format:check  # Prettier
npm run verify        # format + lint + typecheck + test
```

The engine tests pin every legal boundary: 23h59m vs exactly 24h, C$199.99 / C$200.00 /
C$200.01, C$799.99 / C$800.00 / C$800.01, FX markup at 0/2.5/5%, QST at 9.975%, HST/PST
provinces, rounding to cents, and that one item cannot be split across two travellers.

---

## Repository structure

```
apps/mobile/                   Expo React Native app (SDK 57, Expo Router)
  src/app/                     File-based routes
  src/components/              UI primitives + domain components
  src/state/                   Zustand stores with AsyncStorage/SecureStore
  src/i18n/                    en-CA + fr-CA translations
  src/theme/                   Design tokens, light/dark
  tests/                       Component tests

packages/
  config/                      Product name, thresholds, limits — ONE place to rebrand
  shared/                      Money (integer minor units), Zod schemas, domain types
  calculation-engine/          Pure rules: FX, tax, exemption, customs, verdict, trip
    src/rules/                 Versioned rule tables with source + verification date
    tests/                     ~200 boundary tests
  providers/                   Provider interfaces + BoC/OFF/mock/manual implementations

supabase/
  migrations/                  Full schema, RLS, rate limiting
  functions/                   Edge functions (OpenAI proxy, caches)

docs/                          Architecture, calculation rules, providers, deployment
```

---

## Known limitations

Stated plainly, because a border-cost estimator that overstates its confidence is worse
than useless.

**Rule verification is indirect.** The CBSA, CRA and Bank of Canada domains return HTTP
403 through this build environment's network policy, so the rule tables were verified via
search results _citing_ those official pages rather than by reading them directly. Every
rule table records `verificationMethod: 'search_summary'`, and the app shows a warning in
Settings. **Re-verify against the primary sources before any production release.**

**Duty is genuinely uncertain.** A shopper cannot determine a product's tariff
classification from a shelf. When origin is unknown the engine reports a _range_ (0% to
the category MFN high) and drops confidence below the BUY threshold. It will never assert
a precise duty rate it cannot justify.

**Surtaxes are flagged, not calculated.** Steel, aluminium and automotive special measures
change frequently. Affected categories carry a "verify current rules" warning rather than
a guessed number.

**Sales tax outside verified ZIPs is a state average.** Only a handful of Vermont and New
York ZIP codes are resolved exactly. Everything else is explicitly badged _Approximate_.

**No Canadian price search without credentials.** There is no scraping fallback. Manual
entry is the supported path.

**Open Food Facts is crowd-sourced.** Good for packaged food, largely blind to electronics
and apparel, and occasionally wrong. Results are always `approximate` and always editable.

**Country of origin is rarely available automatically.** Neither barcode databases nor
shelf labels usually state it, so most items land in the unknown-origin (MAYBE) path.
Entering it manually materially improves the answer.

**Regulated categories are refused, not estimated.** Alcohol, tobacco, cannabis, weapons,
ammunition, medication, controlled substances, gambling products and vehicles produce no
verdict at all.

**Trips in progress use "now" as the return time.** Until a return is recorded, the
exemption reflects hours elapsed so far — conservative, never crediting an unearned tier.

**Receipt OCR is basic.** It extracts a plausible structure and requires line-by-line
confirmation. It does not reconcile totals or auto-match to basket items.

**No authentication or sync.** Everything is local to the device. The schema and RLS are
in place for it; the flows are not built.

**Detox/Maestro are not configured.** Critical flows are covered by component tests and a
Playwright pass over the web build instead. Adding Maestro is a next step, not a claim.

---

## Legal disclaimer

BorderWorth provides **estimates** to help with shopping decisions. It is **not** legal
advice, customs advice, or a customs ruling, and its calculations are **not binding**.

- A border services officer makes the final determination of what you owe.
- Duty depends on tariff classification and country of manufacture, which BorderWorth
  cannot determine with certainty.
- Rates, exemptions and trade measures change. Verify against official CBSA and CRA
  sources before relying on any figure.
- Alcohol, tobacco, cannabis, weapons, ammunition, medication, controlled substances,
  gambling products and vehicles are out of scope. Consult the official rules.
- BorderWorth is not affiliated with the CBSA, the CRA, the Bank of Canada, or any
  retailer named in its demo data.

Official sources: [CBSA — I Declare](https://www.cbsa-asfc.gc.ca/travel-voyage/declare-eng.html) ·
[Memorandum D2-3-1](https://www.cbsa-asfc.gc.ca/publications/dm-md/d2/d2-3-1-eng.html) ·
[CRA GST/HST rates](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate.html)

## License

MIT — see [LICENSE](LICENSE).

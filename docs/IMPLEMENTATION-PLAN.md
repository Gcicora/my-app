# BorderWorth — Implementation Plan

Status: implemented. This document is the plan that was written before the code and
kept up to date as decisions changed. Deviations from the original plan are recorded
in the "Decisions and deviations" section.

## 1. Goal

A runnable Expo React Native MVP that lets a Canadian resident standing in a U.S. store
answer one question in under ten seconds: **is this worth buying?**

The answer requires five estimates chained together:

```
U.S. shelf price
  → + U.S. state/local sales tax        (US sales-tax engine)
  → × effective USD/CAD rate            (FX engine: BoC reference rate + card markup)
  → + Canadian border charges           (exemption engine + customs/duty engine)
  → compared against Canadian price     (Canada price provider + Canadian tax engine)
  → verdict BUY / MAYBE / SKIP          (verdict engine)
```

Everything above the verdict line is a _pure function_. That is the central design
decision: the entire chain lives in `packages/calculation-engine` with zero I/O, zero
React and zero string formatting, so it can be exhaustively unit-tested at every rule
boundary and reused unchanged by the app, the tests and (later) the backend.

## 2. Architecture at a glance

| Layer               | Package                           | Responsibility                                            | I/O? |
| ------------------- | --------------------------------- | --------------------------------------------------------- | ---- |
| Branding + tunables | `@borderworth/config`             | Product name, verdict thresholds, defaults, feature flags | No   |
| Types + money       | `@borderworth/shared`             | Zod schemas, domain types, integer-minor-unit money       | No   |
| Rules               | `@borderworth/calculation-engine` | FX, US tax, CA tax, exemption, customs, verdict, trip     | No   |
| Data access         | `@borderworth/providers`          | Provider interfaces + BoC/OFF/mock/manual implementations | Yes  |
| UI                  | `apps/mobile`                     | Expo Router screens, stores, i18n, theme                  | Yes  |
| Secrets             | `supabase/functions`              | OpenAI vision, keyed provider proxies, caching            | Yes  |

Dependency direction is strictly one-way: `mobile → providers → calculation-engine → shared → config`.
Nothing in the engine imports from providers or the app.

## 3. Risks identified up front, and the mitigation chosen

| #   | Risk                                                                                                                                                                                             | Mitigation implemented                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | **Border rules are legal facts that change.** Hardcoding them in the UI makes them unauditable and unupdatable.                                                                                  | All rules live in versioned rule sets (`packages/calculation-engine/src/rules/`) carrying `ruleVersionId`, `source`, `lastVerifiedAt`. Every result carries the `ruleVersionId` that produced it.                        |
| R2  | **Duty depends on tariff classification and origin**, which a shopper cannot determine from a shelf. Asserting one rate would be false precision.                                                | Customs engine returns a **low/high range** whenever origin or classification is unknown, plus explicit `assumptions[]`. Unknown origin never produces a confident BUY.                                                  |
| R3  | **No API credentials are available** for OpenAI, TaxJar/Avalara, shopping search or commercial UPC databases.                                                                                    | Every external dependency sits behind an interface with three implementations: real (where keyless and legitimate), mock/demo, and manual. `DEMO_MODE=true` is the default. Manual paths are first-class, not fallbacks. |
| R4  | **Floating-point money errors** compound across five chained steps.                                                                                                                              | Integer minor units throughout, with `BigInt` intermediates for rate multiplication and explicit half-up rounding at each monetary step. No `number` arithmetic on totals.                                               |
| R5  | **In-store connectivity is unreliable.**                                                                                                                                                         | The engine is pure and runs offline. FX snapshots, sales-tax estimates and product lookups are cached and persisted; staleness is surfaced in the UI, never hidden.                                                      |
| R6  | **The 24-hour C$200 exemption is a cliff, not a threshold** — exceeding it removes the exemption entirely. Modelling it as "tax the excess" would be materially wrong and would understate cost. | Modelled as a cliff, with a dedicated warning when a pending purchase would trigger it, and dedicated boundary tests at C$199.99 / C$200.00 / C$200.01.                                                                  |
| R7  | **Regulated goods** (alcohol, tobacco, cannabis, weapons, medication…) carry legal consequences.                                                                                                 | Hard-blocked by category before any calculation runs. The app refuses to produce a verdict and shows the required message.                                                                                               |
| R8  | Scraping retailers would violate terms of service.                                                                                                                                               | No scraping. Canadian prices come from manual entry, demo data, or an opt-in credentialed shopping API adapter.                                                                                                          |
| R9  | Expo SDK 57 + React 19 + a workspace monorepo can break Metro resolution.                                                                                                                        | Source-only workspace packages (`main: src/index.ts`), explicit Metro `watchFolders` + `nodeModulesPaths`, verified by an actual web export and a running dev server.                                                    |

## 4. Build order (executed in this sequence)

1. Inspect repo, pin Expo SDK 57 versions from the official template.
2. Scaffold npm-workspaces monorepo; source-only packages, no build step.
3. `config` → `shared` (money, Zod schemas, domain types).
4. `calculation-engine`: rules data → money/fx → US tax → CA tax → exemption → customs → verdict → item → trip.
5. Boundary tests for every rule edge **before** wiring the UI.
6. `providers`: interfaces first, then BoC / Open Food Facts / mock / manual implementations.
7. Persistence (AsyncStorage-backed Zustand) and the trip basket.
8. Mobile screens: Scan → Result → Trip → History → Settings.
9. Manual entry, then barcode, then photo extraction.
10. Supabase migrations + edge functions.
11. Offline handling, i18n (en-CA/fr-CA), accessibility.
12. Format, lint, typecheck, test, run, fix.
13. Documentation with real commands and honest limitations.

## 5. Decisions and deviations

- **Monorepo: yes.** Justified because the calculation engine is consumed by the app, by
  ~200 unit tests, and by the demo scenarios, and because the Zod schemas are shared between
  the mobile client and the Supabase edge functions. Packages are source-only (no `dist`,
  no build step, no watch mode) specifically to avoid the usual monorepo tax.
- **Money: integer minor units, hand-rolled.** Rejected `dinero.js`/`big.js` to keep the engine
  dependency-free and trivially portable into a Deno edge function. Rate multiplication uses
  `BigInt` intermediates so a C$1,000,000 amount times a nano-scaled rate cannot lose precision.
- **Vitest for packages, Jest for the app.** Vitest runs the pure engine in ~1s with no Babel
  config; `jest-expo` is required for React Native component tests. Two runners is the cheaper
  trade than forcing either tool to do the other's job.
- **Rule verification: web search, not direct fetch.** This build environment's network policy
  returns HTTP 403 for `cbsa-asfc.gc.ca`, `canada.ca` and `bankofcanada.ca`, so the CBSA and CRA
  pages could not be fetched directly. Rates and thresholds were verified through search results
  citing those official pages. Every rule table records its source and a `lastVerifiedAt` date,
  and `docs/CALCULATION-RULES.md` states this limitation explicitly. Re-verification against the
  primary sources is required before any production release.
- **7-day exemption: conservative.** Supported at C$800 with the accompanied/unaccompanied
  distinction surfaced as guidance only. The engine does not attempt to optimise unaccompanied
  declarations.
- **No exemption pooling.** Enforced structurally: an item is assigned to exactly one traveller,
  and a single item whose value exceeds one traveller's exemption is flagged rather than split.

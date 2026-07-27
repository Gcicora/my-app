# Architecture

## The central decision

The entire cost chain — U.S. tax, FX, exemption, duty, Canadian tax, verdict — is a
**pure function**. No I/O, no React, no string formatting, no clock reads that are not
injected.

That is what makes the rest of the system tractable:

- ~250 boundary tests can pin every legal edge without mocking anything.
- The engine runs offline, which is a product requirement, not an optimisation.
- The same code can move into a Deno edge function unchanged if server-side calculation
  is ever needed.
- A wrong number can be traced to one rule table, not to a component.

Everything impure lives behind a provider interface with three implementations: real,
mock, and manual.

## Dependency direction

Strictly one-way. Nothing in the engine imports from providers or the app.

```
apps/mobile  →  providers  →  calculation-engine  →  shared  →  config
                    │                                   ↑
                    └───────────────────────────────────┘
```

## Layers

| Layer               | Package                           | Responsibility                                        | I/O |
| ------------------- | --------------------------------- | ----------------------------------------------------- | --- |
| Branding + tunables | `@borderworth/config`             | Product name, thresholds, limits, env contract        | No  |
| Types + money       | `@borderworth/shared`             | Zod schemas, domain types, integer-minor-unit money   | No  |
| Rules               | `@borderworth/calculation-engine` | FX, US tax, CA tax, exemption, customs, verdict, trip | No  |
| Data access         | `@borderworth/providers`          | Provider interfaces + implementations                 | Yes |
| UI                  | `apps/mobile`                     | Expo Router screens, stores, i18n, theme              | Yes |
| Secrets             | `supabase/functions`              | OpenAI proxy, keyed provider proxies, caching         | Yes |

## Monorepo

npm workspaces, justified by three real needs:

1. The engine is consumed by the app, ~250 tests, and the demo scenarios.
2. Zod schemas are shared between the mobile client and the Supabase edge functions.
3. Rule tables must be versioned independently of the UI.

Packages are **source-only** — `main: src/index.ts`, no `dist`, no build step, no watch
task. Metro transpiles the TypeScript directly. This removes the usual monorepo tax; the
only configuration it costs is Metro's `watchFolders` and `nodeModulesPaths`.

## Money

Integer minor units (cents) everywhere, with `BigInt` intermediates for rate
multiplication and a single half-away-from-zero rounding step per monetary operation.

Rejected `dinero.js` and `big.js` to keep the engine dependency-free: code that computes
money and legal exposure should not be reachable by a supply-chain compromise.

Rates are integer nano-units, so 9.975% is exactly `99_750_000`.

## Provider result contract

Every provider returns exactly one of five outcomes:

```ts
type ProviderResult<T> =
  | { status: 'ok'; value: T; confidence; meta }
  | { status: 'approximate'; value: T; confidence; warnings; meta }
  | { status: 'manual_required'; reason; meta }
  | { status: 'retryable_error'; reason; retryAfterMs?; meta }
  | { status: 'unsupported'; reason; meta };
```

There is no `T | null`. A caller cannot accidentally treat an approximation as exact, or a
failure as an empty result, because the variants are structurally different and the
discriminant must be handled. This is the single most important piece of the error-handling
design — every "silent fallback" bug this app could have is prevented by the type.

`manual_required` is a **normal outcome**, not an error: the UI renders an input, not a
toast.

## Two-pass trip calculation

An item's border cost depends on remaining exemption, which depends on every other item in
the basket. So:

- **Pass 1** — value every item in CAD, hand the whole basket to the exemption engine.
- **Pass 2** — with each traveller's exempt/dutiable split known, allocate it across their
  items (descending value, ties by id) and compute each item's full result.

The basket is recalculated from scratch on every change. That is deliberate: the C$200
cliff means adding item N can retroactively make items 1..N-1 dutiable, which no
incremental update could model correctly.

## State

| Store              | Contents                            | Persistence                |
| ------------------ | ----------------------------------- | -------------------------- |
| `settings-store`   | Preferences, thresholds, demo mode  | AsyncStorage + SecureStore |
| `trip-store`       | Trips, basket, history, FX snapshot | AsyncStorage               |
| `extraction-store` | Pending vision extraction           | **In memory only**         |

The extraction store is never persisted on purpose: an extraction is an unconfirmed
proposal, and writing it to disk would risk it being treated as fact later.

## Offline

The engine is pure, so every calculation works offline. Providers check connectivity and
skip network paths entirely rather than timing out. FX snapshots and barcode results are
cached with explicit staleness reporting — a cached rate is shown as
`approximate` + "using a saved rate from [date]", never as if it were live.

## Security boundary

The client holds no secrets. Every keyed provider is proxied through a Supabase Edge
Function. `npm run check:secrets` fails the build if a server-only variable is _read_ from
client code, distinguishing a read from a mention so documentation and redaction tests do
not trip it.

## Testing

| Layer              | Runner      | Count |
| ------------------ | ----------- | ----- |
| Engine + providers | Vitest      | 262   |
| Components         | Jest + RNTL | 16    |

Two runners because Vitest runs the pure engine in ~1s with no Babel config, while
`jest-expo` is required for React Native component tests. Forcing either tool to do the
other's job costs more than maintaining both configs.

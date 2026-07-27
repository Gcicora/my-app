# AGENTS.md

Guidance for AI agents and humans working in this repository.

## What this app is

BorderWorth tells a Canadian shopper standing in a U.S. store whether an item is worth
buying, accounting for U.S. sales tax, FX with card markup, the Canadian personal
exemption, duty, and Canadian sales tax.

It produces **estimates about money and legal exposure**. That shapes every rule below.

## Non-negotiables

1. **Never invent a number.** If a value is unknown it is `null`, or a range, or
   `manual_required`. Never a plausible default. A confidently wrong border estimate is
   worse than no estimate.

2. **No floating-point money.** Integer minor units, `BigInt` intermediates for rates, one
   explicit rounding step per operation. `packages/shared/src/money.ts` is the only place
   this logic lives.

3. **Legal rules live in versioned tables.** `packages/calculation-engine/src/rules/`.
   Never inline a rate, threshold or allowance in a component or a formula. Every table
   carries its source, `lastVerifiedAt` and `verificationMethod`.

4. **The C$200 exemption is a cliff.** Exceeding it forfeits the exemption on the _entire_
   basket, not just the excess. If you find code treating it as a threshold, that is a bug.

5. **Exemptions are per traveller and non-transferable.** `calculateForTraveller` sees only
   one traveller's items — that is the enforcement mechanism, not a convention. Do not add
   a parameter that would let it see the others.

6. **Regulated categories are refused, not estimated.** Alcohol, tobacco, cannabis,
   weapons, ammunition, medication, controlled substances, gambling, vehicles. No override
   flag exists and none should be added.

7. **No secrets in client code.** Only `EXPO_PUBLIC_*` may be read from
   `apps/mobile/src` or `packages/`. `npm run check:secrets` enforces this.

8. **No scraping.** No HTML fetching or parsing for retailer prices, ever.

9. **No user-visible strings in business logic.** The engine emits i18n keys and
   parameters; only components call `t()`.

10. **Every provider returns `ProviderResult`.** Never `T | null`, never a thrown error.
    `manual_required` is a normal outcome that renders an input, not a toast.

## Layout

```
packages/config/              Product name, thresholds — the one place to rebrand
packages/shared/              Money, Zod schemas, domain types, units, barcode, time
packages/calculation-engine/  Pure rules. Zero runtime dependencies.
packages/providers/           Provider interfaces + implementations
apps/mobile/                  Expo Router app
supabase/                     Migrations + edge functions
```

Dependency direction is one-way: `mobile → providers → calculation-engine → shared → config`.

## Commands

```bash
npm install
npm start                # Metro
npm test                 # 262 engine + 16 component tests
npm run typecheck
npm run lint
npm run check:secrets
npm run verify           # all of the above
npm run sync:edge-schemas  # after editing VISION_/RECEIPT_JSON_SCHEMA
```

## Adding a rule

1. New file: `packages/calculation-engine/src/rules/ruleset-YYYY-MM.ts`. Never edit a
   published set.
2. Record the source URL, verification date and method.
3. Register it and point `CURRENT_RULESET` at it.
4. Add a migration inserting the `rule_version` row.
5. **Add boundary tests.** A rule change without a test change is a red flag.

## Adding a screen

1. File under `apps/mobile/src/app/`; register it in `_layout.tsx` with a translated title.
2. Add keys to **both** `en.json` and `fr.json`.
3. Use the `@/components/ui` primitives — they carry the accessibility guarantees.
4. Handle loading, empty, offline and error states. All four.
5. Colour never carries meaning alone: pair it with a glyph and text.

## Testing expectations

- Rule changes need boundary tests on both sides of the boundary.
- Money changes need a rounding test.
- Provider changes need success, empty and failure cases.
- UI changes touching verdicts or warnings need a component test in both languages.

## Traps

- `getByText` will throw on legitimately duplicated copy — use `getAllByText`.
- `jest-expo` 57 requires **Jest 29**, not 30. Do not "upgrade" it.
- Expo's API is unreachable from some networks; pin module versions manually rather than
  relying on `expo install`.
- Edge functions cannot import from the npm workspace. Schemas are mirrored by
  `npm run sync:edge-schemas` and a contract test fails if they drift.
- Workspace packages are source-only. There is no build step to run.

## Honesty requirements

If you cannot verify something, say so in the code and in the docs. The rule tables
currently say `verificationMethod: 'search_summary'` because the official domains were
unreachable during development — that is the correct behaviour, not a defect to paper over.

Do not claim tests pass without running them. Do not describe a feature as working that
you have not exercised.

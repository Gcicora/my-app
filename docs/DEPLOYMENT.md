# Deployment

## What is optional

**Everything.** The app runs, demos and ships without any backend. Deploy Supabase only
when you want server-side caching, photo extraction, or keyed providers.

---

## Mobile

### Development build (needed for camera)

```bash
cd apps/mobile
npx expo prebuild                 # generates android/ and ios/
npx expo run:android              # or run:ios on macOS
```

Expo Go works for everything except native camera access.

### EAS build

```bash
npm install -g eas-cli
eas login
eas build:configure
eas build --platform android --profile preview
eas build --platform all --profile production
```

Set client variables in `eas.json` or the EAS dashboard. **Only `EXPO_PUBLIC_*` variables
may go there** — anything else would be inlined into the bundle.

### Web

```bash
cd apps/mobile
npx expo export --platform web    # outputs to dist/
```

Serve `dist/` from any static host.

---

## Supabase

### Local

```bash
npm run supabase:start
npm run supabase:reset            # migrations + rule-version seed
cp supabase/.env.example supabase/.env.local
npm run supabase:functions
```

Then point the app at it:

```bash
export EXPO_PUBLIC_SUPABASE_URL=http://localhost:54321
export EXPO_PUBLIC_SUPABASE_ANON_KEY=<printed by supabase start>
npm start
```

### Production

```bash
supabase link --project-ref <your-ref>
supabase db push

supabase functions deploy vision-extract
supabase functions deploy receipt-extract
supabase functions deploy barcode-lookup
supabase functions deploy canada-price
supabase functions deploy us-tax
supabase functions deploy exchange-rate

supabase secrets set OPENAI_API_KEY=sk-...
supabase secrets set OPENAI_VISION_MODEL=gpt-4.1-mini
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.

### Verifying

```bash
curl -X POST "$SUPABASE_URL/functions/v1/exchange-rate" \
  -H "content-type: application/json" -H "authorization: Bearer $ANON_KEY" -d '{}'
# → {"snapshot":{...},"fromCache":false}

curl -X POST "$SUPABASE_URL/functions/v1/vision-extract" \
  -H "content-type: application/json" -H "authorization: Bearer $ANON_KEY" -d '{}'
# → 501 not_configured   (expected until OPENAI_API_KEY is set)
```

A `501` is the correct, designed response for an unconfigured optional provider. The
client turns it into a manual-entry prompt.

---

## Housekeeping

Schedule periodically (pg_cron or an external scheduler):

```sql
select prune_expired_provider_cache();   -- drop stale cache rows
select prune_rate_limit_counters();      -- drop windows older than a day
```

---

## Rule updates

Rule tables carry a verification date and must be re-checked on a schedule. See
[CALCULATION-RULES.md § Rule update process](CALCULATION-RULES.md#13-rule-update-process).

**Before the first production release**, re-verify every table against the primary CBSA
and CRA sources and change `verificationMethod` from `'search_summary'` to `'direct'`.

---

## Release checklist

- [ ] `npm run verify` passes (format, lint, typecheck, secrets, tests)
- [ ] `npm run audit:deps` shows no high-severity advisories
- [ ] Rule tables re-verified; `verificationMethod` is `'direct'`
- [ ] `rule_version` row updated in the database
- [ ] No `EXPO_PUBLIC_*` variable holds a secret
- [ ] Camera and photo permission strings reviewed for both stores
- [ ] Both languages spot-checked on device
- [ ] Demo mode default confirmed for the build profile
- [ ] PRIVACY.md matches actual behaviour

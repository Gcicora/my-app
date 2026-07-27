# Security Policy

## Reporting a vulnerability

Email **support@borderworth.example** with a description, reproduction steps, and impact.
Please do not open a public issue for a security problem.

We aim to acknowledge within 3 business days and to ship a fix or mitigation for a
confirmed high-severity issue within 14 days.

---

## Threat model

BorderWorth is local-first and needs no account, which removes most of the usual attack
surface. What remains:

| Asset                     | Threat                          | Mitigation                                                                                 |
| ------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------ |
| `OPENAI_API_KEY`          | Extraction from the app bundle  | Never in the client. Only in an Edge Function, verified by an automated scanner.           |
| Provider API keys         | Same                            | Same — all keyed providers are proxied server-side.                                        |
| User photos               | Retention, leakage, GPS in EXIF | Resized and re-encoded (drops EXIF), never stored, never logged, deleted after processing. |
| Trip and purchase history | Device compromise               | Stored locally, deletable in one tap. Nothing is transmitted.                              |
| Vision endpoint           | Cost abuse                      | Rate limited, size limited, MIME allow-listed.                                             |
| Provider cache            | Poisoning                       | Server-written only; the client never writes to the shared cache.                          |

---

## Key handling

**No secret ever reaches the mobile bundle.** Only `EXPO_PUBLIC_*` variables are read from
client code. Everything else lives in Supabase function secrets.

`npm run check:secrets` enforces this and fails the build on:

1. Any read of a server-only variable (`process.env.X`, `Deno.env.get('X')`) from
   `apps/mobile/src` or `packages/`.
2. Any credential-shaped literal committed anywhere — OpenAI, AWS, Google, GitHub, Slack,
   Stripe keys, private-key blocks, or a JWT that could be a service-role key.

The scanner distinguishes a **read** from a **mention**, so documentation and redaction
tests can name these variables without tripping it.

The Supabase **anon key** is publishable by design. It grants no direct table access:
Row Level Security is enabled on every table with no permissive policies except public
read on `rule_version` and `exchange_rate_snapshot`, both of which are reference data.

---

## Request validation

Every edge function runs `guardRequest` before any work:

1. CORS preflight handling
2. Method allow-listing (POST only)
3. `content-type: application/json` required
4. Body size limit, checked both from `content-length` and after reading
5. JSON parse with a structured error, never a 500
6. Rate limiting

Image endpoints additionally validate the MIME type against
`['image/jpeg', 'image/png', 'image/webp']`, check the decoded size against a 4 MB limit,
and sanity-check the base64 encoding before touching the payload.

---

## Rate limiting

Fixed-window counters in Postgres, incremented atomically by
`increment_rate_limit(bucket_key, window_start)` — the increment and read happen in one
statement, so the check-then-act race that would let concurrent requests slip past cannot
occur.

| Endpoint          | Limit    |
| ----------------- | -------- |
| `vision-extract`  | 30/hour  |
| `receipt-extract` | 30/hour  |
| `barcode-lookup`  | 120/hour |
| `canada-price`    | 120/hour |
| `us-tax`          | 120/hour |
| `exchange-rate`   | 240/hour |

The caller identity is a SHA-256 hash of the authorization header, forwarded IP and client
info, truncated to 16 bytes. **No raw IP address or token is ever persisted.**

If the database is unreachable the limiter degrades to a per-instance in-memory window
rather than disabling itself — a database blip must not remove rate limiting entirely.

---

## Image handling

1. Client resizes to 1600 px on the longest edge and re-encodes as JPEG at quality 0.7.
   Re-encoding **strips all EXIF metadata**, including GPS coordinates.
2. `exif: false` is also passed to the picker, so location is not captured in the first
   place.
3. The image is posted as base64 over HTTPS to the edge function.
4. The function holds it in a local variable only. It is **never** written to storage.
5. It is **never** logged — logging emits field _names_ only, never values.
6. It is dropped when the request completes, on every path including failures. The client
   deletes both the original and the compressed temporary file in a `finally` block.

Photos are stored permanently only when the user explicitly saves one. The `scan` and
`receipt` tables have a nullable `stored_image_path` that stays null otherwise.

---

## Logging

`redact()` in `packages/providers/src/observability.ts` strips values whose key contains
any of: `apikey`, `authorization`, `token`, `secret`, `password`, `credential`,
`servicerole`, `anonkey`, `privatekey`, `bearer`, `cookie`, `session`, `image`,
`passphrase`, `signature`. Matching is by substring, so `OPENAI_API_KEY`,
`supabaseServiceRoleKey` and `xAuthToken` are all caught without enumerating spellings.

Strings longer than 512 characters are truncated, so an accidentally-passed payload cannot
end up in a log line. Recursion is depth-limited.

Edge functions apply the same rules via `logEdgeEvent`.

Telemetry defaults to a no-op adapter and is opt-in.

---

## Dependencies

```bash
npm run audit:deps    # npm audit --omit=dev --audit-level=high
```

Run before each release. The dependency surface is deliberately small: the calculation
engine has **zero** runtime dependencies, so the code handling money and legal rules
cannot be affected by a supply-chain compromise.

---

## Data deletion

**Settings → Delete all local data** removes every trip, basket item, scan, setting and
cached value from the device. It enumerates the `borderworth.v1` storage namespace rather
than a known-keys list, so data written by an older version is removed too, and clears
SecureStore separately.

There is no server-side account, so there is nothing else to delete.

---

## Out of scope

BorderWorth performs no authentication, stores no payment information, and processes no
financial transactions. It never scrapes retailer websites. Regulated product categories
are refused outright rather than estimated.

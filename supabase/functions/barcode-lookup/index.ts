/**
 * Barcode lookup with a shared server-side cache.
 *
 * Two jobs:
 *  1. Serve cached results, so repeat scans of the same product cost nothing and
 *     free upstream services such as Open Food Facts are not hammered.
 *  2. Proxy a keyed commercial UPC database when `BARCODE_PROVIDER_API_KEY` is
 *     configured, keeping that key off the device.
 *
 * With no commercial provider configured this still works: it caches and
 * forwards Open Food Facts, and returns 404 for a genuine miss so the client
 * falls through to its demo catalogue and then to manual entry.
 */

import { errorResponse, guardRequest, jsonResponse, logEdgeEvent } from '../_shared/http.ts';

const CACHE_TTL_HOURS = 24 * 30;
const OFF_BASE = 'https://world.openfoodfacts.org/api/v2/product';
const USER_AGENT = 'BorderWorth/0.1 (https://borderworth.example)';

interface CacheRow {
  payload: unknown;
  stored_at: string;
  provider: string;
}

Deno.serve(async (request: Request) => {
  const guard = await guardRequest(request, {
    rateLimitKey: 'barcode-lookup',
    maxRequestsPerHour: 120,
    maxBodyBytes: 4096,
  });
  if (!guard.ok) return guard.response;

  const body = guard.body as { gtin13?: unknown };
  if (typeof body.gtin13 !== 'string' || !/^\d{8,14}$/.test(body.gtin13)) {
    return errorResponse('bad_request', 'gtin13 must be 8 to 14 digits.', 400);
  }
  const gtin13 = body.gtin13.padStart(13, '0');
  const cacheKey = `barcode:${gtin13}`;

  /* --- 1. Cache --- */
  const cached = await readCache(cacheKey);
  if (cached) {
    logEdgeEvent('info', 'barcode.cache_hit', { gtin13, provider: cached.provider });
    return jsonResponse({
      product: cached.payload,
      source: cached.provider,
      fromCache: true,
      storedAt: cached.stored_at,
    });
  }

  /* --- 2. Commercial provider, when configured --- */
  const commercialKey = Deno.env.get('BARCODE_PROVIDER_API_KEY');
  const commercialName = Deno.env.get('BARCODE_PROVIDER');
  if (commercialKey && commercialName) {
    const result = await lookupCommercial(commercialName, commercialKey, gtin13);
    if (result) {
      await writeCache(cacheKey, commercialName, result);
      logEdgeEvent('info', 'barcode.commercial_hit', { gtin13, provider: commercialName });
      return jsonResponse({ product: result, source: commercialName, fromCache: false });
    }
  }

  /* --- 3. Open Food Facts (keyless) --- */
  const offResult = await lookupOpenFoodFacts(gtin13);
  if (offResult) {
    await writeCache(cacheKey, 'open-food-facts', offResult);
    logEdgeEvent('info', 'barcode.off_hit', { gtin13 });
    return jsonResponse({ product: offResult, source: 'open-food-facts', fromCache: false });
  }

  logEdgeEvent('info', 'barcode.miss', { gtin13 });
  return errorResponse('not_found', 'No product found for this barcode.', 404);
});

/* ------------------------------------------------------------------ */
/* Cache                                                               */
/* ------------------------------------------------------------------ */

function supabaseHeaders(): Record<string, string> | null {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) return null;
  return {
    'content-type': 'application/json',
    apikey: key,
    authorization: `Bearer ${key}`,
  };
}

async function readCache(cacheKey: string): Promise<CacheRow | null> {
  const url = Deno.env.get('SUPABASE_URL');
  const headers = supabaseHeaders();
  if (!url || !headers) return null;

  try {
    const response = await fetch(
      `${url}/rest/v1/provider_cache?cache_key=eq.${encodeURIComponent(cacheKey)}` +
        `&expires_at=gt.${encodeURIComponent(new Date().toISOString())}` +
        `&select=payload,stored_at,provider`,
      { headers },
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as CacheRow[];
    return rows.length > 0 ? rows[0] : null;
  } catch {
    // A cache miss is never fatal — fall through to the live lookup.
    return null;
  }
}

async function writeCache(cacheKey: string, provider: string, payload: unknown): Promise<void> {
  const url = Deno.env.get('SUPABASE_URL');
  const headers = supabaseHeaders();
  if (!url || !headers) return;

  const expiresAt = new Date(Date.now() + CACHE_TTL_HOURS * 3_600_000).toISOString();
  try {
    await fetch(`${url}/rest/v1/provider_cache`, {
      method: 'POST',
      headers: { ...headers, prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({
        cache_key: cacheKey,
        provider,
        payload,
        expires_at: expiresAt,
        stored_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Cache writes are best-effort; a failure must not fail the request.
  }
}

/* ------------------------------------------------------------------ */
/* Upstream lookups                                                    */
/* ------------------------------------------------------------------ */

async function lookupOpenFoodFacts(gtin13: string): Promise<unknown | null> {
  try {
    const response = await fetch(`${OFF_BASE}/${gtin13}.json`, {
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    });
    if (!response.ok) return null;
    const payload = await response.json();
    if (payload?.status !== 1 || !payload.product) return null;

    const p = payload.product;
    return {
      barcode: gtin13,
      name: p.product_name_en ?? p.product_name ?? null,
      brand: p.brands?.split(',')[0]?.trim() ?? null,
      model: null,
      variant: null,
      rawCategory: p.categories ?? null,
      packageSizeText: p.quantity ?? null,
      imageUrls: [p.image_front_url, p.image_url].filter(
        (u: unknown): u is string => typeof u === 'string' && u.startsWith('https://'),
      ),
      // Deliberately omitted: Open Food Facts records where a product is SOLD
      // far more reliably than where it is MADE, and only origin affects duty.
      countryOfOrigin: null,
    };
  } catch {
    return null;
  }
}

/**
 * Commercial UPC-database proxy.
 *
 * Left as a documented stub because no commercial credential was available to
 * validate a specific vendor's response shape. The request/response contract is
 * defined here; fill in the vendor's endpoint and field mapping when a key is
 * provisioned. Until then this returns null and the chain falls through, which
 * is why the app still works with `BARCODE_PROVIDER` unset.
 */
async function lookupCommercial(
  providerName: string,
  apiKey: string,
  gtin13: string,
): Promise<unknown | null> {
  const endpoint = Deno.env.get('BARCODE_PROVIDER_ENDPOINT');
  if (!endpoint) {
    logEdgeEvent('warn', 'barcode.commercial_endpoint_missing', { provider: providerName });
    return null;
  }
  try {
    const response = await fetch(`${endpoint}?upc=${encodeURIComponent(gtin13)}`, {
      headers: { accept: 'application/json', authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const item = payload?.items?.[0];
    if (!item) return null;
    return {
      barcode: gtin13,
      name: item.title ?? null,
      brand: item.brand ?? null,
      model: item.model ?? null,
      variant: null,
      rawCategory: item.category ?? null,
      packageSizeText: item.size ?? null,
      imageUrls: Array.isArray(item.images) ? item.images.slice(0, 3) : [],
      countryOfOrigin: item.country_of_origin ?? null,
    };
  } catch {
    return null;
  }
}

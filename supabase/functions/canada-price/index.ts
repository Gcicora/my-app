/**
 * Canadian price search — per-source proxy.
 *
 * The client asks for one named source at a time (`{ source: 'amazon-ca' }`) and
 * fans out in parallel itself, so a slow source never blocks a fast one and each
 * source's outcome is reported individually.
 *
 * ⚠️  ACCESS REALITY — verified 2026-07-27. None of the retail sources are open
 * data, and this function will not pretend otherwise:
 *
 *  - **Amazon.ca** — Creators API (PA-API 5.0 retired 2026-05-15). Requires an
 *    Amazon Associates account for the **CA marketplace specifically**, plus 10
 *    qualified sales in the trailing 30 days to retain access.
 *  - **Walmart.ca** — there is **no public product API**. walmart.io affiliate
 *    APIs serve walmart.com (US) only; developer.walmart.com's CA Marketplace
 *    APIs are seller-facing. Requires a negotiated affiliate or supplier feed.
 *  - **Google Shopping** — Google publishes **no** Shopping search API. The
 *    Merchant API (ex-Content API, retiring 2026-08) covers a merchant's own
 *    listings and explicitly cannot read competitor pricing. Requires a licensed
 *    search-data provider.
 *
 * A source with no credential returns **501 `not_configured`**, naming the
 * source. That is a designed outcome, not a failure: the client turns it into
 * "Walmart.ca — not set up on this build" and the baseline simply forms from
 * whichever sources did answer.
 *
 * There is NO scraping here and no HTML parsing of any kind.
 */

import { errorResponse, guardRequest, jsonResponse, logEdgeEvent } from '../_shared/http.ts';

/** The response contract every source maps onto. Documented in docs/PROVIDERS.md. */
interface NormalizedOffer {
  retailer: string;
  title: string;
  priceCad: number;
  shippingCad: number | null;
  availability: 'in_stock' | 'out_of_stock' | 'unknown';
  url: string | null;
  gtin: string | null;
  packageSize: string | null;
  retrievedAt: string;
}

interface SearchBody {
  source?: string;
  barcode?: string | null;
  brand?: string | null;
  productName?: string;
  model?: string | null;
  provinceCode?: string;
  maxResults?: number;
}

const SUPPORTED_SOURCES = ['amazon-ca', 'walmart-ca', 'google-shopping'] as const;
type SupportedSource = (typeof SUPPORTED_SOURCES)[number];

/** Cache TTL. Canadian retail prices move slowly; an hour is plenty fresh. */
const CACHE_TTL_HOURS = 1;

Deno.serve(async (request: Request) => {
  const guard = await guardRequest(request, {
    rateLimitKey: 'canada-price',
    maxRequestsPerHour: 120,
    maxBodyBytes: 8192,
  });
  if (!guard.ok) return guard.response;

  const body = guard.body as SearchBody;

  if (typeof body.productName !== 'string' || body.productName.trim() === '') {
    return errorResponse('bad_request', 'productName is required.', 400);
  }

  // Legacy single-vendor mode: no `source` field means the generic aggregate
  // provider, kept for operators with one combined feed.
  const source = (body.source ?? 'generic') as SupportedSource | 'generic';
  if (source !== 'generic' && !SUPPORTED_SOURCES.includes(source as SupportedSource)) {
    return errorResponse('bad_request', `Unknown source: ${source}`, 400);
  }

  const maxResults = Math.min(Math.max(Number(body.maxResults ?? 5), 1), 10);
  const startedAt = Date.now();

  /* --- Cache --- */
  const cacheKey = buildCacheKey(source, body);
  const cached = await readCache(cacheKey);
  if (cached) {
    logEdgeEvent('info', 'canadaPrice.cache_hit', { source, offerCount: cached.length });
    return jsonResponse({ offers: cached.slice(0, maxResults), source, fromCache: true });
  }

  /* --- Dispatch --- */
  try {
    const outcome = await dispatch(source, body, maxResults);
    const latencyMs = Date.now() - startedAt;

    if (outcome.kind === 'not_configured') {
      logEdgeEvent('info', 'canadaPrice.not_configured', { source });
      return errorResponse('not_configured', outcome.message, 501, { source });
    }
    if (outcome.kind === 'upstream_error') {
      logEdgeEvent('error', 'canadaPrice.upstream_error', {
        source,
        status: outcome.status,
        latencyMs,
      });
      return errorResponse('upstream_error', 'Price search failed for this source.', 502, {
        source,
      });
    }

    if (outcome.offers.length > 0) {
      await writeCache(cacheKey, source, outcome.offers);
    }
    logEdgeEvent('info', 'canadaPrice.success', {
      source,
      offerCount: outcome.offers.length,
      latencyMs,
    });
    return jsonResponse({ offers: outcome.offers, source, fromCache: false, latencyMs });
  } catch (error) {
    logEdgeEvent('error', 'canadaPrice.exception', {
      source,
      message: error instanceof Error ? error.message : 'unknown',
    });
    return errorResponse('upstream_error', 'Price search failed.', 502, { source });
  }
});

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

type DispatchOutcome =
  | { kind: 'ok'; offers: NormalizedOffer[] }
  | { kind: 'not_configured'; message: string }
  | { kind: 'upstream_error'; status: number };

function dispatch(
  source: SupportedSource | 'generic',
  body: SearchBody,
  maxResults: number,
): Promise<DispatchOutcome> {
  switch (source) {
    case 'amazon-ca':
      return searchAmazonCa(body, maxResults);
    case 'walmart-ca':
      return searchWalmartCa(body, maxResults);
    case 'google-shopping':
      return searchGoogleShopping(body, maxResults);
    default:
      return searchGenericVendor(body, maxResults);
  }
}

function query(body: SearchBody): string {
  return [body.brand, body.productName, body.model].filter(Boolean).join(' ').trim();
}

/* ------------------------------------------------------------------ */
/* Amazon.ca — Creators API / PA-API successor                         */
/* ------------------------------------------------------------------ */

/**
 * Amazon.ca product search.
 *
 * The operator supplies `AMAZON_CA_ENDPOINT` pointing at their Creators API
 * integration (or a thin signing shim, since Amazon's API requires SigV4
 * request signing that is impractical to inline here). The credential and the
 * partner tag never leave this function.
 */
async function searchAmazonCa(body: SearchBody, maxResults: number): Promise<DispatchOutcome> {
  const endpoint = Deno.env.get('AMAZON_CA_ENDPOINT');
  const accessKey = Deno.env.get('AMAZON_CA_ACCESS_KEY');
  const partnerTag = Deno.env.get('AMAZON_CA_PARTNER_TAG');

  if (!endpoint || !accessKey || !partnerTag) {
    return {
      kind: 'not_configured',
      message:
        'Amazon.ca is not configured. It requires an Amazon Associates account for the ' +
        'Canadian marketplace plus ongoing qualifying sales; see docs/PROVIDERS.md.',
    };
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${accessKey}` },
    body: JSON.stringify({
      Marketplace: 'www.amazon.ca',
      PartnerTag: partnerTag,
      PartnerType: 'Associates',
      Keywords: query(body),
      // A barcode search is far more reliable than keywords when we have one.
      ...(body.barcode ? { ExternalIds: [body.barcode] } : {}),
      ItemCount: maxResults,
      Resources: ['ItemInfo.Title', 'Offers.Listings.Price', 'ItemInfo.ExternalIds'],
    }),
  });

  if (!response.ok) return { kind: 'upstream_error', status: response.status };

  const payload = await response.json();
  const items = Array.isArray(payload?.SearchResult?.Items) ? payload.SearchResult.Items : [];

  const offers = items.flatMap((item: Record<string, unknown>) => {
    const listing = (item as { Offers?: { Listings?: Array<Record<string, unknown>> } })?.Offers
      ?.Listings?.[0];
    const amount = listing?.Price as { Amount?: number; Currency?: string } | undefined;
    // Amazon.ca quotes CAD, but guard anyway — a currency mix-up here would
    // silently corrupt every baseline this source contributes to.
    if (!amount || typeof amount.Amount !== 'number' || (amount.Currency ?? 'CAD') !== 'CAD') {
      return [];
    }
    const title = (item as { ItemInfo?: { Title?: { DisplayValue?: string } } })?.ItemInfo
      ?.Title?.DisplayValue;
    if (typeof title !== 'string') return [];

    const eans = (
      item as { ItemInfo?: { ExternalIds?: { EANs?: { DisplayValues?: string[] } } } }
    )?.ItemInfo?.ExternalIds?.EANs?.DisplayValues;

    return [
      {
        retailer: 'Amazon.ca',
        title,
        priceCad: amount.Amount,
        shippingCad: null,
        availability: 'unknown' as const,
        url: typeof item.DetailPageURL === 'string' ? item.DetailPageURL : null,
        gtin: Array.isArray(eans) && eans.length > 0 ? eans[0] : (body.barcode ?? null),
        packageSize: null,
        retrievedAt: new Date().toISOString(),
      },
    ];
  });

  return { kind: 'ok', offers: offers.slice(0, maxResults) };
}

/* ------------------------------------------------------------------ */
/* Walmart.ca — negotiated feed                                        */
/* ------------------------------------------------------------------ */

/**
 * Walmart.ca product search.
 *
 * There is no public Walmart.ca product API, so this expects the operator to
 * point `WALMART_CA_ENDPOINT` at whatever feed they have licensed — an Impact
 * affiliate integration, a supplier feed, or a data partner. The mapping below
 * targets the common `{ items: [{ name, salePrice, upc, ... }] }` shape and
 * should be adjusted to match the actual feed.
 */
async function searchWalmartCa(body: SearchBody, maxResults: number): Promise<DispatchOutcome> {
  const endpoint = Deno.env.get('WALMART_CA_ENDPOINT');
  const apiKey = Deno.env.get('WALMART_CA_API_KEY');

  if (!endpoint || !apiKey) {
    return {
      kind: 'not_configured',
      message:
        'Walmart.ca is not configured. Walmart.ca has no public product API; this requires ' +
        'a negotiated affiliate or supplier feed. See docs/PROVIDERS.md.',
    };
  }

  const url = new URL(endpoint);
  url.searchParams.set('query', query(body));
  if (body.barcode) url.searchParams.set('upc', body.barcode);
  url.searchParams.set('numItems', String(maxResults));

  const response = await fetch(url, {
    headers: { accept: 'application/json', authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) return { kind: 'upstream_error', status: response.status };

  const payload = await response.json();
  const items = Array.isArray(payload?.items) ? payload.items : [];

  const offers = items.flatMap((item: Record<string, unknown>) => {
    const price = typeof item.salePrice === 'number' ? item.salePrice : item.price;
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return [];
    if (typeof item.name !== 'string') return [];

    return [
      {
        retailer: 'Walmart.ca',
        title: item.name,
        priceCad: price,
        shippingCad: typeof item.shippingPrice === 'number' ? item.shippingPrice : null,
        availability:
          item.stock === 'Available'
            ? ('in_stock' as const)
            : item.stock === 'Not available'
              ? ('out_of_stock' as const)
              : ('unknown' as const),
        url: typeof item.productUrl === 'string' ? item.productUrl : null,
        gtin: typeof item.upc === 'string' ? item.upc : (body.barcode ?? null),
        packageSize: typeof item.size === 'string' ? item.size : null,
        retrievedAt: new Date().toISOString(),
      },
    ];
  });

  return { kind: 'ok', offers: offers.slice(0, maxResults) };
}

/* ------------------------------------------------------------------ */
/* Google Shopping — licensed SERP provider                            */
/* ------------------------------------------------------------------ */

/**
 * Google Shopping results via a licensed search-data provider.
 *
 * Google offers no Shopping search API, so `GOOGLE_SHOPPING_ENDPOINT` must
 * point at a provider the operator is licensed to use. BorderWorth never
 * fetches google.ca directly and never parses Google's HTML.
 *
 * Results are `aggregator` trust: they are second-hand reports of someone
 * else's listing, and several of them count as ONE source for corroboration.
 */
async function searchGoogleShopping(
  body: SearchBody,
  maxResults: number,
): Promise<DispatchOutcome> {
  const endpoint = Deno.env.get('GOOGLE_SHOPPING_ENDPOINT');
  const apiKey = Deno.env.get('GOOGLE_SHOPPING_API_KEY');

  if (!endpoint || !apiKey) {
    return {
      kind: 'not_configured',
      message:
        'Google Shopping is not configured. Google publishes no Shopping search API; this ' +
        'requires a licensed search-data provider. See docs/PROVIDERS.md.',
    };
  }

  const url = new URL(endpoint);
  url.searchParams.set('q', query(body));
  url.searchParams.set('engine', 'google_shopping');
  // Canadian results in Canadian dollars, or the comparison is meaningless.
  url.searchParams.set('gl', 'ca');
  url.searchParams.set('hl', 'en');
  url.searchParams.set('num', String(maxResults));
  url.searchParams.set('api_key', apiKey);

  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) return { kind: 'upstream_error', status: response.status };

  const payload = await response.json();
  const results = Array.isArray(payload?.shopping_results) ? payload.shopping_results : [];

  const offers = results.flatMap((entry: Record<string, unknown>) => {
    const price = extractPrice(entry.extracted_price ?? entry.price);
    if (price === null) return [];
    if (typeof entry.title !== 'string') return [];
    const merchant =
      typeof entry.source === 'string'
        ? entry.source
        : typeof entry.merchant === 'string'
          ? entry.merchant
          : null;
    if (!merchant) return [];

    return [
      {
        retailer: merchant,
        title: entry.title,
        priceCad: price,
        shippingCad: extractPrice(entry.extracted_shipping ?? entry.shipping),
        availability: 'unknown' as const,
        url: typeof entry.link === 'string' ? entry.link : null,
        gtin: body.barcode ?? null,
        packageSize: null,
        retrievedAt: new Date().toISOString(),
      },
    ];
  });

  return { kind: 'ok', offers: offers.slice(0, maxResults) };
}

/** Accepts a number, or a string like "CA$64.99" / "$64.99". */
function extractPrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value !== 'string') return null;
  const match = /(\d+(?:[.,]\d{1,2})?)/.exec(value.replace(/\s/g, ''));
  if (!match) return null;
  const parsed = Number(match[1].replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/* ------------------------------------------------------------------ */
/* Generic single-vendor mode                                          */
/* ------------------------------------------------------------------ */

async function searchGenericVendor(
  body: SearchBody,
  maxResults: number,
): Promise<DispatchOutcome> {
  const providerName = Deno.env.get('CANADA_PRICE_PROVIDER');
  const apiKey = Deno.env.get('CANADA_PRICE_PROVIDER_API_KEY');
  const endpoint = Deno.env.get('CANADA_PRICE_PROVIDER_ENDPOINT');

  if (!providerName || !apiKey || !endpoint) {
    return {
      kind: 'not_configured',
      message: 'Canadian price search is not configured. Enter a Canadian price manually.',
    };
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      query: query(body),
      gtin: body.barcode ?? undefined,
      country: 'CA',
      currency: 'CAD',
      region: body.provinceCode ?? undefined,
      limit: maxResults,
    }),
  });
  if (!response.ok) return { kind: 'upstream_error', status: response.status };

  const payload = await response.json();
  const results = Array.isArray(payload?.results) ? payload.results : [];

  const offers = results.flatMap((entry: Record<string, unknown>) => {
    const price = extractPrice(entry.price);
    if (
      price === null ||
      typeof entry.title !== 'string' ||
      typeof entry.merchant !== 'string'
    ) {
      return [];
    }
    return [
      {
        retailer: entry.merchant,
        title: entry.title,
        priceCad: price,
        shippingCad: extractPrice(entry.shipping),
        availability:
          entry.availability === 'in_stock' || entry.availability === 'out_of_stock'
            ? entry.availability
            : ('unknown' as const),
        url: typeof entry.url === 'string' ? entry.url : null,
        gtin: typeof entry.gtin === 'string' ? entry.gtin : (body.barcode ?? null),
        packageSize: null,
        retrievedAt: new Date().toISOString(),
      },
    ];
  });

  return { kind: 'ok', offers: offers.slice(0, maxResults) };
}

/* ------------------------------------------------------------------ */
/* Cache                                                               */
/* ------------------------------------------------------------------ */

function buildCacheKey(source: string, body: SearchBody): string {
  // Barcode-keyed when available (stable and precise); otherwise keyed on the
  // normalized query text.
  const discriminator = body.barcode
    ? `gtin:${body.barcode}`
    : `q:${query(body).toLowerCase().replace(/\s+/g, ' ')}`;
  return `price:${source}:${discriminator}`;
}

function supabaseHeaders(): Record<string, string> | null {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) return null;
  return { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` };
}

async function readCache(cacheKey: string): Promise<NormalizedOffer[] | null> {
  const url = Deno.env.get('SUPABASE_URL');
  const headers = supabaseHeaders();
  if (!url || !headers) return null;
  try {
    const response = await fetch(
      `${url}/rest/v1/provider_cache?cache_key=eq.${encodeURIComponent(cacheKey)}` +
        `&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=payload`,
      { headers },
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{ payload: NormalizedOffer[] }>;
    return rows.length > 0 ? rows[0].payload : null;
  } catch {
    return null;
  }
}

async function writeCache(
  cacheKey: string,
  provider: string,
  offers: NormalizedOffer[],
): Promise<void> {
  const url = Deno.env.get('SUPABASE_URL');
  const headers = supabaseHeaders();
  if (!url || !headers) return;
  try {
    await fetch(`${url}/rest/v1/provider_cache`, {
      method: 'POST',
      headers: { ...headers, prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({
        cache_key: cacheKey,
        provider,
        payload: offers,
        expires_at: new Date(Date.now() + CACHE_TTL_HOURS * 3_600_000).toISOString(),
        stored_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Best-effort: a cache write failure must not fail the request.
  }
}

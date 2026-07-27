/**
 * Canadian price search proxy.
 *
 * Returns 501 `not_configured` when no shopping-search credential is present,
 * which is the default. That is not a failure state: the client turns a 501
 * into "Canadian price search is unavailable — enter a Canadian price manually",
 * which is a fully supported workflow.
 *
 * This function deliberately contains NO HTML fetching or parsing. Scraping
 * retailer sites without permission is out of scope for this product, so the
 * only supported sources are an approved shopping-search API or a retailer /
 * affiliate feed the operator is licensed to use.
 */

import { errorResponse, guardRequest, jsonResponse, logEdgeEvent } from '../_shared/http.ts';

interface SearchBody {
  barcode?: string | null;
  brand?: string | null;
  productName?: string;
  model?: string | null;
  variant?: string | null;
  provinceCode?: string;
  postalCodePrefix?: string | null;
  maxResults?: number;
}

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

  const providerName = Deno.env.get('CANADA_PRICE_PROVIDER');
  const apiKey = Deno.env.get('CANADA_PRICE_PROVIDER_API_KEY');
  const endpoint = Deno.env.get('CANADA_PRICE_PROVIDER_ENDPOINT');

  if (!providerName || !apiKey || !endpoint) {
    logEdgeEvent('info', 'canadaPrice.not_configured');
    return errorResponse(
      'not_configured',
      'Canadian price search is not configured. Enter a Canadian price manually.',
      501,
    );
  }

  const maxResults = Math.min(Math.max(Number(body.maxResults ?? 5), 1), 5);
  const startedAt = Date.now();

  try {
    // Vendor-specific request shape. Adjust the mapping below to whichever
    // shopping-search API is licensed; the response contract this function
    // returns to the client is fixed and documented in docs/PROVIDERS.md.
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query: [body.brand, body.productName, body.model].filter(Boolean).join(' '),
        gtin: body.barcode ?? undefined,
        country: 'CA',
        currency: 'CAD',
        region: body.provinceCode ?? undefined,
        limit: maxResults,
      }),
    });

    const latencyMs = Date.now() - startedAt;

    if (response.status === 429) {
      return errorResponse('rate_limited', 'The price search service is busy.', 429);
    }
    if (!response.ok) {
      logEdgeEvent('error', 'canadaPrice.upstream_error', {
        status: response.status,
        latencyMs,
      });
      return errorResponse(
        'upstream_error',
        'Canadian price search failed. Enter a Canadian price manually.',
        502,
      );
    }

    const payload = await response.json();
    const offers = mapOffers(payload, providerName).slice(0, maxResults);
    logEdgeEvent('info', 'canadaPrice.success', { latencyMs, offerCount: offers.length });
    return jsonResponse({ offers, source: providerName, latencyMs });
  } catch (error) {
    logEdgeEvent('error', 'canadaPrice.exception', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return errorResponse('upstream_error', 'Canadian price search failed.', 502);
  }
});

/**
 * Maps a vendor payload onto BorderWorth's RetailOfferData contract.
 *
 * Match tier is deliberately left at `similar_only` here: ranking is the
 * calculation engine's job (`rankOffers`), which normalizes package sizes and
 * scores the match. A provider must never assert its own match quality.
 */
function mapOffers(payload: unknown, source: string): unknown[] {
  const raw = (payload as { results?: unknown[] })?.results;
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry) => {
    const item = entry as Record<string, unknown>;
    const priceMajor = Number(item.price);
    if (!Number.isFinite(priceMajor) || priceMajor < 0) return [];
    const title = typeof item.title === 'string' ? item.title : null;
    const retailer = typeof item.merchant === 'string' ? item.merchant : null;
    if (!title || !retailer) return [];

    const gtin = typeof item.gtin === 'string' ? item.gtin.replace(/\D/g, '') : null;

    return [
      {
        id: crypto.randomUUID(),
        retailer,
        title,
        priceCadMinor: Math.round(priceMajor * 100),
        shippingCadMinor:
          typeof item.shipping === 'number' ? Math.round(item.shipping * 100) : null,
        availability:
          item.availability === 'in_stock' || item.availability === 'out_of_stock'
            ? item.availability
            : 'unknown',
        packageSize: null,
        url: typeof item.url === 'string' ? item.url : null,
        retrievedAt: new Date().toISOString(),
        matchTier: 'similar_only',
        matchScore: 0,
        matchExplanationKey: 'match.similar_only',
        // The engine reads the barcode back out of this field to detect an
        // exact-UPC match; see comparison.ts extractOfferBarcode.
        source: gtin ? `${source}#gtin:${gtin}` : source,
        isDemoData: false,
      },
    ];
  });
}

/**
 * Named Canadian price sources.
 *
 * ⚠️  ACCESS REALITY — verified 2026-07-27. None of the three big retail
 * sources are open data, despite being commonly described that way:
 *
 * | Source          | Real access path                                    | Open? |
 * |-----------------|-----------------------------------------------------|-------|
 * | Amazon.ca       | Creators API (PA-API 5.0 was retired 2026-05-15).   | No    |
 * |                 | Needs a CA-marketplace Associates account AND 10     |       |
 * |                 | qualified sales in the trailing 30 days.             |       |
 * | Walmart.ca      | NO public product API exists. walmart.io affiliate   | No    |
 * |                 | APIs cover walmart.com (US) only; developer.walmart  |       |
 * |                 | .com CA Marketplace is seller-facing (your own       |       |
 * |                 | items). Requires a negotiated feed.                  |       |
 * | Google Shopping | Google offers NO Shopping search API. Merchant API   | No    |
 * |                 | (ex-Content API, retiring 2026-08) is for your own   |       |
 * |                 | listings and explicitly cannot read competitor data. |       |
 * |                 | Only licensed SERP intermediaries can serve this.    |       |
 * | OFF Open Prices | prices.openfoodfacts.org, OdBL, public read, no key. | YES   |
 *
 * Every adapter here therefore:
 *  - goes through OUR edge function, so no credential reaches the bundle;
 *  - returns `unsupported` with a specific reason when not configured, so the
 *    UI can say precisely which source is unavailable and why;
 *  - tags its output with a `sourceId` and `sourceTrust` so the baseline engine
 *    can tell genuine corroboration from one pipeline reporting five times.
 *
 * There is no scraping fallback anywhere in this file. An unconfigured source
 * stays unconfigured.
 */

import {
  type ProviderResult,
  type RetailOfferData,
  type SourceTrust,
  approximate,
  manualRequired,
  meta,
  newId,
  normalizeBarcode,
  parsePackageSize,
  retryable,
  unsupported,
} from '@borderworth/shared';
import type { CanadaPriceProvider, CanadaPriceRequest } from '../types';

/* ------------------------------------------------------------------ */
/* Source registry                                                     */
/* ------------------------------------------------------------------ */

export interface PriceSourceDescriptor {
  readonly id: string;
  readonly displayName: string;
  readonly trust: SourceTrust;
  /** True only when the source needs no credential of any kind. */
  readonly isOpenData: boolean;
  /** i18n key describing what access this source actually requires. */
  readonly accessNoteKey: string;
  /** Documentation URL for the access path. */
  readonly docsUrl: string;
}

export const PRICE_SOURCES: Readonly<Record<string, PriceSourceDescriptor>> = {
  'amazon-ca': {
    id: 'amazon-ca',
    displayName: 'Amazon.ca',
    trust: 'primary_retailer',
    isOpenData: false,
    accessNoteKey: 'baseline.source.access.amazonCa',
    docsUrl: 'https://webservices.amazon.com/paapi5/documentation/',
  },
  'walmart-ca': {
    id: 'walmart-ca',
    displayName: 'Walmart.ca',
    trust: 'primary_retailer',
    isOpenData: false,
    accessNoteKey: 'baseline.source.access.walmartCa',
    docsUrl: 'https://developer.walmart.com/ca-marketplace',
  },
  'google-shopping': {
    id: 'google-shopping',
    displayName: 'Google Shopping',
    trust: 'aggregator',
    isOpenData: false,
    accessNoteKey: 'baseline.source.access.googleShopping',
    docsUrl: 'https://developers.google.com/shopping-content',
  },
  'open-prices': {
    id: 'open-prices',
    displayName: 'Open Food Facts — Open Prices',
    trust: 'community',
    isOpenData: true,
    accessNoteKey: 'baseline.source.access.openPrices',
    docsUrl: 'https://prices.openfoodfacts.org/api/docs',
  },
} as const;

export type PriceSourceId = keyof typeof PRICE_SOURCES;

/** Builds a well-formed offer from a source's raw fields. */
function buildOffer(
  sourceId: string,
  fields: {
    retailer: string;
    title: string;
    priceCadMinor: number;
    shippingCadMinor?: number | null;
    availability?: RetailOfferData['availability'];
    url?: string | null;
    gtin?: string | null;
    packageSizeText?: string | null;
    retrievedAt?: string;
  },
): RetailOfferData {
  const descriptor = PRICE_SOURCES[sourceId];
  const gtin = fields.gtin ? normalizeBarcode(fields.gtin)?.gtin13 : null;

  return {
    id: newId(),
    retailer: fields.retailer,
    title: fields.title,
    priceCadMinor: fields.priceCadMinor,
    shippingCadMinor: fields.shippingCadMinor ?? null,
    availability: fields.availability ?? 'unknown',
    packageSize: parsePackageSize(fields.packageSizeText ?? null),
    url: fields.url ?? null,
    retrievedAt: fields.retrievedAt ?? new Date().toISOString(),
    // Ranking is the engine's job — a source must never assert its own match
    // quality, because it cannot normalize package sizes.
    matchTier: 'similar_only',
    matchScore: 0,
    matchExplanationKey: 'match.similar_only',
    // The engine reads the barcode back out of this field to detect an
    // exact-UPC match; see comparison.ts extractOfferBarcode.
    source: gtin ? `${sourceId}#gtin:${gtin}` : sourceId,
    sourceId,
    sourceTrust: descriptor?.trust ?? 'aggregator',
    isDemoData: false,
  };
}

/* ------------------------------------------------------------------ */
/* Shared edge-proxy adapter                                           */
/* ------------------------------------------------------------------ */

interface ProxyOptions {
  /** Our own edge function. The vendor credential lives there, never here. */
  readonly endpoint: string;
  readonly fetchImpl?: typeof fetch;
  readonly getAuthHeader?: () => Promise<Record<string, string>>;
  readonly timeoutMs?: number;
}

interface ProxyOfferPayload {
  retailer?: string;
  title?: string;
  priceCad?: number;
  shippingCad?: number | null;
  availability?: string;
  url?: string | null;
  gtin?: string | null;
  packageSize?: string | null;
  retrievedAt?: string;
}

/**
 * Calls our edge function for one named source.
 *
 * The response contract is fixed and documented in docs/PROVIDERS.md, so the
 * vendor-specific mapping lives server-side and swapping a vendor never touches
 * the client.
 */
async function fetchFromProxy(
  sourceId: string,
  request: CanadaPriceRequest,
  options: ProxyOptions,
): Promise<ProviderResult<readonly RetailOfferData[]>> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return retryable({ code: 'canadaPrice.error.noNetworkLayer' }, meta(sourceId));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  request.signal?.addEventListener('abort', () => controller.abort(), { once: true });

  try {
    const response = await fetchImpl(options.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(options.getAuthHeader ? await options.getAuthHeader() : {}),
      },
      signal: controller.signal,
      body: JSON.stringify({
        source: sourceId,
        barcode: request.barcode ?? null,
        brand: request.brand ?? null,
        productName: request.productName,
        model: request.model ?? null,
        variant: request.variant ?? null,
        packageSize: request.packageSize ?? null,
        provinceCode: request.provinceCode,
        postalCodePrefix: request.postalCodePrefix ?? null,
        maxResults: request.maxResults ?? 5,
      }),
    });

    if (response.status === 501) {
      // Deployed but this specific source has no credential. Distinct from a
      // failure: retrying will not help, and the UI should say which source.
      return unsupported(
        { code: 'baseline.source.notConfigured', params: { source: sourceId } },
        meta(sourceId),
      );
    }
    if (response.status === 429) {
      return retryable({ code: 'canadaPrice.error.rateLimited' }, meta(sourceId), 60_000);
    }
    if (!response.ok) {
      return retryable(
        { code: 'canadaPrice.error.httpStatus', params: { status: response.status } },
        meta(sourceId),
        5_000,
      );
    }

    const payload = (await response.json()) as { offers?: ProxyOfferPayload[] };
    const offers = (payload.offers ?? []).flatMap((entry) => {
      if (
        typeof entry.retailer !== 'string' ||
        typeof entry.title !== 'string' ||
        typeof entry.priceCad !== 'number' ||
        !Number.isFinite(entry.priceCad) ||
        entry.priceCad < 0
      ) {
        return [];
      }
      return [
        buildOffer(sourceId, {
          retailer: entry.retailer,
          title: entry.title,
          priceCadMinor: Math.round(entry.priceCad * 100),
          shippingCadMinor:
            typeof entry.shippingCad === 'number' ? Math.round(entry.shippingCad * 100) : null,
          availability:
            entry.availability === 'in_stock' || entry.availability === 'out_of_stock'
              ? entry.availability
              : 'unknown',
          url: entry.url ?? null,
          gtin: entry.gtin ?? null,
          packageSizeText: entry.packageSize ?? null,
          retrievedAt: entry.retrievedAt,
        }),
      ];
    });

    if (offers.length === 0) {
      return manualRequired(
        { code: 'canadaPrice.noResults', params: { product: request.productName } },
        meta(sourceId),
      );
    }

    return approximate(
      offers,
      0.75,
      [{ code: 'canadaPrice.warning.verifyMatch' }],
      meta(sourceId),
    );
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return retryable(
      {
        code: aborted ? 'canadaPrice.error.timeout' : 'canadaPrice.error.network',
        params: { message: error instanceof Error ? error.message : 'unknown' },
      },
      meta(sourceId),
      aborted ? 2_000 : 5_000,
    );
  } finally {
    clearTimeout(timeout);
  }
}

/* ------------------------------------------------------------------ */
/* Amazon.ca                                                           */
/* ------------------------------------------------------------------ */

/**
 * Amazon.ca via the Creators API (successor to PA-API 5.0, which was retired
 * on 2026-05-15).
 *
 * Requires an Amazon Associates account **for the CA marketplace specifically**
 * — a US Associates account does not grant CA access — plus 10 qualified sales
 * in the trailing 30 days to retain API access. This is why it cannot be
 * enabled by default and why the app must work fully without it.
 */
export function createAmazonCaProvider(options: ProxyOptions): CanadaPriceProvider {
  return {
    id: 'amazon-ca',
    search: (request) => fetchFromProxy('amazon-ca', request, options),
  };
}

/* ------------------------------------------------------------------ */
/* Walmart.ca                                                          */
/* ------------------------------------------------------------------ */

/**
 * Walmart.ca.
 *
 * ⚠️  There is **no public product API for Walmart.ca**. The walmart.io
 * affiliate APIs serve walmart.com (US) only, and developer.walmart.com's CA
 * Marketplace APIs are seller-facing — they let a seller manage their *own*
 * items, not read the catalogue.
 *
 * This adapter therefore expects the operator to supply a negotiated feed:
 * an affiliate agreement (e.g. via Impact), a supplier data feed, or a licensed
 * data partner. The edge function maps whatever that feed provides onto the
 * standard contract.
 *
 * Left enabled-but-unconfigured by default, returning `unsupported` with a
 * reason the UI displays, rather than silently pretending Walmart.ca coverage
 * exists.
 */
export function createWalmartCaProvider(options: ProxyOptions): CanadaPriceProvider {
  return {
    id: 'walmart-ca',
    search: (request) => fetchFromProxy('walmart-ca', request, options),
  };
}

/* ------------------------------------------------------------------ */
/* Google Shopping                                                     */
/* ------------------------------------------------------------------ */

/**
 * Google Shopping via a licensed SERP intermediary.
 *
 * ⚠️  Google publishes **no** Shopping search API. The Merchant API (formerly
 * Content API for Shopping, retiring 2026-08) is for merchants managing their
 * own listings and explicitly cannot read competitor pricing.
 *
 * Reading Google Shopping results therefore requires a licensed third-party
 * provider (SerpApi, SERPHouse, and similar). The operator supplies that
 * credential; BorderWorth never fetches google.ca itself.
 *
 * Trust is `aggregator`: results are second-hand reports of someone else's
 * listing, and multiple results from here are ONE source for corroboration
 * purposes.
 */
export function createGoogleShoppingProvider(options: ProxyOptions): CanadaPriceProvider {
  return {
    id: 'google-shopping',
    search: (request) => fetchFromProxy('google-shopping', request, options),
  };
}

/* ------------------------------------------------------------------ */
/* Open Food Facts — Open Prices (genuinely open data)                 */
/* ------------------------------------------------------------------ */

const OPEN_PRICES_BASE = 'https://prices.openfoodfacts.org/api/v1';

interface OpenPricesEntry {
  price?: number;
  currency?: string;
  date?: string;
  location?: { osm_name?: string; osm_address_country?: string };
  product?: {
    product_name?: string;
    code?: string;
    product_quantity?: number;
    product_quantity_unit?: string;
  };
  product_code?: string;
}

interface OpenPricesResponse {
  items?: OpenPricesEntry[];
}

export interface OpenPricesOptions {
  readonly fetchImpl?: typeof fetch;
  readonly userAgent?: string;
  readonly timeoutMs?: number;
}

/**
 * Open Food Facts **Open Prices** — the one genuinely open source here.
 *
 * Public read requires no account and no key. Data is OdBL-licensed, which
 * obliges attribution; the UI credits Open Food Facts wherever an Open Prices
 * observation contributes to a baseline.
 *
 * Coverage is food and grocery, contributed by volunteers, so results are
 * `community` trust and always `approximate`. Prices are filtered to Canada and
 * to CAD — a French price in EUR tells a Canadian shopper nothing.
 */
export function createOpenPricesProvider(options: OpenPricesOptions = {}): CanadaPriceProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const userAgent = options.userAgent ?? 'BorderWorth/0.1 (https://borderworth.example)';
  const sourceId = 'open-prices';

  return {
    id: sourceId,

    async search(request: CanadaPriceRequest) {
      // Open Prices is barcode-indexed. Without a barcode there is nothing
      // reliable to query, and a name search would return unrelated products.
      const gtin = request.barcode ? normalizeBarcode(request.barcode)?.gtin13 : null;
      if (!gtin) {
        return unsupported(
          { code: 'baseline.source.needsBarcode', params: { source: sourceId } },
          meta(sourceId),
        );
      }
      if (typeof fetchImpl !== 'function') {
        return retryable({ code: 'canadaPrice.error.noNetworkLayer' }, meta(sourceId));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);
      request.signal?.addEventListener('abort', () => controller.abort(), { once: true });

      try {
        // Strip the GTIN-13 left padding: Open Prices indexes by the barcode as
        // printed, which for a UPC-A is 12 digits.
        const code = gtin.replace(/^0+(?=\d{12})/, '');
        const url =
          `${OPEN_PRICES_BASE}/prices?product_code=${encodeURIComponent(code)}` +
          `&order_by=-date&size=25`;

        const response = await fetchImpl(url, {
          signal: controller.signal,
          headers: { accept: 'application/json', 'user-agent': userAgent },
        });

        if (response.status === 404) {
          return manualRequired(
            { code: 'canadaPrice.noResults', params: { product: request.productName } },
            meta(sourceId),
          );
        }
        if (!response.ok) {
          return retryable(
            { code: 'canadaPrice.error.httpStatus', params: { status: response.status } },
            meta(sourceId),
            5_000,
          );
        }

        const payload = (await response.json()) as OpenPricesResponse;
        const offers = (payload.items ?? []).flatMap((entry) => {
          // Only Canadian, CAD-denominated observations are meaningful here.
          if (entry.currency !== 'CAD') return [];
          const country = entry.location?.osm_address_country?.toLowerCase() ?? '';
          if (country !== '' && !country.includes('canada')) return [];
          if (
            typeof entry.price !== 'number' ||
            !Number.isFinite(entry.price) ||
            entry.price <= 0
          ) {
            return [];
          }

          const quantity = entry.product?.product_quantity;
          const unit = entry.product?.product_quantity_unit;

          return [
            buildOffer(sourceId, {
              retailer: entry.location?.osm_name ?? 'Open Prices contributor',
              title: entry.product?.product_name ?? request.productName,
              priceCadMinor: Math.round(entry.price * 100),
              // Open Prices records in-store prices, so shipping is genuinely zero
              // rather than unknown.
              shippingCadMinor: 0,
              availability: 'unknown',
              url: null,
              gtin: entry.product?.code ?? entry.product_code ?? code,
              packageSizeText: quantity && unit ? `${quantity} ${unit}` : null,
              // Preserve the observation date: the baseline engine decays stale
              // prices, and community data can be months old.
              retrievedAt: entry.date ? `${entry.date}T12:00:00.000Z` : undefined,
            }),
          ];
        });

        if (offers.length === 0) {
          return manualRequired(
            { code: 'canadaPrice.noResults', params: { product: request.productName } },
            meta(sourceId),
          );
        }

        return approximate(
          offers.slice(0, request.maxResults ?? 5),
          0.6,
          [
            {
              code: 'canadaPrice.warning.communityData',
              params: { source: 'Open Food Facts' },
            },
            { code: 'canadaPrice.warning.attribution', params: { licence: 'OdBL' } },
          ],
          meta(sourceId),
        );
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError';
        return retryable(
          {
            code: aborted ? 'canadaPrice.error.timeout' : 'canadaPrice.error.network',
            params: { message: error instanceof Error ? error.message : 'unknown' },
          },
          meta(sourceId),
          aborted ? 2_000 : 5_000,
        );
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Multi-source fan-out                                                */
/* ------------------------------------------------------------------ */

export interface SourceOutcome {
  readonly sourceId: string;
  readonly displayName: string;
  readonly status: ProviderResult<unknown>['status'];
  readonly offerCount: number;
  /** i18n key explaining a non-successful outcome. */
  readonly reasonCode: string | null;
  readonly latencyMs: number;
}

export interface MultiSourceResult {
  readonly offers: readonly RetailOfferData[];
  readonly outcomes: readonly SourceOutcome[];
}

/**
 * Queries every configured source **in parallel** and merges the results.
 *
 * Parallel rather than sequential because a shopper standing in an aisle will
 * not wait for four sequential round trips, and because a slow source must not
 * delay a fast one.
 *
 * Crucially, one source failing never fails the whole search: each outcome is
 * reported individually so the UI can say "Amazon.ca and Open Prices agree;
 * Walmart.ca is not configured" rather than a single opaque error.
 */
export function createMultiSourceCanadaPriceProvider(
  sources: readonly CanadaPriceProvider[],
): CanadaPriceProvider & {
  searchAll(request: CanadaPriceRequest): Promise<MultiSourceResult>;
} {
  async function searchAll(request: CanadaPriceRequest): Promise<MultiSourceResult> {
    const settled = await Promise.all(
      sources.map(async (source) => {
        const startedAt = Date.now();
        try {
          const result = await source.search(request);
          return { source, result, latencyMs: Date.now() - startedAt };
        } catch (error) {
          // A provider that throws is a bug in that provider; it must not take
          // the other sources down with it.
          return {
            source,
            result: retryable(
              {
                code: 'canadaPrice.error.network',
                params: { message: error instanceof Error ? error.message : 'unknown' },
              },
              meta(source.id),
            ) as ProviderResult<readonly RetailOfferData[]>,
            latencyMs: Date.now() - startedAt,
          };
        }
      }),
    );

    const offers: RetailOfferData[] = [];
    const outcomes: SourceOutcome[] = [];

    for (const { source, result, latencyMs } of settled) {
      const descriptor = PRICE_SOURCES[source.id];
      const values =
        result.status === 'ok' || result.status === 'approximate' ? result.value : [];
      offers.push(...values);
      outcomes.push({
        sourceId: source.id,
        displayName: descriptor?.displayName ?? source.id,
        status: result.status,
        offerCount: values.length,
        reasonCode:
          result.status === 'ok' || result.status === 'approximate' ? null : result.reason.code,
        latencyMs,
      });
    }

    return { offers, outcomes };
  }

  return {
    id: `multi(${sources.map((s) => s.id).join(',')})`,
    searchAll,

    async search(request) {
      const { offers, outcomes } = await searchAll(request);

      if (offers.length === 0) {
        // Every source came back empty. Surface the most actionable reason:
        // "not configured" is more useful to the user than "network error".
        const unsupportedOutcome = outcomes.find((o) => o.status === 'unsupported');
        const reason = unsupportedOutcome
          ? { code: 'canadaPrice.notConfigured' }
          : { code: 'canadaPrice.noResults', params: { product: request.productName } };
        return manualRequired(reason, meta('multi-source'));
      }

      const succeeded = outcomes.filter((o) => o.offerCount > 0).length;
      return approximate(
        offers,
        succeeded >= 2 ? 0.8 : 0.65,
        [{ code: 'canadaPrice.warning.verifyMatch' }],
        meta('multi-source'),
      );
    },
  };
}

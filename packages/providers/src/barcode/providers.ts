/**
 * Barcode-lookup providers.
 *
 * Open Food Facts is the one real, keyless product database available here. It
 * is excellent for packaged food and reasonable for personal care, and knows
 * essentially nothing about electronics or apparel — so it is composed in a
 * chain that falls through to the cache, the demo catalogue and finally manual
 * entry rather than being treated as authoritative.
 *
 * No provider's result is ever trusted blindly: every lookup returns a
 * `ProductLookup` the user can edit before it reaches the calculation.
 */

import {
  type ProductLookup,
  type ProviderResult,
  approximate,
  inferCategory,
  manualRequired,
  meta,
  ok,
  parsePackageSize,
  retryable,
} from '@borderworth/shared';
import type { BarcodeLookupRequest, BarcodeProvider, ProviderCache } from '../types';
import { DEMO_PRODUCTS } from '../demo/catalogue';

/* ------------------------------------------------------------------ */
/* Open Food Facts                                                     */
/* ------------------------------------------------------------------ */

const OFF_BASE = 'https://world.openfoodfacts.org/api/v2/product';
const OFF_ID = 'open-food-facts';
const OFF_TIMEOUT_MS = 8_000;

interface OffProduct {
  product_name?: string;
  product_name_en?: string;
  brands?: string;
  quantity?: string;
  product_quantity?: string;
  product_quantity_unit?: string;
  categories?: string;
  image_url?: string;
  image_front_url?: string;
  countries_tags?: string[];
  origins?: string;
}

interface OffResponse {
  status?: number;
  product?: OffProduct;
}

export interface OpenFoodFactsOptions {
  readonly fetchImpl?: typeof fetch;
  /**
   * Contact string sent as the User-Agent, as Open Food Facts asks API
   * consumers to identify themselves.
   */
  readonly userAgent?: string;
}

export function createOpenFoodFactsProvider(
  options: OpenFoodFactsOptions = {},
): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const userAgent = options.userAgent ?? 'BorderWorth/0.1 (https://borderworth.example)';

  return {
    id: OFF_ID,

    async lookup(request: BarcodeLookupRequest): Promise<ProviderResult<ProductLookup>> {
      if (typeof fetchImpl !== 'function') {
        return retryable({ code: 'barcode.error.noNetworkLayer' }, meta(OFF_ID));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), OFF_TIMEOUT_MS);
      request.signal?.addEventListener('abort', () => controller.abort(), { once: true });

      try {
        const url = `${OFF_BASE}/${encodeURIComponent(request.gtin13)}.json`;
        const response = await fetchImpl(url, {
          signal: controller.signal,
          headers: { accept: 'application/json', 'user-agent': userAgent },
        });

        if (response.status === 404) {
          return manualRequired(
            { code: 'barcode.notFound', params: { barcode: request.raw } },
            meta(OFF_ID),
          );
        }
        if (!response.ok) {
          return retryable(
            { code: 'barcode.error.httpStatus', params: { status: response.status } },
            meta(OFF_ID),
            response.status === 429 ? 60_000 : 5_000,
          );
        }

        const payload = (await response.json()) as OffResponse;
        if (payload.status !== 1 || !payload.product) {
          return manualRequired(
            { code: 'barcode.notFound', params: { barcode: request.raw } },
            meta(OFF_ID),
          );
        }

        const lookup = mapOffProduct(request.gtin13, payload.product);

        // Open Food Facts is crowd-sourced, so even a hit is `approximate`:
        // the data is frequently incomplete and sometimes wrong, and the user
        // must be prompted to confirm rather than shown a silent result.
        return approximate(
          lookup,
          lookup.name ? 0.7 : 0.4,
          [{ code: 'barcode.warning.crowdSourced', params: { source: 'Open Food Facts' } }],
          meta(OFF_ID),
        );
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError';
        return retryable(
          {
            code: aborted ? 'barcode.error.timeout' : 'barcode.error.network',
            params: { message: error instanceof Error ? error.message : 'unknown' },
          },
          meta(OFF_ID),
          aborted ? 2_000 : 5_000,
        );
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

function mapOffProduct(gtin13: string, product: OffProduct): ProductLookup {
  const name = product.product_name_en ?? product.product_name ?? null;
  const brand = product.brands?.split(',')[0]?.trim() ?? null;

  // Prefer the structured quantity fields; fall back to parsing the label text.
  const packageSize =
    product.product_quantity && product.product_quantity_unit
      ? parsePackageSize(`${product.product_quantity} ${product.product_quantity_unit}`)
      : parsePackageSize(product.quantity ?? null);

  const images = [product.image_front_url, product.image_url].filter(
    (url): url is string => typeof url === 'string' && url.startsWith('https://'),
  );

  return {
    barcode: gtin13,
    name,
    brand,
    model: null,
    variant: null,
    // Category inference checks the regulated list first, so an alcoholic
    // product from the food database is correctly flagged as blocked.
    category: inferCategory(product.categories ?? name),
    rawCategory: product.categories ?? null,
    packageSize,
    imageUrls: Array.from(new Set(images)),
    countryOfOrigin: parseOrigin(product),
  };
}

/**
 * Open Food Facts records where a product is SOLD (`countries_tags`) far more
 * reliably than where it is MADE (`origins`). Only the latter is relevant to
 * duty, so the sold-in data is deliberately ignored — reporting it as origin
 * would produce confidently wrong duty estimates.
 */
function parseOrigin(product: OffProduct): string | null {
  const origins = product.origins?.trim();
  if (!origins) return null;
  const normalized = origins.toLowerCase();
  if (normalized.includes('united states') || normalized.includes('usa')) return 'US';
  if (normalized.includes('canada')) return 'CA';
  if (normalized.includes('mexico') || normalized.includes('mexique')) return 'MX';
  return null;
}

/* ------------------------------------------------------------------ */
/* Cache                                                               */
/* ------------------------------------------------------------------ */

export interface CachedBarcodeOptions {
  readonly primary: BarcodeProvider;
  readonly cache: ProviderCache;
  readonly ttlHours: number;
}

/**
 * Read-through cache. A cache hit is returned immediately without a network
 * call, which is what makes repeat scans usable on a weak in-store connection.
 */
export function withBarcodeCache(options: CachedBarcodeOptions): BarcodeProvider {
  return {
    id: `${options.primary.id}+cache`,

    async lookup(request) {
      const key = `barcode:${request.gtin13}`;

      const cached = await options.cache.get(key);
      if (cached) {
        return approximate(
          cached.value as ProductLookup,
          0.7,
          [{ code: 'barcode.warning.fromCache', params: { storedAt: cached.storedAt } }],
          meta(cached.source, { fromCache: true, retrievedAt: cached.storedAt }),
        );
      }

      const result = await options.primary.lookup(request);
      if (result.status === 'ok' || result.status === 'approximate') {
        await options.cache.set(key, result.value, options.ttlHours);
      }
      return result;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Demo catalogue                                                      */
/* ------------------------------------------------------------------ */

/**
 * Looks the barcode up in the bundled demo catalogue. This is what makes
 * barcode scanning demonstrable with no network at all — including on a
 * simulator with no camera, via the manual barcode field.
 */
export function createDemoBarcodeProvider(): BarcodeProvider {
  return {
    id: 'demo-catalogue',

    async lookup(request) {
      const product = DEMO_PRODUCTS.find((p) => p.barcode === request.gtin13);
      if (!product) {
        return manualRequired(
          { code: 'barcode.notFound', params: { barcode: request.raw } },
          meta('demo-catalogue', { isDemoData: true }),
        );
      }
      return ok(product.lookup, 0.95, meta('demo-catalogue', { isDemoData: true }));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Manual                                                              */
/* ------------------------------------------------------------------ */

/** Terminal provider: always asks the user to type the product in. */
export function createManualBarcodeProvider(): BarcodeProvider {
  return {
    id: 'manual',
    async lookup(request) {
      return manualRequired(
        { code: 'barcode.manual.required', params: { barcode: request.raw } },
        meta('manual'),
      );
    },
  };
}

/* ------------------------------------------------------------------ */
/* Commercial UPC provider adapter                                     */
/* ------------------------------------------------------------------ */

export interface CommercialBarcodeOptions {
  /** Server-side proxy endpoint. The API key never reaches the client. */
  readonly endpoint: string;
  readonly providerName: string;
  readonly fetchImpl?: typeof fetch;
  readonly getAuthHeader?: () => Promise<Record<string, string>>;
}

/**
 * Adapter for a keyed commercial UPC database, enabled by `BARCODE_PROVIDER`.
 * Calls our own edge function, which holds the credential.
 */
export function createCommercialBarcodeProvider(
  options: CommercialBarcodeOptions,
): BarcodeProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const id = `commercial:${options.providerName}`;

  return {
    id,
    async lookup(request) {
      if (typeof fetchImpl !== 'function') {
        return retryable({ code: 'barcode.error.noNetworkLayer' }, meta(id));
      }
      try {
        const response = await fetchImpl(options.endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(options.getAuthHeader ? await options.getAuthHeader() : {}),
          },
          signal: request.signal,
          body: JSON.stringify({ gtin13: request.gtin13 }),
        });
        if (response.status === 404) {
          return manualRequired(
            { code: 'barcode.notFound', params: { barcode: request.raw } },
            meta(id),
          );
        }
        if (!response.ok) {
          return retryable(
            { code: 'barcode.error.httpStatus', params: { status: response.status } },
            meta(id),
            response.status === 429 ? 60_000 : 5_000,
          );
        }
        const payload = (await response.json()) as { product?: ProductLookup };
        if (!payload.product) {
          return manualRequired(
            { code: 'barcode.notFound', params: { barcode: request.raw } },
            meta(id),
          );
        }
        return approximate(
          payload.product,
          0.8,
          [{ code: 'barcode.warning.confirmDetails' }],
          meta(id),
        );
      } catch (error) {
        return retryable(
          {
            code: 'barcode.error.network',
            params: { message: error instanceof Error ? error.message : 'unknown' },
          },
          meta(id),
          5_000,
        );
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Composition                                                         */
/* ------------------------------------------------------------------ */

/**
 * Tries each provider until one returns a value.
 *
 * A `retryable_error` does NOT stop the chain — an offline device should still
 * reach the demo catalogue and then the manual prompt. The last failure is kept
 * so its warning can be surfaced alongside whatever the chain eventually
 * produced.
 */
export function chainBarcodeProviders(providers: readonly BarcodeProvider[]): BarcodeProvider {
  return {
    id: providers.map((p) => p.id).join('>'),
    async lookup(request) {
      let last: ProviderResult<ProductLookup> | null = null;
      for (const provider of providers) {
        const result = await provider.lookup(request);
        if (result.status === 'ok' || result.status === 'approximate') return result;
        last = result;
      }
      return (
        last ??
        manualRequired(
          { code: 'barcode.manual.required', params: { barcode: request.raw } },
          meta('chain'),
        )
      );
    },
  };
}

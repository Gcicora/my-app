/**
 * Canadian price-comparison providers.
 *
 * This is the most uncertain part of the product, and the design reflects that:
 *
 *  - **No scraping.** There is no HTML-parsing code path anywhere. Offers come
 *    from an approved shopping API (credentialed, opt-in), from demo data, or
 *    from the user typing a price they can see.
 *  - **Manual entry is always available**, and always outranks a search result
 *    in the calculation engine.
 *  - **A miss is `manual_required`, not an error.** "No Canadian price found"
 *    is a normal outcome that puts an input in front of the user.
 */

import {
  type ProviderResult,
  type RetailOfferData,
  approximate,
  manualRequired,
  meta,
  newId,
  normalizeBarcode,
  ok,
  retryable,
  unsupported,
} from '@borderworth/shared';
import type { CanadaPriceProvider, CanadaPriceRequest } from '../types';
import { ALL_DEMO_OFFERS, findDemoProduct } from '../demo/catalogue';

/* ------------------------------------------------------------------ */
/* Manual                                                              */
/* ------------------------------------------------------------------ */

export interface ManualCanadianPriceOptions {
  /**
   * Reads a price the user typed for this product, in CAD minor units.
   * Returning null means "the user has not entered one", which surfaces the
   * manual-entry prompt.
   */
  readonly readManualPrice: (
    request: CanadaPriceRequest,
  ) => { priceCadMinor: number; retailer: string | null } | null;
}

export function createManualCanadianPriceProvider(
  options: ManualCanadianPriceOptions,
): CanadaPriceProvider {
  return {
    id: 'manual',

    async search(request) {
      const manual = options.readManualPrice(request);
      if (!manual) {
        return manualRequired({ code: 'canadaPrice.manual.required' }, meta('manual'));
      }
      const offerData: RetailOfferData = {
        id: newId(),
        retailer: manual.retailer ?? 'Manual entry',
        title: request.productName,
        priceCadMinor: manual.priceCadMinor,
        shippingCadMinor: 0,
        availability: 'in_stock',
        packageSize: request.packageSize ?? null,
        url: null,
        retrievedAt: new Date().toISOString(),
        // The user says this is the same product, so treat it as exact.
        matchTier: 'exact_upc',
        matchScore: 1,
        matchExplanationKey: 'match.manual',
        source: 'manual',
        sourceId: 'manual',
        sourceTrust: 'user',
        isDemoData: false,
      };
      return ok([offerData], 0.95, meta('manual'));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Mock / demo                                                         */
/* ------------------------------------------------------------------ */

/**
 * Searches the bundled demo catalogue.
 *
 * Matching is deliberately simple — exact barcode, then brand/title keyword
 * overlap — because the real ranking work happens in the calculation engine's
 * `rankOffers`, which this provider must not duplicate or second-guess.
 */
export function createMockCanadianPriceProvider(): CanadaPriceProvider {
  return {
    id: 'mock',

    async search(request: CanadaPriceRequest) {
      const limit = request.maxResults ?? 5;

      /* Exact barcode hit returns that product's offers. */
      const gtin = request.barcode ? normalizeBarcode(request.barcode)?.gtin13 : null;
      if (gtin) {
        const product = findDemoProduct(gtin);
        if (product && product.offers.length > 0) {
          return ok(product.offers.slice(0, limit), 0.9, meta('mock', { isDemoData: true }));
        }
      }

      /* Keyword fallback across all demo offers. */
      const terms = tokenize(
        `${request.brand ?? ''} ${request.productName} ${request.model ?? ''}`,
      );
      const scored = ALL_DEMO_OFFERS.map((entry) => ({
        entry,
        score: overlap(terms, tokenize(entry.title)),
      }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((row) => row.entry);

      if (scored.length === 0) {
        return manualRequired(
          { code: 'canadaPrice.noResults', params: { product: request.productName } },
          meta('mock', { isDemoData: true }),
        );
      }

      // Keyword matches are inherently uncertain, so never `ok`.
      return approximate(
        scored,
        0.6,
        [{ code: 'canadaPrice.warning.keywordMatch' }],
        meta('mock', { isDemoData: true }),
      );
    },
  };
}

function tokenize(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((token) => token.length > 2),
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let hits = 0;
  for (const token of a) if (b.has(token)) hits += 1;
  return hits / Math.min(a.size, b.size);
}

/* ------------------------------------------------------------------ */
/* Shopping-search API adapter                                         */
/* ------------------------------------------------------------------ */

export interface ShoppingApiOptions {
  /** Server-side proxy endpoint that holds the credential. */
  readonly endpoint: string;
  readonly providerName: string;
  readonly fetchImpl?: typeof fetch;
  readonly getAuthHeader?: () => Promise<Record<string, string>>;
}

/**
 * Adapter for a legitimate shopping-search API, enabled by
 * `CANADA_PRICE_PROVIDER`. Calls our own edge function rather than the vendor
 * directly, so no key reaches the bundle.
 */
export function createShoppingApiProvider(options: ShoppingApiOptions): CanadaPriceProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const id = `shopping-api:${options.providerName}`;

  return {
    id,

    async search(request) {
      if (typeof fetchImpl !== 'function') {
        return retryable({ code: 'canadaPrice.error.noNetworkLayer' }, meta(id));
      }
      try {
        const response = await fetchImpl(options.endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(options.getAuthHeader ? await options.getAuthHeader() : {}),
          },
          signal: request.signal,
          body: JSON.stringify({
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
          return unsupported({ code: 'canadaPrice.notConfigured' }, meta(id));
        }
        if (!response.ok) {
          return retryable(
            { code: 'canadaPrice.error.httpStatus', params: { status: response.status } },
            meta(id),
            response.status === 429 ? 60_000 : 5_000,
          );
        }

        const payload = (await response.json()) as { offers?: RetailOfferData[] };
        const offers = payload.offers ?? [];
        if (offers.length === 0) {
          return manualRequired(
            { code: 'canadaPrice.noResults', params: { product: request.productName } },
            meta(id),
          );
        }
        return approximate(
          offers,
          0.75,
          [{ code: 'canadaPrice.warning.verifyMatch' }],
          meta(id),
        );
      } catch (error) {
        return retryable(
          {
            code: 'canadaPrice.error.network',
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

export function chainCanadaPriceProviders(
  providers: readonly CanadaPriceProvider[],
): CanadaPriceProvider {
  return {
    id: providers.map((p) => p.id).join('>'),
    async search(request) {
      let last: ProviderResult<readonly RetailOfferData[]> | null = null;
      for (const provider of providers) {
        const result = await provider.search(request);
        if (result.status === 'ok' || result.status === 'approximate') return result;
        last = result;
      }
      return last ?? manualRequired({ code: 'canadaPrice.manual.required' }, meta('chain'));
    },
  };
}

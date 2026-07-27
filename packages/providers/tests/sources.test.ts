/**
 * Canadian price source adapter tests.
 *
 * The behaviours worth pinning are the honest-failure ones: an unconfigured
 * source must say *which* source and *why*, a failing source must not take the
 * others down, and Open Prices must never contribute a non-Canadian or
 * non-CAD observation to a Canadian baseline.
 */

import { describe, expect, it, vi } from 'vitest';
import { hasValue } from '@borderworth/shared';
import {
  PRICE_SOURCES,
  createAmazonCaProvider,
  createGoogleShoppingProvider,
  createMultiSourceCanadaPriceProvider,
  createOpenPricesProvider,
  createWalmartCaProvider,
} from '../src/canada-price/sources';
import { createProviderRegistry } from '../src/registry';
import type { CanadaPriceProvider } from '../src/types';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

const REQUEST = {
  barcode: '0064200115322',
  productName: 'Maple Breakfast Cereal',
  brand: 'Northfield',
  provinceCode: 'QC' as const,
};

const PROXY = { endpoint: 'https://example.test/functions/v1/canada-price' };

/* ================================================================== */
/* Source registry                                                    */
/* ================================================================== */

describe('source descriptors are honest about access', () => {
  it('marks only Open Prices as genuinely open data', () => {
    const open = Object.values(PRICE_SOURCES).filter((s) => s.isOpenData);
    expect(open.map((s) => s.id)).toEqual(['open-prices']);
  });

  it('marks the three retail sources as credentialed', () => {
    expect(PRICE_SOURCES['amazon-ca'].isOpenData).toBe(false);
    expect(PRICE_SOURCES['walmart-ca'].isOpenData).toBe(false);
    expect(PRICE_SOURCES['google-shopping'].isOpenData).toBe(false);
  });

  it('classifies Google Shopping as an aggregator, not a primary retailer', () => {
    // This matters: aggregator results are second-hand, and several of them
    // are ONE source for corroboration purposes.
    expect(PRICE_SOURCES['google-shopping'].trust).toBe('aggregator');
    expect(PRICE_SOURCES['amazon-ca'].trust).toBe('primary_retailer');
    expect(PRICE_SOURCES['walmart-ca'].trust).toBe('primary_retailer');
    expect(PRICE_SOURCES['open-prices'].trust).toBe('community');
  });
});

/* ================================================================== */
/* Proxied retail sources                                             */
/* ================================================================== */

describe('proxied retail sources', () => {
  it('maps a proxy response into tagged offers', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        offers: [
          {
            retailer: 'Amazon.ca',
            title: 'Northfield Maple Breakfast Cereal 500g',
            priceCad: 8.99,
            shippingCad: 0,
            availability: 'in_stock',
            gtin: '0064200115322',
            packageSize: '500 g',
          },
        ],
      }),
    );
    const provider = createAmazonCaProvider({
      ...PROXY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await provider.search(REQUEST);
    expect(hasValue(result)).toBe(true);
    if (!hasValue(result)) return;

    const offer = result.value[0];
    expect(offer.priceCadMinor).toBe(899);
    expect(offer.sourceId).toBe('amazon-ca');
    expect(offer.sourceTrust).toBe('primary_retailer');
    expect(offer.packageSize).toEqual({ quantity: 500, unit: 'g' });
    // The barcode is embedded so the engine can detect an exact-UPC match.
    expect(offer.source).toContain('#gtin:0064200115322');
    // A source must never assert its own match quality.
    expect(offer.matchTier).toBe('similar_only');
    expect(offer.matchScore).toBe(0);
  });

  it('reports 501 as unsupported naming the specific source', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 501));
    const provider = createWalmartCaProvider({
      ...PROXY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await provider.search(REQUEST);
    expect(result.status).toBe('unsupported');
    if (result.status !== 'unsupported') return;
    expect(result.reason.code).toBe('baseline.source.notConfigured');
    expect(result.reason.params?.source).toBe('walmart-ca');
  });

  it('reports a rate limit as retryable, not as a permanent failure', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 429));
    const provider = createGoogleShoppingProvider({
      ...PROXY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.search(REQUEST);
    expect(result.status).toBe('retryable_error');
  });

  it('drops malformed entries rather than importing a bad price', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        offers: [
          { retailer: 'Amazon.ca', title: 'Good', priceCad: 10.0 },
          { retailer: 'Amazon.ca', title: 'No price' },
          { retailer: 'Amazon.ca', title: 'Negative', priceCad: -5 },
          { title: 'No retailer', priceCad: 12 },
        ],
      }),
    );
    const provider = createAmazonCaProvider({
      ...PROXY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.search(REQUEST);
    expect(hasValue(result) && result.value.length).toBe(1);
  });

  it('asks for manual entry when the source returns nothing', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ offers: [] }));
    const provider = createAmazonCaProvider({
      ...PROXY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect((await provider.search(REQUEST)).status).toBe('manual_required');
  });
});

/* ================================================================== */
/* Open Prices (genuinely open, keyless)                              */
/* ================================================================== */

describe('Open Food Facts Open Prices', () => {
  it('maps Canadian CAD observations into community-trust offers', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        items: [
          {
            price: 8.49,
            currency: 'CAD',
            date: '2026-07-20',
            location: { osm_name: 'Metro', osm_address_country: 'Canada' },
            product: {
              product_name: 'Maple Breakfast Cereal',
              code: '0064200115322',
              product_quantity: 500,
              product_quantity_unit: 'g',
            },
          },
        ],
      }),
    );
    const provider = createOpenPricesProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await provider.search(REQUEST);
    expect(result.status).toBe('approximate');
    if (!hasValue(result)) return;

    const offer = result.value[0];
    expect(offer.priceCadMinor).toBe(849);
    expect(offer.sourceTrust).toBe('community');
    expect(offer.retailer).toBe('Metro');
    // In-store observation, so shipping is genuinely zero rather than unknown.
    expect(offer.shippingCadMinor).toBe(0);
    // The observation date is preserved so the baseline engine can decay it.
    expect(offer.retrievedAt).toContain('2026-07-20');
  });

  it('carries the OdBL attribution requirement as a warning', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        items: [
          {
            price: 8.49,
            currency: 'CAD',
            location: { osm_address_country: 'Canada' },
            product: { product_name: 'x', code: '0064200115322' },
          },
        ],
      }),
    );
    const provider = createOpenPricesProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.search(REQUEST);
    if (result.status !== 'approximate') throw new Error('expected approximate');
    expect(result.warnings.map((w) => w.code)).toContain('canadaPrice.warning.attribution');
  });

  it('excludes non-CAD prices', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        items: [
          {
            price: 3.5,
            currency: 'EUR',
            location: { osm_address_country: 'France' },
            product: { code: '0064200115322' },
          },
        ],
      }),
    );
    const provider = createOpenPricesProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    // A French price in euros tells a Canadian shopper nothing.
    expect((await provider.search(REQUEST)).status).toBe('manual_required');
  });

  it('excludes CAD-denominated prices observed outside Canada', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        items: [
          {
            price: 8.49,
            currency: 'CAD',
            location: { osm_address_country: 'United States' },
            product: { code: '0064200115322' },
          },
        ],
      }),
    );
    const provider = createOpenPricesProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect((await provider.search(REQUEST)).status).toBe('manual_required');
  });

  it('reports unsupported without a barcode rather than guessing by name', async () => {
    const provider = createOpenPricesProvider({
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    const result = await provider.search({ ...REQUEST, barcode: null });
    expect(result.status).toBe('unsupported');
    if (result.status !== 'unsupported') return;
    expect(result.reason.code).toBe('baseline.source.needsBarcode');
  });
});

/* ================================================================== */
/* Multi-source fan-out                                               */
/* ================================================================== */

function stubSource(
  id: string,
  behaviour: 'ok' | 'unsupported' | 'throws',
  priceCadMinor = 10_000,
): CanadaPriceProvider {
  return {
    id,
    async search() {
      if (behaviour === 'throws') throw new Error('boom');
      if (behaviour === 'unsupported') {
        return {
          status: 'unsupported' as const,
          reason: { code: 'baseline.source.notConfigured', params: { source: id } },
          meta: { source: id, retrievedAt: '', fromCache: false, isDemoData: false },
        };
      }
      return {
        status: 'ok' as const,
        confidence: 0.9,
        meta: { source: id, retrievedAt: '', fromCache: false, isDemoData: false },
        value: [
          {
            id: `${id}-offer`,
            retailer: id,
            title: 'Product',
            priceCadMinor,
            shippingCadMinor: 0,
            availability: 'in_stock' as const,
            packageSize: null,
            url: null,
            retrievedAt: '2026-07-27T12:00:00.000Z',
            matchTier: 'similar_only' as const,
            matchScore: 0,
            matchExplanationKey: 'match.similar_only',
            source: id,
            sourceId: id,
            sourceTrust: 'primary_retailer' as const,
            isDemoData: false,
          },
        ],
      };
    },
  };
}

describe('multi-source fan-out', () => {
  it('merges offers from every source that succeeded', async () => {
    const provider = createMultiSourceCanadaPriceProvider([
      stubSource('amazon-ca', 'ok', 64_999),
      stubSource('walmart-ca', 'ok', 65_999),
    ]);

    const { offers, outcomes } = await provider.searchAll(REQUEST);
    expect(offers).toHaveLength(2);
    expect(outcomes.every((o) => o.status === 'ok')).toBe(true);
    expect(outcomes.map((o) => o.sourceId).sort()).toEqual(['amazon-ca', 'walmart-ca']);
  });

  it('one failing source never takes down the others', async () => {
    const provider = createMultiSourceCanadaPriceProvider([
      stubSource('amazon-ca', 'ok', 64_999),
      stubSource('walmart-ca', 'throws'),
      stubSource('google-shopping', 'unsupported'),
    ]);

    const { offers, outcomes } = await provider.searchAll(REQUEST);
    expect(offers).toHaveLength(1);
    expect(outcomes).toHaveLength(3);
    expect(outcomes.find((o) => o.sourceId === 'walmart-ca')?.status).toBe('retryable_error');
    expect(outcomes.find((o) => o.sourceId === 'google-shopping')?.status).toBe('unsupported');
  });

  it('reports per-source outcomes so the UI can name what is unavailable', async () => {
    const provider = createMultiSourceCanadaPriceProvider([
      stubSource('amazon-ca', 'ok'),
      stubSource('walmart-ca', 'unsupported'),
    ]);
    const { outcomes } = await provider.searchAll(REQUEST);
    const walmart = outcomes.find((o) => o.sourceId === 'walmart-ca');
    expect(walmart?.displayName).toBe('Walmart.ca');
    expect(walmart?.reasonCode).toBe('baseline.source.notConfigured');
    expect(walmart?.offerCount).toBe(0);
  });

  it('runs sources in parallel, not sequentially', async () => {
    const slow = (id: string): CanadaPriceProvider => ({
      id,
      async search() {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return {
          status: 'manual_required' as const,
          reason: { code: 'canadaPrice.noResults' },
          meta: { source: id, retrievedAt: '', fromCache: false, isDemoData: false },
        };
      },
    });

    const provider = createMultiSourceCanadaPriceProvider([slow('a'), slow('b'), slow('c')]);
    const startedAt = Date.now();
    await provider.searchAll(REQUEST);
    const elapsed = Date.now() - startedAt;

    // Sequential would be ~180ms. A shopper in an aisle will not wait for that.
    expect(elapsed).toBeLessThan(150);
  });

  it('prefers the "not configured" reason over a generic empty result', async () => {
    const provider = createMultiSourceCanadaPriceProvider([
      stubSource('amazon-ca', 'unsupported'),
    ]);
    const result = await provider.search(REQUEST);
    expect(result.status).toBe('manual_required');
    if (result.status !== 'manual_required') return;
    expect(result.reason.code).toBe('canadaPrice.notConfigured');
  });

  it('reports higher confidence when two sources both returned data', async () => {
    const one = createMultiSourceCanadaPriceProvider([stubSource('amazon-ca', 'ok')]);
    const two = createMultiSourceCanadaPriceProvider([
      stubSource('amazon-ca', 'ok'),
      stubSource('walmart-ca', 'ok'),
    ]);
    const oneResult = await one.search(REQUEST);
    const twoResult = await two.search(REQUEST);
    expect(hasValue(oneResult) && hasValue(twoResult)).toBe(true);
    if (!hasValue(oneResult) || !hasValue(twoResult)) return;
    expect(twoResult.confidence).toBeGreaterThan(oneResult.confidence);
  });
});

/* ================================================================== */
/* Registry wiring                                                    */
/* ================================================================== */

describe('registry wiring', () => {
  it('enables Open Prices with no credentials at all', () => {
    const registry = createProviderRegistry({ demoMode: false, isOnline: true });
    expect(registry.multiSource).not.toBeNull();
    expect(registry.multiSource?.id).toContain('open-prices');
  });

  it('adds named retail sources only when the server reports them configured', () => {
    const withSources = createProviderRegistry({
      demoMode: false,
      isOnline: true,
      functionsBaseUrl: 'https://example.supabase.co/functions/v1',
      enabledProviders: { baselineSources: ['amazon-ca', 'walmart-ca', 'google-shopping'] },
    });
    expect(withSources.multiSource?.id).toContain('amazon-ca');
    expect(withSources.multiSource?.id).toContain('walmart-ca');
    expect(withSources.multiSource?.id).toContain('google-shopping');

    const withoutSources = createProviderRegistry({
      demoMode: false,
      isOnline: true,
      functionsBaseUrl: 'https://example.supabase.co/functions/v1',
    });
    expect(withoutSources.multiSource?.id).not.toContain('amazon-ca');
  });

  it('disables the fan-out entirely in demo mode', () => {
    const registry = createProviderRegistry({ demoMode: true, isOnline: true });
    expect(registry.multiSource).toBeNull();
  });

  it('disables the fan-out when offline', () => {
    const registry = createProviderRegistry({ demoMode: false, isOnline: false });
    expect(registry.multiSource).toBeNull();
  });

  it('honours opting out of Open Prices', () => {
    const registry = createProviderRegistry({
      demoMode: false,
      isOnline: true,
      enableOpenPrices: false,
    });
    expect(registry.multiSource).toBeNull();
  });
});

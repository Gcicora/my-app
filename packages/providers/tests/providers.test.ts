import { describe, expect, it, vi } from 'vitest';
import { rateToDecimal, hasValue, normalizeBarcode } from '@borderworth/shared';
import { createBankOfCanadaProvider } from '../src/exchange-rate/bank-of-canada';
import {
  createManualExchangeRateProvider,
  createMockExchangeRateProvider,
  withExchangeRateCache,
} from '../src/exchange-rate/manual-and-mock';
import {
  chainSalesTaxProviders,
  createManualSalesTaxProvider,
  createTableSalesTaxProvider,
} from '../src/sales-tax/providers';
import {
  chainBarcodeProviders,
  createDemoBarcodeProvider,
  createManualBarcodeProvider,
  createOpenFoodFactsProvider,
} from '../src/barcode/providers';
import {
  createManualCanadianPriceProvider,
  createMockCanadianPriceProvider,
} from '../src/canada-price/providers';
import {
  createDemoVisionProvider,
  createUnavailableVisionProvider,
} from '../src/vision/providers';
import { createProviderRegistry } from '../src/registry';
import { redact } from '../src/observability';

/* ================================================================== */
/* Bank of Canada                                                     */
/* ================================================================== */

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('Bank of Canada exchange-rate provider', () => {
  it('parses a Valet response and returns the latest observation', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        observations: [
          { d: '2026-07-23', FXUSDCAD: { v: '1.3550' } },
          { d: '2026-07-24', FXUSDCAD: { v: '1.3600' } },
        ],
      }),
    );
    const provider = createBankOfCanadaProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => new Date('2026-07-24T20:00:00Z'),
    });

    const result = await provider.getUsdCadRate();
    expect(hasValue(result)).toBe(true);
    if (!hasValue(result)) return;
    expect(rateToDecimal(result.value.baseUsdCadRateNano as never)).toBeCloseTo(1.36, 9);
    expect(result.value.observationDate).toBe('2026-07-24');
    expect(result.value.kind).toBe('official_reference');
    expect(result.status).toBe('ok');
  });

  it('flags a weekend fallback when the latest observation predates today', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ observations: [{ d: '2026-07-24', FXUSDCAD: { v: '1.3600' } }] }),
    );
    const provider = createBankOfCanadaProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      // Sunday: the Bank published nothing since Friday.
      now: () => new Date('2026-07-26T14:00:00Z'),
    });

    const result = await provider.getUsdCadRate();
    expect(result.status).toBe('approximate');
    if (result.status !== 'approximate') return;
    expect(result.value.isFallbackObservation).toBe(true);
    expect(result.warnings[0].code).toBe('fx.warning.mostRecentBusinessDay');
  });

  it('returns a retryable error on an HTTP failure, never a fabricated rate', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 503));
    const provider = createBankOfCanadaProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.getUsdCadRate();
    expect(result.status).toBe('retryable_error');
    expect(hasValue(result)).toBe(false);
  });

  it('returns a retryable error when the response has no usable observation', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ observations: [{ d: '2026-07-24' }] }));
    const provider = createBankOfCanadaProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect((await provider.getUsdCadRate()).status).toBe('retryable_error');
  });

  it('survives a network throw', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline');
    });
    const provider = createBankOfCanadaProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect((await provider.getUsdCadRate()).status).toBe('retryable_error');
  });
});

describe('exchange-rate cache fallback', () => {
  it('falls back to the cached rate and says so', async () => {
    const failing = {
      id: 'failing',
      getUsdCadRate: async () => ({
        status: 'retryable_error' as const,
        reason: { code: 'fx.error.network' },
        meta: { source: 'failing', retrievedAt: '', fromCache: false, isDemoData: false },
      }),
    };
    const cached = {
      id: '00000000-0000-4000-8000-000000000001',
      baseUsdCadRateNano: 1_360_000_000,
      observationDate: '2026-07-24',
      retrievedAt: '2026-07-24T20:00:00.000Z',
      provider: 'bank-of-canada',
      isFallbackObservation: false,
      kind: 'official_reference' as const,
    };

    const provider = withExchangeRateCache({
      primary: failing,
      readCached: () => cached,
      writeCache: () => {},
    });

    const result = await provider.getUsdCadRate();
    expect(result.status).toBe('approximate');
    if (result.status !== 'approximate') return;
    expect(result.meta.fromCache).toBe(true);
    expect(result.warnings.map((w) => w.code)).toContain('fx.warning.usingCachedRate');
  });

  it('propagates the failure when there is nothing cached', async () => {
    const failing = {
      id: 'failing',
      getUsdCadRate: async () => ({
        status: 'retryable_error' as const,
        reason: { code: 'fx.error.network' },
        meta: { source: 'failing', retrievedAt: '', fromCache: false, isDemoData: false },
      }),
    };
    const provider = withExchangeRateCache({
      primary: failing,
      readCached: () => null,
      writeCache: () => {},
    });
    expect((await provider.getUsdCadRate()).status).toBe('retryable_error');
  });
});

describe('manual and mock exchange-rate providers', () => {
  it('asks for manual input when nothing is stored', async () => {
    const provider = createManualExchangeRateProvider({ readStoredRate: () => null });
    expect((await provider.getUsdCadRate()).status).toBe('manual_required');
  });

  it('uses a stored manual rate and labels it user-entered', async () => {
    const provider = createManualExchangeRateProvider({
      readStoredRate: () => ({ usdCadRate: 1.42, enteredAt: '2026-07-27T10:00:00.000Z' }),
    });
    const result = await provider.getUsdCadRate();
    expect(result.status).toBe('approximate');
    if (!hasValue(result)) return;
    expect(result.value.kind).toBe('user_entered');
  });

  it('always badges the mock provider as demo data', async () => {
    const result = await createMockExchangeRateProvider().getUsdCadRate();
    expect(result.meta.isDemoData).toBe(true);
    if (!hasValue(result)) return;
    expect(result.value.kind).toBe('demo');
  });
});

/* ================================================================== */
/* Sales tax                                                          */
/* ================================================================== */

describe('sales-tax providers', () => {
  const table = createTableSalesTaxProvider();

  it('returns an exact zero rate for a no-sales-tax state', async () => {
    const result = await table.getRate({
      stateCode: 'NH',
      category: 'consumer_electronics',
      unitPriceUsdMinor: 10_000,
    });
    expect(result.status).toBe('ok');
    if (!hasValue(result)) return;
    expect(result.value.combinedRateNano).toBe(0);
    expect(result.value.isStateLevelApproximation).toBe(false);
  });

  it('returns an exact resolved rate for a known ZIP', async () => {
    const result = await table.getRate({
      stateCode: 'VT',
      zipCode: '05401',
      category: 'consumer_electronics',
      unitPriceUsdMinor: 10_000,
    });
    expect(result.status).toBe('ok');
    if (!hasValue(result)) return;
    // 6% state + 1% Burlington local option.
    expect(result.value.combinedRateNano).toBe(70_000_000);
    expect(result.value.city).toBe('Burlington');
  });

  it('marks an unknown ZIP as a state-level approximation, never as exact', async () => {
    const result = await table.getRate({
      stateCode: 'NY',
      zipCode: '99999',
      category: 'consumer_electronics',
      unitPriceUsdMinor: 10_000,
    });
    expect(result.status).toBe('approximate');
    if (!hasValue(result)) return;
    expect(result.value.isStateLevelApproximation).toBe(true);
  });

  it('reports Vermont clothing as exempt', async () => {
    const result = await table.getRate({
      stateCode: 'VT',
      zipCode: '05401',
      category: 'clothing',
      unitPriceUsdMinor: 7_999,
    });
    expect(hasValue(result) && result.value.taxability).toBe('exempt');
    expect(hasValue(result) && result.value.combinedRateNano).toBe(0);
  });

  it('reports the New York clothing threshold rather than applying it', async () => {
    const result = await table.getRate({
      stateCode: 'NY',
      zipCode: '12901',
      category: 'clothing',
      unitPriceUsdMinor: 9_000,
    });
    expect(hasValue(result)).toBe(true);
    if (!hasValue(result)) return;
    // The provider reports the threshold; the engine decides what to do with it.
    expect(result.value.exemptionThresholdMinor).toBe(11_000);
    expect(result.value.taxability).toBe('taxable');
  });

  it('prefers a manual override over the table', async () => {
    const chain = chainSalesTaxProviders([
      createManualSalesTaxProvider({ readOverride: () => 8.875 }),
      table,
    ]);
    const result = await chain.getRate({
      stateCode: 'NY',
      zipCode: '12901',
      category: 'consumer_electronics',
      unitPriceUsdMinor: 10_000,
    });
    expect(hasValue(result) && result.value.source).toBe('manual');
    expect(hasValue(result) && result.value.combinedRateNano).toBe(88_750_000);
  });

  it('falls through to the table when there is no manual override', async () => {
    const chain = chainSalesTaxProviders([
      createManualSalesTaxProvider({ readOverride: () => null }),
      table,
    ]);
    const result = await chain.getRate({
      stateCode: 'VT',
      zipCode: '05401',
      category: 'consumer_electronics',
      unitPriceUsdMinor: 10_000,
    });
    expect(hasValue(result) && result.value.source).toBe('built-in-tables:local');
  });

  it('rejects an implausible manual rate rather than using it', async () => {
    const provider = createManualSalesTaxProvider({ readOverride: () => 99 });
    const result = await provider.getRate({
      stateCode: 'VT',
      category: 'clothing',
      unitPriceUsdMinor: 1000,
    });
    expect(result.status).toBe('manual_required');
  });
});

/* ================================================================== */
/* Barcode                                                            */
/* ================================================================== */

describe('barcode providers', () => {
  it('resolves a demo-catalogue product', async () => {
    const provider = createDemoBarcodeProvider();
    const result = await provider.lookup({ gtin13: '0027242920217', raw: '027242920217' });
    expect(hasValue(result)).toBe(true);
    if (!hasValue(result)) return;
    expect(result.value.brand).toBe('Sony');
    expect(result.meta.isDemoData).toBe(true);
  });

  it('asks for manual entry on an unknown barcode', async () => {
    const provider = createDemoBarcodeProvider();
    const result = await provider.lookup({ gtin13: '9999999999994', raw: '9999999999994' });
    expect(result.status).toBe('manual_required');
  });

  it('classifies a regulated demo product as blocked', async () => {
    const provider = createDemoBarcodeProvider();
    const result = await provider.lookup({ gtin13: '0082184090565', raw: '0082184090565' });
    expect(hasValue(result) && result.value.category).toBe('alcohol');
  });

  it('maps an Open Food Facts hit to approximate, never ok', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        status: 1,
        product: {
          product_name: 'Maple Cereal',
          brands: 'Northfield, OtherBrand',
          quantity: '340 g',
          categories: 'Breakfast cereals',
          image_front_url: 'https://images.example/front.jpg',
        },
      }),
    );
    const provider = createOpenFoodFactsProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.lookup({ gtin13: '0064200115322', raw: '0064200115322' });
    expect(result.status).toBe('approximate');
    if (!hasValue(result)) return;
    expect(result.value.name).toBe('Maple Cereal');
    expect(result.value.brand).toBe('Northfield');
    expect(result.value.packageSize).toEqual({ quantity: 340, unit: 'g' });
    expect(result.value.category).toBe('grocery_packaged_food');
  });

  it('ignores where a product is sold when inferring origin', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        status: 1,
        product: {
          product_name: 'Something',
          countries_tags: ['en:united-states'],
          // No `origins` field: origin must stay unknown.
        },
      }),
    );
    const provider = createOpenFoodFactsProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.lookup({ gtin13: '0064200115322', raw: '0064200115322' });
    expect(hasValue(result) && result.value.countryOfOrigin).toBeNull();
  });

  it('treats a 404 as manual entry, not an error', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 404));
    const provider = createOpenFoodFactsProvider({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.lookup({ gtin13: '0000000000017', raw: '0000000000017' });
    expect(result.status).toBe('manual_required');
  });

  it('falls through a failing provider to the demo catalogue', async () => {
    const failingFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    const chain = chainBarcodeProviders([
      createOpenFoodFactsProvider({ fetchImpl: failingFetch as unknown as typeof fetch }),
      createDemoBarcodeProvider(),
      createManualBarcodeProvider(),
    ]);
    const result = await chain.lookup({ gtin13: '0027242920217', raw: '027242920217' });
    expect(hasValue(result)).toBe(true);
    if (!hasValue(result)) return;
    expect(result.value.brand).toBe('Sony');
  });

  it('ends at manual entry when nothing resolves', async () => {
    const chain = chainBarcodeProviders([
      createDemoBarcodeProvider(),
      createManualBarcodeProvider(),
    ]);
    const result = await chain.lookup({ gtin13: '9999999999994', raw: '9999999999994' });
    expect(result.status).toBe('manual_required');
  });
});

/* ================================================================== */
/* Canadian price                                                     */
/* ================================================================== */

describe('Canadian price providers', () => {
  it('returns demo offers for an exact barcode', async () => {
    const provider = createMockCanadianPriceProvider();
    const result = await provider.search({
      barcode: '027242920217',
      productName: 'Sony WH-1000XM5 Wireless Headphones',
      provinceCode: 'QC',
    });
    expect(result.status).toBe('ok');
    if (!hasValue(result)) return;
    expect(result.value.length).toBeGreaterThan(0);
    expect(result.meta.isDemoData).toBe(true);
  });

  it('returns approximate results for a keyword match', async () => {
    const provider = createMockCanadianPriceProvider();
    const result = await provider.search({
      productName: 'Trail Running Shoes',
      brand: 'Summit',
      provinceCode: 'QC',
    });
    expect(result.status).toBe('approximate');
  });

  it('asks for manual entry when nothing matches', async () => {
    const provider = createMockCanadianPriceProvider();
    const result = await provider.search({
      productName: 'Zzzz Nonexistent Widget',
      provinceCode: 'QC',
    });
    expect(result.status).toBe('manual_required');
  });

  it('turns a manually entered price into an exact-match offer', async () => {
    const provider = createManualCanadianPriceProvider({
      readManualPrice: () => ({ priceCadMinor: 12_999, retailer: 'Local store' }),
    });
    const result = await provider.search({ productName: 'Anything', provinceCode: 'QC' });
    expect(result.status).toBe('ok');
    if (!hasValue(result)) return;
    expect(result.value[0].priceCadMinor).toBe(12_999);
    expect(result.value[0].matchTier).toBe('exact_upc');
    expect(result.value[0].isDemoData).toBe(false);
  });

  it('caps results at the requested maximum', async () => {
    const provider = createMockCanadianPriceProvider();
    const result = await provider.search({
      barcode: '027242920217',
      productName: 'Sony WH-1000XM5 Wireless Headphones',
      provinceCode: 'QC',
      maxResults: 2,
    });
    expect(hasValue(result) && result.value.length).toBe(2);
  });
});

/* ================================================================== */
/* Vision                                                             */
/* ================================================================== */

describe('vision providers', () => {
  it('returns a demo extraction that leaves unknown fields null', async () => {
    const provider = createDemoVisionProvider(0);
    const result = await provider.extractProduct({
      imageBase64: 'x',
      mimeType: 'image/jpeg',
      hint: 'shelf_label',
    });
    expect(result.status).toBe('approximate');
    if (!hasValue(result)) return;
    expect(result.value.countryOfOrigin).toBeNull();
    expect(result.value.barcode).toBeNull();
    expect(result.value.salePriceUsd).toBe(79.99);
    expect(result.meta.isDemoData).toBe(true);
  });

  it('always demands confirmation of extracted fields', async () => {
    const provider = createDemoVisionProvider(0);
    const result = await provider.extractProduct({
      imageBase64: 'x',
      mimeType: 'image/jpeg',
      hint: 'product',
    });
    if (result.status !== 'approximate') throw new Error('expected approximate');
    expect(result.warnings.map((w) => w.code)).toContain('vision.warning.confirmFields');
  });

  it('reports unsupported rather than failing silently when not configured', async () => {
    const provider = createUnavailableVisionProvider();
    const result = await provider.extractProduct({
      imageBase64: 'x',
      mimeType: 'image/jpeg',
      hint: 'product',
    });
    expect(result.status).toBe('unsupported');
    if (result.status !== 'unsupported') return;
    expect(result.reason.code).toBe('vision.notConfigured');
  });
});

/* ================================================================== */
/* Registry                                                           */
/* ================================================================== */

describe('provider registry', () => {
  it('wires an entirely mock stack in demo mode', () => {
    const registry = createProviderRegistry({ demoMode: true, isOnline: true });
    expect(registry.isDemoMode).toBe(true);
    expect(registry.vision.id).toBe('demo-vision');
    expect(registry.canadaPrice.id).toContain('mock');
    expect(registry.barcode.id).toContain('demo-catalogue');
  });

  it('produces a working offline stack with no server configured', () => {
    const registry = createProviderRegistry({ demoMode: false, isOnline: false });
    // No network: no Open Food Facts, but demo + manual still resolve.
    expect(registry.barcode.id).not.toContain('open-food-facts');
    expect(registry.barcode.id).toContain('manual');
    expect(registry.vision.id).toBe('unavailable');
    expect(registry.salesTax.id).toContain('built-in-tables');
  });

  it('uses the real Bank of Canada provider when online and not in demo mode', () => {
    const registry = createProviderRegistry({ demoMode: false, isOnline: true });
    expect(registry.exchangeRate.id).toContain('bank-of-canada');
  });

  it('prefers a stored manual exchange rate over any lookup', () => {
    const registry = createProviderRegistry({
      demoMode: false,
      isOnline: true,
      readManualExchangeRate: () => ({
        usdCadRate: 1.4,
        enteredAt: '2026-07-27T00:00:00.000Z',
      }),
    });
    expect(registry.exchangeRate.id).toBe('manual');
  });

  it('enables the keyed providers only when the server reports them', () => {
    const withKeys = createProviderRegistry({
      demoMode: false,
      isOnline: true,
      functionsBaseUrl: 'https://example.supabase.co/functions/v1',
      enabledProviders: { barcode: 'upcdb', canadaPrice: 'shopping', usTax: 'taxjar' },
    });
    expect(withKeys.barcode.id).toContain('commercial:upcdb');
    expect(withKeys.canadaPrice.id).toContain('shopping-api:shopping');
    expect(withKeys.salesTax.id).toContain('tax-api:taxjar');

    const withoutKeys = createProviderRegistry({
      demoMode: false,
      isOnline: true,
      functionsBaseUrl: 'https://example.supabase.co/functions/v1',
    });
    expect(withoutKeys.barcode.id).not.toContain('commercial');
    expect(withoutKeys.salesTax.id).not.toContain('tax-api');
  });
});

/* ================================================================== */
/* Observability                                                      */
/* ================================================================== */

describe('log redaction', () => {
  it('never lets a secret or an image payload through', () => {
    const redacted = redact({
      apiKey: 'sk-live-secret',
      authorization: 'Bearer abc123',
      OPENAI_API_KEY: 'sk-xyz',
      imageBase64: 'AAAA'.repeat(1000),
      nested: { service_role_key: 'srk', safe: 'visible' },
    }) as Record<string, unknown>;

    expect(redacted.apiKey).toBe('[redacted]');
    expect(redacted.authorization).toBe('[redacted]');
    expect(redacted.OPENAI_API_KEY).toBe('[redacted]');
    expect(redacted.imageBase64).toBe('[redacted]');
    expect((redacted.nested as Record<string, unknown>).service_role_key).toBe('[redacted]');
    expect((redacted.nested as Record<string, unknown>).safe).toBe('visible');
  });

  it('truncates long strings so payloads cannot leak by accident', () => {
    const redacted = redact({ note: 'x'.repeat(2000) }) as Record<string, string>;
    expect(redacted.note.length).toBeLessThan(600);
    expect(redacted.note).toContain('[2000 chars]');
  });
});

/* ================================================================== */
/* Barcode normalization                                              */
/* ================================================================== */

describe('barcode normalization', () => {
  it('normalizes UPC-A to GTIN-13', () => {
    const result = normalizeBarcode('027242920217');
    expect(result?.gtin13).toBe('0027242920217');
    expect(result?.format).toBe('upc_a');
    expect(result?.checksumValid).toBe(true);
  });

  it('expands UPC-E to UPC-A when the scanner reports the symbology', () => {
    const result = normalizeBarcode('01234565', 'upc_e');
    expect(result?.format).toBe('upc_e');
    expect(result?.checksumValid).toBe(true);
    // Last data digit is 6, so the S6∈{5..9} rule applies:
    // 0 | 12345 | 0000 | 6 | check → UPC-A 012345000065.
    expect(result?.gtin13).toBe('0012345000065');
  });

  it('reads an 8-digit code with a valid EAN-8 checksum as EAN-8 by default', () => {
    // The same string is valid as both symbologies; without a hint, EAN-8 wins.
    const result = normalizeBarcode('01234565');
    expect(result?.format).toBe('ean_8');
    expect(result?.gtin13).toBe('0000001234565');
  });

  it('reports an invalid checksum without rejecting the code outright', () => {
    const result = normalizeBarcode('0027242920216');
    expect(result).not.toBeNull();
    expect(result?.checksumValid).toBe(false);
  });

  it('rejects input that is not a plausible barcode', () => {
    expect(normalizeBarcode('abc')).toBeNull();
    expect(normalizeBarcode('123')).toBeNull();
    expect(normalizeBarcode('')).toBeNull();
  });

  it('strips spaces and hyphens', () => {
    expect(normalizeBarcode('0 27242-920217')?.gtin13).toBe('0027242920217');
  });
});

/**
 * Provider registry.
 *
 * Turns runtime configuration into a working set of providers. The important
 * property: **every branch here produces a fully functional app.** There is no
 * configuration that leaves a provider undefined or a screen unusable — the
 * worst case is that everything falls through to manual entry, which is a
 * supported workflow rather than a failure state.
 */

import { LIMITS } from '@borderworth/config';
import type { ExchangeRateSnapshotData, UsStateCode } from '@borderworth/shared';
import type {
  BarcodeProvider,
  CanadaPriceProvider,
  ExchangeRateProvider,
  MultiSourceCanadaPriceProvider,
  ProviderCache,
  ProviderRegistry,
  USSalesTaxProvider,
  VisionProvider,
} from './types';
import { createBankOfCanadaProvider } from './exchange-rate/bank-of-canada';
import {
  createManualExchangeRateProvider,
  createMockExchangeRateProvider,
  withExchangeRateCache,
} from './exchange-rate/manual-and-mock';
import {
  chainSalesTaxProviders,
  createManualSalesTaxProvider,
  createMockSalesTaxProvider,
  createTableSalesTaxProvider,
  createTaxApiProvider,
} from './sales-tax/providers';
import {
  chainBarcodeProviders,
  createCommercialBarcodeProvider,
  createDemoBarcodeProvider,
  createManualBarcodeProvider,
  createOpenFoodFactsProvider,
  withBarcodeCache,
} from './barcode/providers';
import {
  chainCanadaPriceProviders,
  createManualCanadianPriceProvider,
  createMockCanadianPriceProvider,
  createShoppingApiProvider,
} from './canada-price/providers';
import {
  createAmazonCaProvider,
  createGoogleShoppingProvider,
  createMultiSourceCanadaPriceProvider,
  createOpenPricesProvider,
  createWalmartCaProvider,
} from './canada-price/sources';
import {
  createDemoVisionProvider,
  createEdgeVisionProvider,
  createUnavailableVisionProvider,
} from './vision/providers';

export interface RegistryConfig {
  /** When true, every provider is a mock and results are badged as demo data. */
  readonly demoMode: boolean;
  /** Base URL for Supabase edge functions. Absent means no server is configured. */
  readonly functionsBaseUrl?: string | null;
  /** Public auth header supplier (Supabase anon key / user JWT). Not a secret. */
  readonly getAuthHeader?: () => Promise<Record<string, string>>;
  /** Whether the device currently believes it is online. */
  readonly isOnline: boolean;

  /** Names of optional keyed providers, when the server reports them enabled. */
  readonly enabledProviders?: {
    readonly barcode?: string | null;
    readonly canadaPrice?: string | null;
    readonly usTax?: string | null;
    readonly vision?: boolean;
    /**
     * Named Canadian price sources the server reports as configured, e.g.
     * ['amazon-ca', 'google-shopping']. Open Prices needs no credential and is
     * enabled separately via `enableOpenPrices`.
     */
    readonly baselineSources?: readonly string[];
  };

  /**
   * Open Food Facts Open Prices needs no credential, so it is opt-out rather
   * than opt-in. Defaults to enabled whenever the device is online.
   */
  readonly enableOpenPrices?: boolean;

  /* Host-supplied storage hooks. */
  readonly cache?: ProviderCache;
  readonly readManualExchangeRate?: () => { usdCadRate: number; enteredAt: string } | null;
  readonly readCachedExchangeRate?: () => ExchangeRateSnapshotData | null;
  readonly writeExchangeRateCache?: (snapshot: ExchangeRateSnapshotData) => void;
  readonly readManualTaxRate?: (state: UsStateCode, zip: string | null) => number | null;
  readonly readManualCanadianPrice?: Parameters<
    typeof createManualCanadianPriceProvider
  >[0]['readManualPrice'];

  readonly fetchImpl?: typeof fetch;
}

export function createProviderRegistry(config: RegistryConfig): ProviderRegistry {
  // Built once and shared, so the registry's `canadaPrice` chain and the
  // separately-exposed `multiSource` are the same instance rather than two
  // independent fan-outs that would double the upstream request volume.
  const multiSource = buildMultiSourceProvider(config);

  return {
    exchangeRate: buildExchangeRateProvider(config),
    salesTax: buildSalesTaxProvider(config),
    barcode: buildBarcodeProvider(config),
    canadaPrice: buildCanadaPriceProvider(config, multiSource),
    vision: buildVisionProvider(config),
    multiSource,
    isDemoMode: config.demoMode,
  };
}

/* ------------------------------------------------------------------ */

function buildExchangeRateProvider(config: RegistryConfig): ExchangeRateProvider {
  // A user-entered rate always wins — it is what their card actually charged.
  if (config.readManualExchangeRate) {
    const manual = createManualExchangeRateProvider({
      readStoredRate: config.readManualExchangeRate,
    });
    const stored = config.readManualExchangeRate();
    if (stored) return manual;
  }

  const base: ExchangeRateProvider =
    config.demoMode || !config.isOnline
      ? createMockExchangeRateProvider()
      : createBankOfCanadaProvider({ fetchImpl: config.fetchImpl });

  if (config.readCachedExchangeRate && config.writeExchangeRateCache) {
    return withExchangeRateCache({
      primary: base,
      readCached: config.readCachedExchangeRate,
      writeCache: config.writeExchangeRateCache,
    });
  }
  return base;
}

function buildSalesTaxProvider(config: RegistryConfig): USSalesTaxProvider {
  const chain: USSalesTaxProvider[] = [];

  // Manual override first: the user reading a receipt beats any table.
  if (config.readManualTaxRate) {
    chain.push(createManualSalesTaxProvider({ readOverride: config.readManualTaxRate }));
  }

  if (config.demoMode) {
    chain.push(createMockSalesTaxProvider());
    return chainSalesTaxProviders(chain);
  }

  const vendor = config.enabledProviders?.usTax;
  if (vendor && config.functionsBaseUrl && config.isOnline) {
    chain.push(
      createTaxApiProvider({
        endpoint: `${config.functionsBaseUrl}/us-tax`,
        vendor: vendor === 'avalara' ? 'avalara' : 'taxjar',
        fetchImpl: config.fetchImpl,
        getAuthHeader: config.getAuthHeader,
      }),
    );
  }

  // Built-in tables are the always-available floor; they work offline.
  chain.push(createTableSalesTaxProvider());
  return chainSalesTaxProviders(chain);
}

function buildBarcodeProvider(config: RegistryConfig): BarcodeProvider {
  const chain: BarcodeProvider[] = [];

  if (config.demoMode) {
    chain.push(createDemoBarcodeProvider(), createManualBarcodeProvider());
    return chainBarcodeProviders(chain);
  }

  const commercial = config.enabledProviders?.barcode;
  if (commercial && config.functionsBaseUrl && config.isOnline) {
    chain.push(
      createCommercialBarcodeProvider({
        endpoint: `${config.functionsBaseUrl}/barcode-lookup`,
        providerName: commercial,
        fetchImpl: config.fetchImpl,
        getAuthHeader: config.getAuthHeader,
      }),
    );
  }

  if (config.isOnline) {
    const off = createOpenFoodFactsProvider({ fetchImpl: config.fetchImpl });
    chain.push(
      config.cache
        ? withBarcodeCache({
            primary: off,
            cache: config.cache,
            ttlHours: LIMITS.barcodeCacheTtlHours,
          })
        : off,
    );
  }

  // Demo catalogue then manual entry: the offline path still resolves.
  chain.push(createDemoBarcodeProvider(), createManualBarcodeProvider());
  return chainBarcodeProviders(chain);
}

/**
 * Assembles the parallel baseline fan-out, or null when no source is available.
 *
 * Cross-source corroboration is only possible with two or more independent
 * sources, so this returning null (or a single source) is exactly why a
 * baseline may come back `single_source` rather than `corroborated`.
 */
function buildMultiSourceProvider(
  config: RegistryConfig,
): MultiSourceCanadaPriceProvider | null {
  if (config.demoMode) return null;

  const sources: CanadaPriceProvider[] = [];

  if (config.functionsBaseUrl && config.isOnline) {
    const proxy = {
      endpoint: `${config.functionsBaseUrl}/canada-price`,
      fetchImpl: config.fetchImpl,
      getAuthHeader: config.getAuthHeader,
    };
    const enabled = config.enabledProviders?.baselineSources ?? [];

    if (enabled.includes('amazon-ca')) sources.push(createAmazonCaProvider(proxy));
    if (enabled.includes('walmart-ca')) sources.push(createWalmartCaProvider(proxy));
    if (enabled.includes('google-shopping')) sources.push(createGoogleShoppingProvider(proxy));
  }

  // Open Prices is genuinely open data — no credential — so it is opt-out
  // rather than opt-in, and needs no backend at all.
  if (config.isOnline && config.enableOpenPrices !== false) {
    sources.push(createOpenPricesProvider({ fetchImpl: config.fetchImpl }));
  }

  if (sources.length === 0) return null;
  return createMultiSourceCanadaPriceProvider(sources) as MultiSourceCanadaPriceProvider;
}

function buildCanadaPriceProvider(
  config: RegistryConfig,
  multiSource: MultiSourceCanadaPriceProvider | null,
): CanadaPriceProvider {
  const chain: CanadaPriceProvider[] = [];

  if (config.readManualCanadianPrice) {
    chain.push(
      createManualCanadianPriceProvider({ readManualPrice: config.readManualCanadianPrice }),
    );
  }

  if (config.demoMode) {
    chain.push(createMockCanadianPriceProvider());
    return chainCanadaPriceProviders(chain);
  }

  if (multiSource) chain.push(multiSource);

  // Generic single-vendor shopping API, for operators who have one aggregate
  // feed rather than named per-retailer sources.
  const shopping = config.enabledProviders?.canadaPrice;
  if (shopping && config.functionsBaseUrl && config.isOnline) {
    chain.push(
      createShoppingApiProvider({
        endpoint: `${config.functionsBaseUrl}/canada-price`,
        providerName: shopping,
        fetchImpl: config.fetchImpl,
        getAuthHeader: config.getAuthHeader,
      }),
    );
  }

  // With nothing configured the chain ends in `manual_required`, which the UI
  // turns into an "enter a Canadian price" form.
  return chainCanadaPriceProviders(chain);
}

function buildVisionProvider(config: RegistryConfig): VisionProvider {
  if (config.demoMode) return createDemoVisionProvider();
  if (
    !config.functionsBaseUrl ||
    !config.isOnline ||
    config.enabledProviders?.vision === false
  ) {
    return createUnavailableVisionProvider();
  }
  return createEdgeVisionProvider({
    functionsBaseUrl: config.functionsBaseUrl,
    fetchImpl: config.fetchImpl,
    getAuthHeader: config.getAuthHeader,
  });
}

/**
 * Provider interfaces.
 *
 * Every external dependency in BorderWorth is defined here first and implemented
 * second. Each interface has at least three implementations — a real one, a
 * mock/demo one, and a manual one — so that the app is fully functional with no
 * credentials whatsoever, and so that swapping in a paid API is a registry
 * change rather than a refactor.
 *
 * All methods return `ProviderResult<T>`, never a bare value or a thrown error.
 */

import type {
  ExchangeRateSnapshotData,
  ProductLookup,
  ProviderResult,
  ProvinceCode,
  ProductCategory,
  RetailOfferData,
  SalesTaxEstimateData,
  UsStateCode,
  VisionExtraction,
  ReceiptExtraction,
  PackageSize,
} from '@borderworth/shared';

/* ------------------------------------------------------------------ */
/* Exchange rate                                                       */
/* ------------------------------------------------------------------ */

export interface ExchangeRateRequest {
  /** Date the rate is wanted for, YYYY-MM-DD. Defaults to today. */
  readonly forDate?: string;
  /** Abort signal so an in-store lookup can be cancelled. */
  readonly signal?: AbortSignal;
}

export interface ExchangeRateProvider {
  readonly id: string;
  /**
   * Fetches the USD→CAD reference rate.
   *
   * Implementations must set `isFallbackObservation` when the returned
   * observation date is earlier than the requested date — the Bank of Canada
   * publishes nothing on weekends and holidays, and the UI has to say so.
   */
  getUsdCadRate(
    request?: ExchangeRateRequest,
  ): Promise<ProviderResult<ExchangeRateSnapshotData>>;
}

/* ------------------------------------------------------------------ */
/* U.S. sales tax                                                      */
/* ------------------------------------------------------------------ */

export interface SalesTaxRequest {
  readonly stateCode: UsStateCode;
  readonly zipCode?: string | null;
  readonly city?: string | null;
  readonly category: ProductCategory;
  /** Unit price in USD minor units — needed for threshold-based exemptions. */
  readonly unitPriceUsdMinor: number;
  readonly signal?: AbortSignal;
}

export interface USSalesTaxProvider {
  readonly id: string;
  /**
   * Resolves a sales-tax rate.
   *
   * A provider that can only offer a state-level average MUST return
   * `approximate` with `isStateLevelApproximation: true`, never `ok`. Returning
   * an average as if it were a resolved local rate is the single most misleading
   * thing this app could do.
   */
  getRate(request: SalesTaxRequest): Promise<ProviderResult<SalesTaxEstimateData>>;
}

/* ------------------------------------------------------------------ */
/* Product identification                                              */
/* ------------------------------------------------------------------ */

export interface BarcodeLookupRequest {
  /** Canonical GTIN-13. */
  readonly gtin13: string;
  /** Raw scanned value, for providers that want the original symbology. */
  readonly raw: string;
  readonly signal?: AbortSignal;
}

export interface BarcodeProvider {
  readonly id: string;
  lookup(request: BarcodeLookupRequest): Promise<ProviderResult<ProductLookup>>;
}

/** Local/remote cache for barcode lookups. */
export interface ProviderCache {
  get(key: string): Promise<CachedEntry | null>;
  set(key: string, value: unknown, ttlHours: number): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export interface CachedEntry {
  readonly value: unknown;
  readonly storedAt: string;
  readonly expiresAt: string;
  readonly source: string;
}

/* ------------------------------------------------------------------ */
/* Canadian price comparison                                           */
/* ------------------------------------------------------------------ */

export interface CanadaPriceRequest {
  readonly barcode?: string | null;
  readonly brand?: string | null;
  readonly productName: string;
  readonly model?: string | null;
  readonly variant?: string | null;
  readonly packageSize?: PackageSize | null;
  readonly provinceCode: ProvinceCode;
  readonly postalCodePrefix?: string | null;
  readonly maxResults?: number;
  readonly signal?: AbortSignal;
}

export interface CanadaPriceProvider {
  readonly id: string;
  /**
   * Searches for equivalent Canadian offers.
   *
   * Implementations must not scrape retailer websites. Legitimate sources only:
   * an approved shopping-search API, a retailer/affiliate feed with permission,
   * demo data, or the user's own input.
   */
  search(request: CanadaPriceRequest): Promise<ProviderResult<readonly RetailOfferData[]>>;
}

/* ------------------------------------------------------------------ */
/* Image extraction                                                    */
/* ------------------------------------------------------------------ */

export interface VisionExtractionRequest {
  /** Base64-encoded JPEG/PNG/WebP, already compressed and resized client-side. */
  readonly imageBase64: string;
  readonly mimeType: string;
  /** What the user believes they photographed, to steer the prompt. */
  readonly hint: 'product' | 'shelf_label' | 'price_tag' | 'sale_sign' | 'unknown';
  readonly signal?: AbortSignal;
}

export interface VisionProvider {
  readonly id: string;
  extractProduct(request: VisionExtractionRequest): Promise<ProviderResult<VisionExtraction>>;
  extractReceipt(request: VisionExtractionRequest): Promise<ProviderResult<ReceiptExtraction>>;
}

/* ------------------------------------------------------------------ */
/* Customs estimation                                                  */
/* ------------------------------------------------------------------ */

/**
 * Present for interface parity and future extension. The MVP's implementation
 * is the local rules engine (`@borderworth/calculation-engine`) rather than a
 * remote service — deliberately, since a border estimate must work offline.
 */
export interface CustomsEstimateProvider {
  readonly id: string;
  readonly isLocal: boolean;
  /** Categories this provider can estimate. Others return `unsupported`. */
  supportsCategory(category: ProductCategory): boolean;
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

export interface ProviderRegistry {
  readonly exchangeRate: ExchangeRateProvider;
  readonly salesTax: USSalesTaxProvider;
  readonly barcode: BarcodeProvider;
  readonly canadaPrice: CanadaPriceProvider;
  readonly vision: VisionProvider;
  /**
   * The parallel multi-source provider, when at least one baseline source is
   * active. Exposed separately from `canadaPrice` because `searchAll` returns
   * per-source outcomes that the baseline UI needs, and which the plain
   * `CanadaPriceProvider` interface deliberately does not carry.
   *
   * Null means no cross-source corroboration is possible; the best a baseline
   * can then be is `single_source`.
   */
  readonly multiSource: MultiSourceCanadaPriceProvider | null;
  /** True when every provider is a demo/mock implementation. */
  readonly isDemoMode: boolean;
}

/** Per-source outcome of one fan-out query. */
export interface SourceOutcomeSummary {
  readonly sourceId: string;
  readonly displayName: string;
  readonly status: ProviderResult<unknown>['status'];
  readonly offerCount: number;
  readonly reasonCode: string | null;
  readonly latencyMs: number;
}

export interface MultiSourceCanadaPriceProvider extends CanadaPriceProvider {
  searchAll(request: CanadaPriceRequest): Promise<{
    offers: readonly RetailOfferData[];
    outcomes: readonly SourceOutcomeSummary[];
  }>;
}

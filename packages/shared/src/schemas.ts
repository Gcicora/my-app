/**
 * Runtime validation schemas.
 *
 * Anything crossing a trust boundary — the OpenAI vision response, a barcode
 * database payload, a shopping-search result, persisted local state — is parsed
 * through one of these before it reaches the engine. Static types alone would
 * let a malformed provider response reach the money code.
 */

import { z } from 'zod';
import { ALL_CATEGORIES, PROVINCE_CODES, US_STATE_CODES, type ProductCategory } from './domain';

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

export const uuidSchema = z.string().uuid();
export const isoInstantSchema = z.string().datetime({ offset: true });
/** Calendar date, no time component — used for FX observation dates. */
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const confidenceSchema = z.number().min(0).max(1);
export const provinceCodeSchema = z.enum(PROVINCE_CODES);
export const usStateCodeSchema = z.enum(US_STATE_CODES);
export const currencyCodeSchema = z.enum(['CAD', 'USD']);
export const categorySchema = z.enum(ALL_CATEGORIES as [ProductCategory, ...ProductCategory[]]);

/** A positive price in major units. Negative and non-finite values are rejected. */
export const priceMajorSchema = z
  .number()
  .finite('Price must be a number')
  .nonnegative('Price cannot be negative')
  .max(1_000_000, 'Price is implausibly large');

/** Money as stored and transported: integer minor units plus a currency. */
export const moneySchema = z.object({
  currency: currencyCodeSchema,
  minor: z.number().int(),
});

/**
 * Barcode: 8-14 digits covers UPC-E (8), EAN-8 (8), UPC-A (12), EAN-13 (13)
 * and GTIN-14. Checksum validation lives in `barcode.ts`.
 */
export const barcodeSchema = z
  .string()
  .trim()
  .regex(/^\d{8,14}$/, 'Barcode must be 8 to 14 digits');

export const packageSizeSchema = z.object({
  quantity: z.number().positive(),
  unit: z.string().min(1),
});

/* ------------------------------------------------------------------ */
/* Vision extraction (OpenAI Structured Outputs contract)              */
/* ------------------------------------------------------------------ */

/**
 * Exactly the shape requested from the vision model. Every field is nullable by
 * design: the model is instructed to return null rather than guess, and this
 * schema enforces that a missing value stays missing instead of becoming "".
 */
export const visionEvidenceSchema = z.object({
  field: z.string(),
  observedText: z.string(),
});

export const visionExtractionSchema = z.object({
  productName: z.string().nullable(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  variant: z.string().nullable(),
  barcode: z.string().nullable(),
  packageQuantity: z.number().nullable(),
  packageUnit: z.string().nullable(),
  shelfPriceUsd: z.number().nullable(),
  salePriceUsd: z.number().nullable(),
  regularPriceUsd: z.number().nullable(),
  retailer: z.string().nullable(),
  category: z.string().nullable(),
  subcategory: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  currency: z.enum(['USD', 'CAD', 'UNKNOWN']),
  confidence: z.number().min(0).max(1),
  warnings: z.array(z.string()),
  evidence: z.array(visionEvidenceSchema),
});

export type VisionExtraction = z.infer<typeof visionExtractionSchema>;

/**
 * JSON Schema handed to the OpenAI Structured Outputs API. Kept adjacent to the
 * Zod schema above so the two cannot drift; `vision-contract.test.ts` asserts
 * the property sets match exactly.
 */
export const VISION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'productName',
    'brand',
    'model',
    'variant',
    'barcode',
    'packageQuantity',
    'packageUnit',
    'shelfPriceUsd',
    'salePriceUsd',
    'regularPriceUsd',
    'retailer',
    'category',
    'subcategory',
    'countryOfOrigin',
    'currency',
    'confidence',
    'warnings',
    'evidence',
  ],
  properties: {
    productName: { type: ['string', 'null'] },
    brand: { type: ['string', 'null'] },
    model: { type: ['string', 'null'] },
    variant: { type: ['string', 'null'] },
    barcode: { type: ['string', 'null'] },
    packageQuantity: { type: ['number', 'null'] },
    packageUnit: { type: ['string', 'null'] },
    shelfPriceUsd: { type: ['number', 'null'] },
    salePriceUsd: { type: ['number', 'null'] },
    regularPriceUsd: { type: ['number', 'null'] },
    retailer: { type: ['string', 'null'] },
    category: { type: ['string', 'null'] },
    subcategory: { type: ['string', 'null'] },
    countryOfOrigin: { type: ['string', 'null'] },
    currency: { type: 'string', enum: ['USD', 'CAD', 'UNKNOWN'] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    warnings: { type: 'array', items: { type: 'string' } },
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'observedText'],
        properties: {
          field: { type: 'string' },
          observedText: { type: 'string' },
        },
      },
    },
  },
} as const;

/* ------------------------------------------------------------------ */
/* Receipt extraction                                                  */
/* ------------------------------------------------------------------ */

export const receiptLineSchema = z.object({
  description: z.string().nullable(),
  quantity: z.number().nullable(),
  unitPriceUsd: z.number().nullable(),
  discountUsd: z.number().nullable(),
  lineTotalUsd: z.number().nullable(),
  confidence: confidenceSchema,
});

export const receiptExtractionSchema = z.object({
  retailer: z.string().nullable(),
  purchasedAt: z.string().nullable(),
  currency: z.enum(['USD', 'CAD', 'UNKNOWN']),
  subtotal: z.number().nullable(),
  salesTax: z.number().nullable(),
  total: z.number().nullable(),
  lines: z.array(receiptLineSchema),
  confidence: confidenceSchema,
  warnings: z.array(z.string()),
});

export type ReceiptExtraction = z.infer<typeof receiptExtractionSchema>;

export const RECEIPT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'retailer',
    'purchasedAt',
    'currency',
    'subtotal',
    'salesTax',
    'total',
    'lines',
    'confidence',
    'warnings',
  ],
  properties: {
    retailer: { type: ['string', 'null'] },
    purchasedAt: { type: ['string', 'null'] },
    currency: { type: 'string', enum: ['USD', 'CAD', 'UNKNOWN'] },
    subtotal: { type: ['number', 'null'] },
    salesTax: { type: ['number', 'null'] },
    total: { type: ['number', 'null'] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    warnings: { type: 'array', items: { type: 'string' } },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'description',
          'quantity',
          'unitPriceUsd',
          'discountUsd',
          'lineTotalUsd',
          'confidence',
        ],
        properties: {
          description: { type: ['string', 'null'] },
          quantity: { type: ['number', 'null'] },
          unitPriceUsd: { type: ['number', 'null'] },
          discountUsd: { type: ['number', 'null'] },
          lineTotalUsd: { type: ['number', 'null'] },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
    },
  },
} as const;

/* ------------------------------------------------------------------ */
/* Product identification                                              */
/* ------------------------------------------------------------------ */

export const productLookupSchema = z.object({
  barcode: z.string(),
  name: z.string().nullable(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  variant: z.string().nullable(),
  category: categorySchema,
  rawCategory: z.string().nullable(),
  packageSize: packageSizeSchema.nullable(),
  imageUrls: z.array(z.string().url()),
  countryOfOrigin: z.string().nullable(),
});

export type ProductLookup = z.infer<typeof productLookupSchema>;

/* ------------------------------------------------------------------ */
/* Exchange rate                                                       */
/* ------------------------------------------------------------------ */

export const exchangeRateSnapshotSchema = z.object({
  id: uuidSchema,
  /** Reference USD→CAD rate as published, before any card markup. */
  baseUsdCadRateNano: z.number().int().positive(),
  /** The date the observation refers to (may be earlier than retrievedAt). */
  observationDate: isoDateSchema,
  retrievedAt: isoInstantSchema,
  provider: z.string(),
  /** True when the observation date is older than the requested date. */
  isFallbackObservation: z.boolean(),
  kind: z.enum(['official_reference', 'user_entered', 'demo']),
});

export type ExchangeRateSnapshotData = z.infer<typeof exchangeRateSnapshotSchema>;

/* ------------------------------------------------------------------ */
/* U.S. sales tax                                                      */
/* ------------------------------------------------------------------ */

export const salesTaxEstimateSchema = z.object({
  stateCode: usStateCodeSchema,
  zipCode: z.string().nullable(),
  city: z.string().nullable(),
  stateRateNano: z.number().int().min(0),
  countyRateNano: z.number().int().min(0),
  cityRateNano: z.number().int().min(0),
  specialRateNano: z.number().int().min(0),
  combinedRateNano: z.number().int().min(0),
  taxability: z.enum(['taxable', 'exempt', 'reduced', 'unknown']),
  /** Categories such as clothing are exempt in some states below a threshold. */
  exemptionThresholdMinor: z.number().int().nullable(),
  source: z.string(),
  confidence: confidenceSchema,
  effectiveDate: isoDateSchema.nullable(),
  /** True when this is a state-level average rather than a resolved local rate. */
  isStateLevelApproximation: z.boolean(),
});

export type SalesTaxEstimateData = z.infer<typeof salesTaxEstimateSchema>;

/* ------------------------------------------------------------------ */
/* Canadian retail offers                                              */
/* ------------------------------------------------------------------ */

export const matchTierSchema = z.enum([
  'exact_upc',
  'exact_model',
  'brand_title_size',
  'brand_close_title',
  'similar_only',
]);

/**
 * How much weight an offer's origin earns in the baseline consensus.
 *
 * This is about *independence and directness*, not brand quality. A price read
 * from the retailer's own feed is a primary observation; the same price seen
 * through an aggregator is second-hand and may itself be stale or mis-attributed.
 */
export const sourceTrustSchema = z.enum([
  /** Direct from the retailer's own API or licensed feed (Amazon.ca, Walmart.ca). */
  'primary_retailer',
  /** A search aggregator reporting someone else's listing (Google Shopping). */
  'aggregator',
  /** Open community data (Open Food Facts Open Prices). */
  'community',
  /** The user typed a price they can see. Authoritative for their intent. */
  'user',
  /** Bundled sample data. Never contributes to a real baseline. */
  'demo',
]);

export type SourceTrust = z.infer<typeof sourceTrustSchema>;

export const retailOfferSchema = z.object({
  id: uuidSchema,
  retailer: z.string(),
  title: z.string(),
  priceCadMinor: z.number().int().nonnegative(),
  shippingCadMinor: z.number().int().nonnegative().nullable(),
  availability: z.enum(['in_stock', 'out_of_stock', 'unknown']),
  packageSize: packageSizeSchema.nullable(),
  url: z.string().url().nullable(),
  retrievedAt: isoInstantSchema,
  matchTier: matchTierSchema,
  matchScore: confidenceSchema,
  /** i18n key explaining why this matched, e.g. `match.exactUpc`. */
  matchExplanationKey: z.string(),
  source: z.string(),
  /**
   * Stable identifier of the *source system*, distinct from `source` which may
   * carry per-request metadata. Two offers sharing a `sourceId` are NOT
   * independent corroboration of each other.
   */
  sourceId: z.string().default('unknown'),
  sourceTrust: sourceTrustSchema.default('aggregator'),
  isDemoData: z.boolean(),
});

export type RetailOfferData = z.infer<typeof retailOfferSchema>;

/* ------------------------------------------------------------------ */
/* Persisted app state                                                 */
/* ------------------------------------------------------------------ */

export const travellerSchema = z.object({
  id: uuidSchema,
  displayName: z.string().min(1),
  /** Organisational only — it does not change the exemption amount. */
  kind: z.enum(['adult', 'dependent']),
});

export const tripSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1),
  departureAt: isoInstantSchema,
  returnAt: isoInstantSchema.nullable(),
  provinceCode: provinceCodeSchema,
  usStateCodes: z.array(usStateCodeSchema),
  travellers: z.array(travellerSchema).min(1),
  cardMarkupPercent: z.number().min(0).max(20),
  exchangeRateSnapshot: exchangeRateSnapshotSchema.nullable(),
  ruleVersionId: z.string(),
  createdAt: isoInstantSchema,
  updatedAt: isoInstantSchema,
  deletedAt: isoInstantSchema.nullable(),
});

export type TripData = z.infer<typeof tripSchema>;

export const productDraftSchema = z.object({
  name: z.string().min(1, 'A product name is required'),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  variant: z.string().nullable(),
  barcode: z.string().nullable(),
  category: categorySchema,
  packageSize: packageSizeSchema.nullable(),
  countryOfOrigin: z.string().nullable(),
  retailer: z.string().nullable(),
  notes: z.string().nullable(),
});

export type ProductDraft = z.infer<typeof productDraftSchema>;

export const basketItemSchema = z.object({
  id: uuidSchema,
  tripId: uuidSchema,
  travellerId: uuidSchema,
  product: productDraftSchema,
  quantity: z.number().int().positive(),
  usShelfPriceUsdMinor: z.number().int().nonnegative(),
  usSalePriceUsdMinor: z.number().int().nonnegative().nullable(),
  usStateCode: usStateCodeSchema,
  zipCode: z.string().nullable(),
  manualSalesTaxRateNano: z.number().int().min(0).nullable(),
  canadianPriceCadMinor: z.number().int().nonnegative().nullable(),
  canadianRetailer: z.string().nullable(),
  selectedOfferId: uuidSchema.nullable(),
  offers: z.array(retailOfferSchema),
  salesTaxEstimate: salesTaxEstimateSchema.nullable(),
  hasReceipt: z.boolean(),
  createdAt: isoInstantSchema,
  updatedAt: isoInstantSchema,
  deletedAt: isoInstantSchema.nullable(),
});

export type BasketItemData = z.infer<typeof basketItemSchema>;

export const appSettingsSchema = z.object({
  language: z.enum(['en', 'fr', 'system']),
  themePreference: z.enum(['light', 'dark', 'system']),
  timeFormat: z.enum(['12h', '24h', 'system']),
  provinceCode: provinceCodeSchema,
  defaultUsStateCode: usStateCodeSchema,
  cardMarkupPercent: z.number().min(0).max(20),
  minSavingsCadMinor: z.number().int().nonnegative(),
  minSavingsPercent: z.number().min(0).max(100),
  demoMode: z.boolean(),
  analyticsEnabled: z.boolean(),
  manualExchangeRateNano: z.number().int().positive().nullable(),
  reducedMotion: z.boolean(),
});

export type AppSettingsData = z.infer<typeof appSettingsSchema>;

export const scanRecordSchema = z.object({
  id: uuidSchema,
  kind: z.enum(['barcode', 'photo', 'manual', 'receipt']),
  barcode: z.string().nullable(),
  createdAt: isoInstantSchema,
  product: productDraftSchema.nullable(),
  resultSummary: z
    .object({
      verdict: z.enum(['BUY', 'MAYBE', 'SKIP', 'BLOCKED']),
      savingsCadMinor: z.number().int(),
      savingsPercent: z.number().nullable(),
    })
    .nullable(),
});

export type ScanRecordData = z.infer<typeof scanRecordSchema>;

/* ------------------------------------------------------------------ */
/* Parsing helper                                                      */
/* ------------------------------------------------------------------ */

export interface ParseFailure {
  readonly ok: false;
  /** Field path → message, ready for inline form errors. */
  readonly errors: Readonly<Record<string, string>>;
}

export type ParseOutcome<T> = { readonly ok: true; readonly value: T } | ParseFailure;

/**
 * Parses without throwing, flattening Zod issues into a path→message map that
 * the form layer can render inline next to the offending input.
 */
export function safeParse<T>(schema: z.ZodType<T>, input: unknown): ParseOutcome<T> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { ok: true, value: result.data };
  }
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join('.') || '_root';
    if (!(path in errors)) errors[path] = issue.message;
  }
  return { ok: false, errors };
}

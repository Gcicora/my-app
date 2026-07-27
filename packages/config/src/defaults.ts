/**
 * Tunable defaults for the decision engine.
 *
 * Everything here is user-overridable in Settings. The engine never reads these
 * constants directly — they are passed in as explicit inputs so that tests can
 * pin thresholds without mutating global state.
 */

/** Verdict thresholds. See `calculation-engine/src/verdict.ts`. */
export const DEFAULT_VERDICT_THRESHOLDS = {
  /** Minimum absolute saving, in CAD cents, required for a BUY verdict. */
  minSavingsCadMinor: 1000, // C$10.00
  /** Minimum saving as a percentage of the Canadian checkout total, for a BUY verdict. */
  minSavingsPercent: 10,
  /**
   * Confidence at or above which a BUY may be issued. Below this, the best a
   * result can achieve is MAYBE, no matter how large the apparent saving.
   */
  minConfidenceForBuy: 0.6,
  /**
   * Relative uncertainty band. If the customs low/high spread exceeds this
   * fraction of the estimated saving, the verdict is downgraded to MAYBE
   * because the border charge alone could flip the outcome.
   */
  uncertaintyBandFraction: 0.5,
} as const;

export type VerdictThresholds = typeof DEFAULT_VERDICT_THRESHOLDS;

/** Foreign-exchange defaults. */
export const DEFAULT_FX = {
  /**
   * Typical Canadian credit-card foreign-transaction fee. Editable from 0 upward
   * in Settings — cards with no FX fee should be set to 0.
   */
  cardMarkupPercent: 2.5,
  /** Above this age, a cached rate is presented as stale in the UI. */
  staleAfterHours: 36,
} as const;

/** Personal-exemption defaults. */
export const DEFAULT_TRIP = {
  /** Fallback province when the user has not chosen one. */
  provinceCode: 'QC',
  /** Demo focus: Quebec residents shopping in Vermont / New York. */
  defaultUsStateCode: 'VT',
} as const;

/** Limits applied to uploads and lookups, mirrored server-side. */
export const LIMITS = {
  /** Max image bytes accepted by the vision endpoint (after client compression). */
  maxImageBytes: 4 * 1024 * 1024,
  /** Longest edge, in px, that images are resized to before upload. */
  maxImageEdgePx: 1600,
  /** JPEG quality used when compressing before upload. */
  imageCompressionQuality: 0.7,
  /** Accepted upload mime types. */
  allowedImageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] as const,
  /** Requests per window, per client, for expensive endpoints. */
  rateLimit: {
    visionRequestsPerHour: 30,
    barcodeRequestsPerHour: 120,
    pricingRequestsPerHour: 120,
  },
  /** Debounce for repeated barcode reads of the same value, in ms. */
  barcodeDuplicateSuppressionMs: 2500,
  /** How long a cached barcode lookup stays fresh. */
  barcodeCacheTtlHours: 24 * 30,
} as const;

/** Feature flags. All default to the safe/offline-capable option. */
export const DEFAULT_FEATURES = {
  demoMode: true,
  analyticsEnabled: false,
  telemetryEnabled: false,
  allowUnaccompaniedGoodsGuidance: true,
} as const;

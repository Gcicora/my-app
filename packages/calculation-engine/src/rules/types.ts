/**
 * Rule-set types.
 *
 * Every legally-meaningful number in BorderWorth lives in a RuleSet, never in a
 * component and never inline in a formula. A RuleSet is immutable and carries
 * its own provenance, so any result can be traced back to the exact table and
 * verification date that produced it.
 *
 * To update rules: add a new RuleSet with a new `id`, do not edit a published
 * one. See docs/CALCULATION-RULES.md § Rule update process.
 */

import type { ProvinceCode, SupportedCategory } from '@borderworth/shared';

export interface RuleSource {
  /** Human-readable name of the authority, e.g. "CBSA Memorandum D2-3-1". */
  readonly name: string;
  /** Canonical URL of the primary source. */
  readonly url: string;
  /** YYYY-MM-DD the value was last checked against the source. */
  readonly lastVerifiedAt: string;
  /**
   * How the check was performed. `direct` = the source page was fetched and read.
   * `search_summary` = verified via search results citing the source because the
   * build environment's network policy blocked the domain. Anything not `direct`
   * must be re-verified before a production release.
   */
  readonly verificationMethod: 'direct' | 'search_summary';
}

/* ------------------------------------------------------------------ */
/* Personal exemption                                                  */
/* ------------------------------------------------------------------ */

/** A single exemption tier keyed on minimum absence. */
export interface ExemptionTier {
  /** Tariff item this tier corresponds to, for traceability. */
  readonly tariffItem: string;
  /** Inclusive lower bound of absence, in hours. */
  readonly minHours: number;
  /** Exemption amount per eligible traveller, in CAD minor units. */
  readonly allowanceCadMinor: number;
  /**
   * True when exceeding the allowance forfeits the entire exemption rather than
   * taxing only the excess. This is the 24-hour C$200 cliff.
   */
  readonly isAllOrNothing: boolean;
  /** Whether goods must be in the traveller's possession on arrival. */
  readonly requiresGoodsToAccompany: boolean;
  /** i18n key for the tier's description. */
  readonly labelKey: string;
}

export interface ExemptionRules {
  readonly tiers: readonly ExemptionTier[];
  readonly source: RuleSource;
}

/* ------------------------------------------------------------------ */
/* Canadian sales tax                                                  */
/* ------------------------------------------------------------------ */

export interface ProvincialTaxRule {
  readonly provinceCode: ProvinceCode;
  /** i18n key for the province name. */
  readonly nameKey: string;
  /** Federal GST portion, in percent. Zero in HST provinces (rolled into HST). */
  readonly federalRatePercent: number;
  /** Provincial portion: PST, QST, RST, or the provincial part of HST. */
  readonly provincialRatePercent: number;
  /** Which regime applies — affects labelling and border collection. */
  readonly regime: 'GST_ONLY' | 'GST_PST' | 'HST';
  /** Label shown for the provincial portion, e.g. `QST`, `PST`, `RST`. */
  readonly provincialLabel: string | null;
  /**
   * Whether CBSA collects the provincial portion at the border for casual goods
   * imported by returning residents of this province (per Memorandum D2-3-6).
   * When false, only GST is collected at the border.
   */
  readonly borderCollectsProvincial: boolean;
  readonly effectiveDate: string;
}

export interface CanadianTaxRules {
  readonly provinces: Readonly<Record<ProvinceCode, ProvincialTaxRule>>;
  readonly source: RuleSource;
}

/* ------------------------------------------------------------------ */
/* Duty                                                                */
/* ------------------------------------------------------------------ */

/**
 * Duty treatment for one category. Rates are ranges because a shopper cannot
 * determine the exact tariff line from a shelf, and asserting a single rate
 * would be false precision.
 */
export interface DutyRule {
  readonly category: SupportedCategory;
  /** Lowest plausible MFN rate for the category, in percent. */
  readonly mfnLowPercent: number;
  /** Highest plausible MFN rate for the category, in percent. */
  readonly mfnHighPercent: number;
  /** Rate when the goods qualify as CUSMA-originating. Normally 0. */
  readonly cusmaPercent: number;
  /**
   * True when goods in this category may attract surtaxes or special measures
   * (steel, aluminium, certain automotive) that this engine does not model.
   * Surfaces a "verify current rules" warning rather than silently omitting them.
   */
  readonly mayAttractSurtax: boolean;
  /** i18n key with a short plain-language note for the breakdown screen. */
  readonly noteKey: string;
}

export interface DutyRules {
  readonly categories: Readonly<Record<SupportedCategory, DutyRule>>;
  readonly source: RuleSource;
}

/* ------------------------------------------------------------------ */
/* Rule set                                                            */
/* ------------------------------------------------------------------ */

export interface RuleSet {
  /** Stable identifier recorded on every result, e.g. `2026.07.0`. */
  readonly id: string;
  /** YYYY-MM-DD this rule set takes effect. */
  readonly effectiveDate: string;
  readonly exemption: ExemptionRules;
  readonly canadianTax: CanadianTaxRules;
  readonly duty: DutyRules;
  /**
   * Free-text caveats shown in the app's "about these rules" section. i18n keys.
   */
  readonly disclaimerKeys: readonly string[];
}

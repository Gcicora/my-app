/**
 * Single-item calculation.
 *
 * Chains the whole pipeline for one product and produces every field the result
 * screen displays. Pure: no I/O, no formatting, no React. All provider data is
 * passed in already-resolved.
 *
 * Pipeline:
 *   U.S. shelf price
 *     → discount           → usTaxableSubtotal
 *     → U.S. sales tax     → usCheckoutTotalUsd
 *     → FX @ effective     → usCheckoutTotalCad
 *     → exemption + duty   → estimatedAllInUsPurchaseCad
 *     → vs Canadian price  → savings → verdict
 */

import {
  type Confidence,
  type Money,
  type ProvinceCode,
  type SalesTaxEstimateData,
  type SupportedCategory,
  type UsStateCode,
  type PackageSize,
  type CountryOfOrigin,
  type CusmaEligibility,
  add,
  combineConfidence,
  rateToDecimal,
} from '@borderworth/shared';
import { type EffectiveRate, convertUsdToCad } from './fx';
import { type UsCheckoutBreakdown, computeUsCheckout } from './us-sales-tax';
import {
  type CanadianTaxBreakdown,
  type CanadianTaxability,
  computeCanadianTax,
  defaultTaxabilityForCategory,
} from './canadian-tax';
import { type CustomsEstimate, customsUncertaintySpread, estimateCustoms } from './customs';
import { type EvaluatedOffer, comparisonConfidence } from './comparison';
import type { BaselineValidation } from './baseline';
import {
  type Verdict,
  type VerdictResult,
  type VerdictThresholdsInput,
  computeVerdict,
} from './verdict';
import type { RuleSet } from './rules';

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

export interface ItemCalculationInput {
  readonly product: {
    readonly name: string;
    readonly brand: string | null;
    readonly model: string | null;
    readonly category: SupportedCategory;
    readonly packageSize: PackageSize | null;
    readonly countryOfOrigin: CountryOfOrigin | null;
    readonly cusmaEligibility?: CusmaEligibility;
  };
  readonly quantity: number;
  readonly unitShelfPriceUsd: Money;
  readonly unitSalePriceUsd?: Money | null;
  readonly usStateCode: UsStateCode;
  readonly salesTaxEstimate: SalesTaxEstimateData;
  readonly exchangeRate: EffectiveRate;
  readonly provinceCode: ProvinceCode;

  /**
   * Portion of this item's CAD value covered by the traveller's personal
   * exemption. Supplied by the trip calculation, which alone knows the whole
   * basket. For a standalone estimate, pass zero.
   */
  readonly exemptValueCad: Money;
  /** Portion assessed for duty and import taxes. */
  readonly dutiableValueCad: Money;
  /** True when adding this item forfeits a 24-hour C$200 exemption. */
  readonly exemptionCliffTriggered: boolean;

  /** The Canadian offer chosen to drive the comparison, or null. */
  readonly selectedOffer: EvaluatedOffer | null;
  /** A price the user typed in themselves; wins over `selectedOffer`. */
  readonly manualCanadianPriceCad?: Money | null;
  /**
   * Cross-source consensus over all Canadian offers. Used as the baseline when
   * the user has neither typed a price nor picked a specific offer — a
   * corroborated consensus is a better default than any single listing.
   */
  readonly baseline?: BaselineValidation | null;
  readonly canadianTaxability?: CanadianTaxability;

  readonly thresholds: VerdictThresholdsInput;
  readonly ruleSet: RuleSet;
  /** Confidence in the product identification itself (barcode/vision/manual). */
  readonly identificationConfidence: Confidence;
  /** Confidence in the sales-tax rate. */
  readonly salesTaxConfidence: Confidence;
}

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

export interface ItemCalculation {
  /* U.S. side */
  readonly usShelfPriceUsd: Money;
  readonly usDiscountUsd: Money;
  readonly usTaxableSubtotalUsd: Money;
  readonly usSalesTaxUsd: Money;
  readonly usCheckoutTotalUsd: Money;

  /* Conversion */
  readonly baseUsdCadRate: number;
  readonly cardMarkupPercent: number;
  readonly effectiveUsdCadRate: number;
  readonly usCheckoutTotalCad: Money;

  /* Border */
  readonly estimatedBorderDutyCad: Money;
  readonly estimatedCanadianImportTaxesCad: Money;
  readonly estimatedSurtaxCad: Money;
  readonly estimatedBorderTotalCad: Money;
  readonly estimatedAllInUsPurchaseCad: Money;

  /* Canadian side */
  readonly canadianShelfPriceCad: Money | null;
  readonly canadianSalesTaxCad: Money | null;
  readonly canadianCheckoutTotalCad: Money | null;
  readonly canadianSource: 'manual' | 'offer' | 'baseline' | 'none';

  /* Comparison */
  readonly estimatedSavingsCad: Money;
  readonly estimatedSavingsPercent: number | null;
  readonly verdict: Verdict;
  readonly verdictResult: VerdictResult;

  /** Which baseline drove the comparison, when one was validated. */
  readonly baseline: BaselineValidation | null;

  /* Supporting detail */
  readonly usBreakdown: UsCheckoutBreakdown;
  readonly canadianTaxBreakdown: CanadianTaxBreakdown | null;
  readonly customs: CustomsEstimate;
  readonly overallConfidence: Confidence;
  readonly ruleVersionId: string;
  readonly exchangeRateObservationDate: string;
  readonly calculatedAt: string;
}

export class ItemCalculationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ItemCalculationError';
  }
}

/* ------------------------------------------------------------------ */
/* Calculation                                                         */
/* ------------------------------------------------------------------ */

export function calculateItem(input: ItemCalculationInput): ItemCalculation {
  const {
    product,
    quantity,
    unitShelfPriceUsd,
    unitSalePriceUsd,
    salesTaxEstimate,
    exchangeRate,
    provinceCode,
    exemptValueCad,
    dutiableValueCad,
    selectedOffer,
    manualCanadianPriceCad,
    thresholds,
    ruleSet,
    identificationConfidence,
    salesTaxConfidence,
  } = input;

  /* --- 1. U.S. checkout --- */
  const usBreakdown = computeUsCheckout({
    unitShelfPrice: unitShelfPriceUsd,
    unitSalePrice: unitSalePriceUsd,
    quantity,
    taxEstimate: salesTaxEstimate,
  });

  /* --- 2. Convert to CAD at the effective (marked-up) rate --- */
  const usCheckoutTotalCad = convertUsdToCad(usBreakdown.checkoutTotal, exchangeRate);

  /* --- 3. Border charges on the dutiable portion --- */
  const taxability = input.canadianTaxability ?? defaultTaxabilityForCategory(product.category);
  const customs = estimateCustoms({
    provinceCode,
    category: product.category,
    dutiableValueCad,
    declaredValueCad: usCheckoutTotalCad,
    exemptValueCad,
    countryOfOrigin: product.countryOfOrigin,
    cusmaEligibility: product.cusmaEligibility,
    taxability,
    quantity,
    ruleSet,
  });

  const estimatedAllInUsPurchaseCad = add(usCheckoutTotalCad, customs.expected.total);

  /* --- 4. Canadian comparison --- */
  const baseline = input.baseline ?? null;
  const { canadianShelfPriceCad, canadianSource } = resolveCanadianPrice(
    manualCanadianPriceCad,
    selectedOffer,
    baseline,
  );

  let canadianTaxBreakdown: CanadianTaxBreakdown | null = null;
  let canadianCheckoutTotalCad: Money | null = null;
  if (canadianShelfPriceCad !== null) {
    canadianTaxBreakdown = computeCanadianTax(
      canadianShelfPriceCad,
      provinceCode,
      ruleSet,
      taxability,
    );
    canadianCheckoutTotalCad = add(canadianShelfPriceCad, canadianTaxBreakdown.total);
  }

  /* --- 5. Confidence --- */
  // Multiplicative, not averaged: the chain is only as good as its weakest link.
  const overallConfidence = combineConfidence(
    identificationConfidence,
    salesTaxConfidence,
    customs.confidence,
    canadianComparisonConfidence(canadianSource, selectedOffer, baseline),
  );

  /* --- 6. Verdict --- */
  const verdictResult = computeVerdict({
    allInUsCostCad: estimatedAllInUsPurchaseCad,
    canadianCheckoutCad: canadianCheckoutTotalCad,
    confidence: overallConfidence,
    customsUncertaintyCad: customsUncertaintySpread(customs),
    thresholds,
    signals: {
      hasCanadianComparison: canadianCheckoutTotalCad !== null,
      comparisonIsExact:
        canadianSource === 'manual' ||
        // A corroborated cross-source consensus counts as exact: independent
        // sources agreeing on a price is stronger evidence than one listing.
        (canadianSource === 'baseline' && baseline?.status === 'corroborated') ||
        selectedOffer?.matchTier === 'exact_upc' ||
        selectedOffer?.matchTier === 'exact_model',
      countryOfOriginKnown:
        product.countryOfOrigin !== null && product.countryOfOrigin !== 'UNKNOWN',
      salesTaxIsApproximate: usBreakdown.isApproximate,
      exchangeRateIsStale: exchangeRate.isStale,
      exchangeRateIsFallbackObservation: exchangeRate.isFallbackObservation,
      exemptionCliffTriggered: input.exemptionCliffTriggered,
      baselineStatus: canadianSource === 'baseline' ? (baseline?.status ?? null) : null,
    },
  });

  return {
    usShelfPriceUsd: usBreakdown.shelfSubtotal,
    usDiscountUsd: usBreakdown.discount,
    usTaxableSubtotalUsd: usBreakdown.taxableSubtotal,
    usSalesTaxUsd: usBreakdown.salesTax,
    usCheckoutTotalUsd: usBreakdown.checkoutTotal,

    baseUsdCadRate: rateToDecimal(exchangeRate.baseRate),
    cardMarkupPercent: exchangeRate.cardMarkupPercent,
    effectiveUsdCadRate: rateToDecimal(exchangeRate.effectiveRate),
    usCheckoutTotalCad,

    estimatedBorderDutyCad: customs.expected.duty,
    estimatedCanadianImportTaxesCad: add(customs.expected.gstHst, customs.expected.pstQst),
    estimatedSurtaxCad: customs.expected.surtax,
    estimatedBorderTotalCad: customs.expected.total,
    estimatedAllInUsPurchaseCad,

    canadianShelfPriceCad,
    canadianSalesTaxCad: canadianTaxBreakdown?.total ?? null,
    canadianCheckoutTotalCad,
    canadianSource,
    baseline,

    estimatedSavingsCad: verdictResult.savingsCad,
    estimatedSavingsPercent: verdictResult.savingsPercent,
    verdict: verdictResult.verdict,
    verdictResult,

    usBreakdown,
    canadianTaxBreakdown,
    customs,
    overallConfidence,
    ruleVersionId: ruleSet.id,
    exchangeRateObservationDate: exchangeRate.observationDate,
    calculatedAt: new Date().toISOString(),
  };
}

/**
 * Chooses the Canadian baseline, in strict precedence order:
 *
 *   1. A price the user typed. They are standing in front of a Canadian shelf;
 *      they know better than any API.
 *   2. An offer the user explicitly selected. They looked at the listings and
 *      picked the one that matches.
 *   3. The cross-source consensus. Better than any single listing, because
 *      independent agreement is what makes a price trustworthy.
 *   4. Nothing — which yields MAYBE, never a false BUY.
 */
function resolveCanadianPrice(
  manual: Money | null | undefined,
  selectedOffer: EvaluatedOffer | null,
  baseline: BaselineValidation | null,
): {
  canadianShelfPriceCad: Money | null;
  canadianSource: 'manual' | 'offer' | 'baseline' | 'none';
} {
  if (manual && manual.minor >= 0) {
    if (manual.currency !== 'CAD') {
      throw new ItemCalculationError('Manual Canadian price must be in CAD');
    }
    return { canadianShelfPriceCad: manual, canadianSource: 'manual' };
  }
  if (selectedOffer) {
    return { canadianShelfPriceCad: selectedOffer.landedPriceCad, canadianSource: 'offer' };
  }
  if (baseline && baseline.consensusPriceCad !== null) {
    return { canadianShelfPriceCad: baseline.consensusPriceCad, canadianSource: 'baseline' };
  }
  return { canadianShelfPriceCad: null, canadianSource: 'none' };
}

/**
 * Confidence contributed by whichever Canadian baseline was used.
 *
 * A corroborated consensus can exceed any single offer's score, because the
 * agreement itself is evidence the single offer cannot provide.
 */
function canadianComparisonConfidence(
  source: 'manual' | 'offer' | 'baseline' | 'none',
  selectedOffer: EvaluatedOffer | null,
  baseline: BaselineValidation | null,
): number {
  switch (source) {
    case 'manual':
      return 0.95;
    case 'offer':
      return comparisonConfidence(selectedOffer);
    case 'baseline':
      return baseline?.confidence ?? 0;
    default:
      return 0;
  }
}

/**
 * Declared value of an item for exemption purposes: the U.S. checkout total
 * converted to CAD. Exposed separately because the trip calculation needs it
 * before it can allocate exemptions and thus before `calculateItem` can run.
 */
export function declaredValueCad(
  unitShelfPriceUsd: Money,
  unitSalePriceUsd: Money | null | undefined,
  quantity: number,
  salesTaxEstimate: SalesTaxEstimateData,
  exchangeRate: EffectiveRate,
): Money {
  const breakdown = computeUsCheckout({
    unitShelfPrice: unitShelfPriceUsd,
    unitSalePrice: unitSalePriceUsd,
    quantity,
    taxEstimate: salesTaxEstimate,
  });
  return convertUsdToCad(breakdown.checkoutTotal, exchangeRate);
}

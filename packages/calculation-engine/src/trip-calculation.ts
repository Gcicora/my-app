/**
 * Trip-basket calculation.
 *
 * Resolves the ordering problem at the heart of the product: an item's border
 * cost depends on how much exemption is left, which depends on every other item
 * in the basket. So this runs in two passes:
 *
 *   Pass 1 — value every item in CAD (no exemption needed) and hand the whole
 *            basket to the exemption engine.
 *   Pass 2 — with each traveller's exempt/dutiable split known, allocate that
 *            split across their items and compute each item's full result.
 *
 * Allocation within a traveller is by declared value, in descending order:
 * exemption is applied to the most expensive items first, which is both what a
 * traveller would rationally declare and the allocation that minimises total
 * duty. Ties are broken by item id for determinism.
 */

import {
  type Money,
  type ProvinceCode,
  type SalesTaxEstimateData,
  type SupportedCategory,
  type UsStateCode,
  type PackageSize,
  type CountryOfOrigin,
  type CusmaEligibility,
  type Confidence,
  add,
  cad,
  clampAtZero,
  min,
  subtract,
  sum,
  zero,
} from '@borderworth/shared';
import type { EffectiveRate } from './fx';
import {
  type ExemptionBasketItem,
  type ExemptionResult,
  type TravellerExemption,
  calculateExemptions,
} from './exemption';
import { type ItemCalculation, calculateItem, declaredValueCad } from './item-calculation';
import { type EvaluatedOffer, toBaselineObservations } from './comparison';
import { type BaselineValidation, validateBaseline } from './baseline';
import type { CanadianTaxability } from './canadian-tax';
import type { VerdictThresholdsInput } from './verdict';
import type { RuleSet } from './rules';

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

export interface TripBasketItemInput {
  readonly id: string;
  readonly travellerId: string;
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
  readonly selectedOffer: EvaluatedOffer | null;
  /**
   * Every ranked Canadian offer for this item. Supplying these lets the engine
   * compute a cross-source consensus baseline; supplying only `selectedOffer`
   * limits the comparison to that one listing.
   */
  readonly evaluatedOffers?: readonly EvaluatedOffer[];
  readonly manualCanadianPriceCad?: Money | null;
  readonly canadianTaxability?: CanadianTaxability;
  readonly identificationConfidence: Confidence;
  readonly salesTaxConfidence: Confidence;
  /** Whether the goods will be with the traveller at the border. */
  readonly accompanies: boolean;
  readonly hasReceipt: boolean;
}

export interface TripCalculationInput {
  readonly departureAt: string | Date;
  readonly returnAt: string | Date;
  readonly provinceCode: ProvinceCode;
  readonly travellers: readonly {
    id: string;
    displayName: string;
    kind: 'adult' | 'dependent';
  }[];
  readonly items: readonly TripBasketItemInput[];
  readonly exchangeRate: EffectiveRate;
  readonly thresholds: VerdictThresholdsInput;
  readonly ruleSet: RuleSet;
}

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

export interface TripBasketItemResult {
  readonly itemId: string;
  readonly travellerId: string;
  readonly declaredValueCad: Money;
  readonly exemptShareCad: Money;
  readonly dutiableShareCad: Money;
  readonly calculation: ItemCalculation;
  /** Cross-source validation of the Canadian baseline, when offers were supplied. */
  readonly baseline: BaselineValidation | null;
  readonly hasReceipt: boolean;
  /** True when this item needs user attention before the total can be trusted. */
  readonly requiresReview: boolean;
  readonly reviewReasonKeys: readonly string[];
}

export interface TripSummary {
  readonly totalSpentUsd: Money;
  readonly totalSpentCad: Money;
  readonly totalDeclaredValueCad: Money;
  readonly estimatedBorderChargesCad: Money;
  readonly estimatedCanadianEquivalentCad: Money;
  readonly estimatedTripSavingsCad: Money;
  readonly estimatedTripSavingsPercent: number | null;
  readonly itemsRequiringReview: number;
  readonly itemsWithReceipts: number;
  readonly itemCount: number;
}

export interface TripCalculation {
  readonly exemption: ExemptionResult;
  readonly perTraveller: readonly TravellerExemption[];
  readonly items: readonly TripBasketItemResult[];
  readonly summary: TripSummary;
  readonly exchangeRate: EffectiveRate;
  readonly ruleVersionId: string;
  readonly calculatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Calculation                                                         */
/* ------------------------------------------------------------------ */

export function calculateTrip(input: TripCalculationInput): TripCalculation {
  const { items, exchangeRate, provinceCode, thresholds, ruleSet } = input;

  /* --- Pass 1: value everything, then allocate exemptions --- */
  const declaredValues = new Map<string, Money>();
  const exemptionItems: ExemptionBasketItem[] = items.map((item) => {
    const value = declaredValueCad(
      item.unitShelfPriceUsd,
      item.unitSalePriceUsd,
      item.quantity,
      item.salesTaxEstimate,
      exchangeRate,
    );
    declaredValues.set(item.id, value);
    return {
      itemId: item.id,
      travellerId: item.travellerId,
      declaredValueCad: value,
      accompanies: item.accompanies,
      description: item.product.name,
    };
  });

  const exemption = calculateExemptions({
    departureAt: input.departureAt,
    returnAt: input.returnAt,
    travellers: input.travellers,
    items: exemptionItems,
    provinceCode,
    ruleSet,
  });

  /* --- Pass 2: split each traveller's exemption across their items --- */
  const allocation = allocateExemptionAcrossItems(
    exemption.perTraveller,
    items,
    declaredValues,
  );

  const results: TripBasketItemResult[] = items.map((item) => {
    const declared = declaredValues.get(item.id) ?? zero('CAD');
    const share = allocation.get(item.id) ?? {
      exempt: zero('CAD'),
      dutiable: declared,
    };
    const travellerExemption = exemption.perTraveller.find(
      (t) => t.travellerId === item.travellerId,
    );

    // Validate the Canadian baseline across every source that returned an
    // offer. Skipped when the user typed a price or picked a specific listing —
    // in both cases they have already made the choice a consensus would make.
    const baseline =
      item.manualCanadianPriceCad || item.selectedOffer || !item.evaluatedOffers?.length
        ? null
        : validateBaseline(toBaselineObservations(item.evaluatedOffers));

    const calculation = calculateItem({
      product: item.product,
      quantity: item.quantity,
      unitShelfPriceUsd: item.unitShelfPriceUsd,
      unitSalePriceUsd: item.unitSalePriceUsd,
      usStateCode: item.usStateCode,
      salesTaxEstimate: item.salesTaxEstimate,
      exchangeRate,
      provinceCode,
      exemptValueCad: share.exempt,
      dutiableValueCad: share.dutiable,
      exemptionCliffTriggered: travellerExemption?.exemptionForfeited ?? false,
      selectedOffer: item.selectedOffer,
      baseline,
      manualCanadianPriceCad: item.manualCanadianPriceCad,
      canadianTaxability: item.canadianTaxability,
      thresholds,
      ruleSet,
      identificationConfidence: item.identificationConfidence,
      salesTaxConfidence: item.salesTaxConfidence,
    });

    const reviewReasonKeys = collectReviewReasons(item, calculation);

    return {
      itemId: item.id,
      travellerId: item.travellerId,
      declaredValueCad: declared,
      exemptShareCad: share.exempt,
      dutiableShareCad: share.dutiable,
      calculation,
      baseline,
      hasReceipt: item.hasReceipt,
      requiresReview: reviewReasonKeys.length > 0,
      reviewReasonKeys,
    };
  });

  return {
    exemption,
    perTraveller: exemption.perTraveller,
    items: results,
    summary: summarize(results),
    exchangeRate,
    ruleVersionId: ruleSet.id,
    calculatedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Exemption allocation                                                */
/* ------------------------------------------------------------------ */

interface ItemShare {
  readonly exempt: Money;
  readonly dutiable: Money;
}

/**
 * Distributes each traveller's exempt amount across their own items.
 *
 * Only ever operates within a single traveller's item list, which is what makes
 * cross-traveller pooling structurally impossible rather than merely discouraged.
 */
function allocateExemptionAcrossItems(
  perTraveller: readonly TravellerExemption[],
  items: readonly TripBasketItemInput[],
  declaredValues: ReadonlyMap<string, Money>,
): Map<string, ItemShare> {
  const allocation = new Map<string, ItemShare>();

  for (const traveller of perTraveller) {
    const ownItems = items
      .filter((item) => item.travellerId === traveller.travellerId)
      .sort((a, b) => {
        const aValue = declaredValues.get(a.id)?.minor ?? 0;
        const bValue = declaredValues.get(b.id)?.minor ?? 0;
        if (bValue !== aValue) return bValue - aValue;
        return a.id.localeCompare(b.id);
      });

    let remainingExempt = traveller.exemptAmount;

    for (const item of ownItems) {
      const declared = declaredValues.get(item.id) ?? zero('CAD');
      const exempt = min(declared, remainingExempt);
      const dutiable = clampAtZero(subtract(declared, exempt));
      remainingExempt = clampAtZero(subtract(remainingExempt, exempt));
      allocation.set(item.id, { exempt, dutiable });
    }
  }

  return allocation;
}

/* ------------------------------------------------------------------ */
/* Review flags and summary                                            */
/* ------------------------------------------------------------------ */

function collectReviewReasons(
  item: TripBasketItemInput,
  calculation: ItemCalculation,
): readonly string[] {
  const reasons: string[] = [];
  if (calculation.canadianSource === 'none') {
    reasons.push('review.noCanadianPrice');
  }
  if (calculation.baseline?.status === 'conflicting') {
    reasons.push('review.baselineConflicting');
  }
  if (calculation.baseline?.status === 'single_source') {
    reasons.push('review.baselineSingleSource');
  }
  if (!item.product.countryOfOrigin || item.product.countryOfOrigin === 'UNKNOWN') {
    reasons.push('review.unknownOrigin');
  }
  if (calculation.usBreakdown.isApproximate) {
    reasons.push('review.approximateSalesTax');
  }
  if (calculation.customs.isRange) {
    reasons.push('review.dutyIsRange');
  }
  if (!item.hasReceipt) {
    reasons.push('review.noReceipt');
  }
  return reasons;
}

function summarize(results: readonly TripBasketItemResult[]): TripSummary {
  const totalSpentUsd = sum(
    results.map((r) => r.calculation.usCheckoutTotalUsd),
    'USD',
  );
  const totalSpentCad = sum(
    results.map((r) => r.calculation.usCheckoutTotalCad),
    'CAD',
  );
  const estimatedBorderChargesCad = sum(
    results.map((r) => r.calculation.estimatedBorderTotalCad),
    'CAD',
  );
  // Only items that actually have a Canadian comparison contribute to the
  // savings figure; including items with no baseline would silently treat
  // "unknown" as "zero saving" and understate or overstate the total.
  const comparable = results.filter((r) => r.calculation.canadianCheckoutTotalCad !== null);
  const estimatedCanadianEquivalentCad = sum(
    comparable.map((r) => r.calculation.canadianCheckoutTotalCad as Money),
    'CAD',
  );
  const comparableAllInCad = sum(
    comparable.map((r) => r.calculation.estimatedAllInUsPurchaseCad),
    'CAD',
  );
  const estimatedTripSavingsCad = subtract(estimatedCanadianEquivalentCad, comparableAllInCad);
  const estimatedTripSavingsPercent =
    estimatedCanadianEquivalentCad.minor === 0
      ? null
      : (estimatedTripSavingsCad.minor / estimatedCanadianEquivalentCad.minor) * 100;

  return {
    totalSpentUsd,
    totalSpentCad,
    totalDeclaredValueCad: sum(
      results.map((r) => r.declaredValueCad),
      'CAD',
    ),
    estimatedBorderChargesCad,
    estimatedCanadianEquivalentCad,
    estimatedTripSavingsCad,
    estimatedTripSavingsPercent,
    itemsRequiringReview: results.filter((r) => r.requiresReview).length,
    itemsWithReceipts: results.filter((r) => r.hasReceipt).length,
    itemCount: results.length,
  };
}

/** Total all-in trip cost in CAD — display helper. */
export function tripAllInCad(calculation: TripCalculation): Money {
  return add(calculation.summary.totalSpentCad, calculation.summary.estimatedBorderChargesCad);
}

/** Remaining exemption headroom for one traveller. */
export function remainingFor(calculation: TripCalculation, travellerId: string): Money {
  const traveller = calculation.perTraveller.find((t) => t.travellerId === travellerId);
  return traveller?.remaining ?? cad(0);
}

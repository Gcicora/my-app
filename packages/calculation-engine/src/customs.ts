/**
 * Duty and Canadian import-tax estimation.
 *
 * The governing constraint: a shopper standing in a store cannot determine a
 * product's tariff classification or its country of origin with certainty, and
 * both change the answer. So this engine reports a RANGE whenever a fact is
 * unknown, and never asserts a precise duty rate it cannot justify.
 *
 * Specifically:
 *   - Origin known + CUSMA-eligible  → duty 0, narrow range, high confidence.
 *   - Origin known + not eligible    → MFN low..high for the category.
 *   - Origin unknown                 → 0 (best case, CUSMA) .. MFN high
 *                                      (worst case), and confidence is cut so
 *                                      the verdict cannot reach BUY on it alone.
 *
 * Where a category may attract steel/aluminium/automotive surtaxes, that is
 * flagged explicitly rather than silently omitted from the estimate.
 */

import {
  type Money,
  type ProvinceCode,
  type SupportedCategory,
  add,
  cad,
  clampConfidence,
  multiplyByRate,
  rateFromPercent,
  subtract,
  zero,
  type CountryOfOrigin,
  type CusmaEligibility,
  UNKNOWN_ORIGIN,
  inferCusmaEligibility,
} from '@borderworth/shared';
import { type CanadianTaxability, computeBorderTax, getProvinceRule } from './canadian-tax';
import type { DutyRule, RuleSet } from './rules';

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

export interface CustomsEstimateInput {
  readonly provinceCode: ProvinceCode;
  readonly category: SupportedCategory;
  /**
   * Value on which duty is assessed, in CAD. This is the portion of the item's
   * value that exceeds the traveller's personal exemption — the exemption
   * engine decides this, not this module.
   */
  readonly dutiableValueCad: Money;
  /** Full declared value, used for context in the explanation. */
  readonly declaredValueCad: Money;
  /** Exempt portion, for the breakdown display. */
  readonly exemptValueCad: Money;
  readonly countryOfOrigin: CountryOfOrigin | null;
  /** Explicit CUSMA claim, when the user knows. Otherwise inferred from origin. */
  readonly cusmaEligibility?: CusmaEligibility;
  readonly taxability?: CanadianTaxability;
  readonly quantity: number;
  readonly ruleSet: RuleSet;
}

/* ------------------------------------------------------------------ */
/* Outputs                                                             */
/* ------------------------------------------------------------------ */

export type CustomsAssumptionCode =
  | 'originUnknown'
  | 'cusmaAssumed'
  | 'cusmaNotEligible'
  | 'mfnRangeApplied'
  | 'mayAttractSurtax'
  | 'provincialTaxNotCollectedAtBorder'
  | 'zeroRatedGoods'
  | 'withinExemption';

export interface CustomsAssumption {
  readonly code: CustomsAssumptionCode;
  readonly params?: Readonly<Record<string, string | number>>;
}

/** One scenario of the estimate — the low or the high end. */
export interface CustomsScenario {
  readonly dutyRatePercent: number;
  readonly duty: Money;
  readonly gstHst: Money;
  readonly pstQst: Money;
  readonly surtax: Money;
  readonly total: Money;
}

export interface CustomsEstimate {
  readonly exemptValue: Money;
  readonly dutiableValue: Money;
  /** Best case for the shopper. */
  readonly low: CustomsScenario;
  /** Worst case for the shopper. */
  readonly high: CustomsScenario;
  /**
   * The figure used in the verdict. Equal to `high` when facts are uncertain —
   * BorderWorth errs toward overstating border cost rather than producing a
   * false BUY.
   */
  readonly expected: CustomsScenario;
  /** True when low and high differ, i.e. the estimate is genuinely a range. */
  readonly isRange: boolean;
  readonly assumptions: readonly CustomsAssumption[];
  readonly confidence: number;
  readonly ruleVersionId: string;
  readonly sourceName: string;
  readonly sourceLastVerifiedAt: string;
  /** i18n key for the mandatory "this is an estimate" disclaimer. */
  readonly disclaimerKey: 'customs.disclaimer';
}

export class CustomsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CustomsError';
  }
}

/* ------------------------------------------------------------------ */
/* Estimation                                                          */
/* ------------------------------------------------------------------ */

export function estimateCustoms(input: CustomsEstimateInput): CustomsEstimate {
  const {
    provinceCode,
    category,
    dutiableValueCad,
    exemptValueCad,
    countryOfOrigin,
    taxability = 'standard',
    ruleSet,
  } = input;

  if (dutiableValueCad.currency !== 'CAD') {
    throw new CustomsError(
      `Dutiable value must be in CAD, received ${dutiableValueCad.currency}`,
    );
  }
  if (dutiableValueCad.minor < 0) {
    throw new CustomsError('Dutiable value cannot be negative');
  }

  const dutyRule = ruleSet.duty.categories[category];
  if (!dutyRule) {
    throw new CustomsError(`No duty rule for category ${category}`);
  }

  const eligibility =
    input.cusmaEligibility ?? inferCusmaEligibility(countryOfOrigin ?? UNKNOWN_ORIGIN);

  const assumptions: CustomsAssumption[] = [];
  const { lowPercent, highPercent, confidence } = resolveDutyRange(
    dutyRule,
    eligibility,
    assumptions,
  );

  if (dutyRule.mayAttractSurtax) {
    assumptions.push({
      code: 'mayAttractSurtax',
      params: { category },
    });
  }

  const provinceRule = getProvinceRule(ruleSet, provinceCode);
  if (!provinceRule.borderCollectsProvincial && provinceRule.provincialRatePercent > 0) {
    assumptions.push({
      code: 'provincialTaxNotCollectedAtBorder',
      params: { province: provinceCode },
    });
  }
  if (taxability !== 'standard') {
    assumptions.push({ code: 'zeroRatedGoods', params: { category } });
  }
  if (dutiableValueCad.minor === 0) {
    assumptions.push({ code: 'withinExemption' });
  }

  const low = buildScenario(dutiableValueCad, lowPercent, provinceCode, ruleSet, taxability);
  const high = buildScenario(dutiableValueCad, highPercent, provinceCode, ruleSet, taxability);
  const isRange = low.total.minor !== high.total.minor;

  return {
    exemptValue: exemptValueCad,
    dutiableValue: dutiableValueCad,
    low,
    high,
    // Conservative by design: the verdict uses the worst case.
    expected: high,
    isRange,
    assumptions,
    confidence: clampConfidence(confidence),
    ruleVersionId: ruleSet.id,
    sourceName: ruleSet.duty.source.name,
    sourceLastVerifiedAt: ruleSet.duty.source.lastVerifiedAt,
    disclaimerKey: 'customs.disclaimer',
  };
}

/**
 * Determines the duty-rate range and how much to trust it.
 *
 * The unknown-origin case is the important one: it spans 0% (if the goods turn
 * out to be CUSMA-originating) to the category's MFN high, and drops confidence
 * to 0.35 — below the BUY threshold — so an unknown-origin item can never
 * produce a confident BUY on duty grounds alone.
 */
function resolveDutyRange(
  rule: DutyRule,
  eligibility: CusmaEligibility,
  assumptions: CustomsAssumption[],
): { lowPercent: number; highPercent: number; confidence: number } {
  switch (eligibility) {
    case 'eligible':
      assumptions.push({ code: 'cusmaAssumed', params: { ratePercent: rule.cusmaPercent } });
      return {
        lowPercent: rule.cusmaPercent,
        highPercent: rule.cusmaPercent,
        confidence: 0.85,
      };

    case 'not_eligible':
      assumptions.push({
        code: 'cusmaNotEligible',
        params: { lowPercent: rule.mfnLowPercent, highPercent: rule.mfnHighPercent },
      });
      if (rule.mfnLowPercent !== rule.mfnHighPercent) {
        assumptions.push({
          code: 'mfnRangeApplied',
          params: { lowPercent: rule.mfnLowPercent, highPercent: rule.mfnHighPercent },
        });
      }
      return {
        lowPercent: rule.mfnLowPercent,
        highPercent: rule.mfnHighPercent,
        // A known-ineligible origin with a single MFN rate is quite certain;
        // a wide range is less so.
        confidence: rule.mfnLowPercent === rule.mfnHighPercent ? 0.8 : 0.6,
      };

    case 'unknown':
    default:
      assumptions.push({
        code: 'originUnknown',
        params: { lowPercent: rule.cusmaPercent, highPercent: rule.mfnHighPercent },
      });
      return {
        lowPercent: rule.cusmaPercent,
        highPercent: rule.mfnHighPercent,
        // Deliberately below DEFAULT_VERDICT_THRESHOLDS.minConfidenceForBuy.
        confidence: rule.mfnHighPercent === 0 ? 0.75 : 0.35,
      };
  }
}

function buildScenario(
  dutiableValue: Money,
  dutyRatePercent: number,
  provinceCode: ProvinceCode,
  ruleSet: RuleSet,
  taxability: CanadianTaxability,
): CustomsScenario {
  const duty = multiplyByRate(dutiableValue, rateFromPercent(dutyRatePercent));

  // Surtax is not modelled numerically — the applicable measures change often
  // and applying a guessed rate would be worse than flagging the uncertainty.
  // `mayAttractSurtax` in the rule table drives the warning instead.
  const surtax = zero('CAD');

  const borderTax = computeBorderTax(dutiableValue, duty, provinceCode, ruleSet, taxability);

  // HST is a single harmonized tax, so it is reported on one line rather than
  // split into a federal and a provincial component the user never sees on a
  // real CBSA receipt.
  const isHst = borderTax.regime === 'HST';

  return {
    dutyRatePercent,
    duty,
    gstHst: isHst ? borderTax.total : borderTax.federal,
    pstQst: isHst ? zero('CAD') : borderTax.provincial,
    surtax,
    total: add(add(duty, borderTax.total), surtax),
  };
}

/** Spread between the worst and best case — used by the verdict uncertainty rule. */
export function customsUncertaintySpread(estimate: CustomsEstimate): Money {
  return subtract(estimate.high.total, estimate.low.total);
}

/** Zero-charge estimate, used when an item sits entirely within the exemption. */
export function noCustomsCharge(ruleSet: RuleSet, exemptValue: Money): CustomsEstimate {
  const emptyScenario: CustomsScenario = {
    dutyRatePercent: 0,
    duty: cad(0),
    gstHst: cad(0),
    pstQst: cad(0),
    surtax: cad(0),
    total: cad(0),
  };
  return {
    exemptValue,
    dutiableValue: cad(0),
    low: emptyScenario,
    high: emptyScenario,
    expected: emptyScenario,
    isRange: false,
    assumptions: [{ code: 'withinExemption' }],
    confidence: 0.9,
    ruleVersionId: ruleSet.id,
    sourceName: ruleSet.duty.source.name,
    sourceLastVerifiedAt: ruleSet.duty.source.lastVerifiedAt,
    disclaimerKey: 'customs.disclaimer',
  };
}

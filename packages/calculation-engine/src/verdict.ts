/**
 * Verdict logic.
 *
 * The verdict is deliberately conservative and asymmetric: it is much worse to
 * tell someone BUY when the item is not actually cheaper than to tell them
 * MAYBE when it is. Every uncertainty therefore degrades a BUY toward MAYBE,
 * and nothing upgrades a SKIP.
 *
 * Rules, applied in order:
 *   SKIP  — U.S. all-in cost >= Canadian after-tax cost.
 *   MAYBE — no Canadian comparison at all (never a BUY on an unknown baseline).
 *   MAYBE — saving is positive but below either threshold.
 *   MAYBE — confidence below the BUY floor.
 *   MAYBE — the customs low/high spread could flip the result.
 *   BUY   — everything above passed.
 */

import {
  type Confidence,
  type ConfidenceBand,
  type Money,
  confidenceBand,
  greaterThanOrEqual,
  isPositive,
  percentOf,
  subtract,
} from '@borderworth/shared';

export type Verdict = 'BUY' | 'MAYBE' | 'SKIP' | 'BLOCKED';

/**
 * Thresholds are passed in rather than read from config, so tests can pin them
 * and users can override them in Settings without the engine knowing about
 * either mechanism.
 */
export interface VerdictThresholdsInput {
  readonly minSavingsCadMinor: number;
  readonly minSavingsPercent: number;
  readonly minConfidenceForBuy: number;
  readonly uncertaintyBandFraction: number;
}

export type VerdictReasonCode =
  | 'noSavings'
  | 'savingsBelowAmountThreshold'
  | 'savingsBelowPercentThreshold'
  | 'goodPriceSmallSaving'
  | 'noCanadianComparison'
  | 'canadianComparisonNotExact'
  | 'lowConfidence'
  | 'unknownCountryOfOrigin'
  | 'borderChargesUncertain'
  | 'approximateSalesTax'
  | 'exchangeRateStale'
  | 'exchangeRateFallbackDate'
  | 'exemptionCliffTriggered'
  | 'baselineCorroborated'
  | 'baselineSingleSource'
  | 'baselineConflicting'
  | 'meetsAllThresholds';

export interface VerdictReason {
  readonly code: VerdictReasonCode;
  readonly severity: 'info' | 'warning' | 'critical';
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface VerdictInput {
  /** All-in U.S. cost in CAD, including border charges. */
  readonly allInUsCostCad: Money;
  /** Canadian after-tax cost. `null` when no comparison exists. */
  readonly canadianCheckoutCad: Money | null;
  readonly confidence: Confidence;
  /** Spread between the worst and best border-charge scenario. */
  readonly customsUncertaintyCad: Money;
  readonly thresholds: VerdictThresholdsInput;
  /** Signals that individually force a MAYBE ceiling. */
  readonly signals: {
    readonly hasCanadianComparison: boolean;
    readonly comparisonIsExact: boolean;
    readonly countryOfOriginKnown: boolean;
    readonly salesTaxIsApproximate: boolean;
    readonly exchangeRateIsStale: boolean;
    readonly exchangeRateIsFallbackObservation: boolean;
    readonly exemptionCliffTriggered: boolean;
    /**
     * Cross-source agreement on the Canadian baseline. `null` when no baseline
     * validation ran (manual price, or a single explicitly-chosen offer).
     */
    readonly baselineStatus:
      'corroborated' | 'single_source' | 'conflicting' | 'insufficient' | null;
  };
}

export interface VerdictResult {
  readonly verdict: Verdict;
  readonly savingsCad: Money;
  /** `null` when the Canadian baseline is zero or absent. */
  readonly savingsPercent: number | null;
  readonly reasons: readonly VerdictReason[];
  readonly confidence: Confidence;
  readonly confidenceBand: ConfidenceBand;
  /** True when the customs spread alone exceeds the estimated saving. */
  readonly resultCouldFlip: boolean;
}

export function computeVerdict(input: VerdictInput): VerdictResult {
  const {
    allInUsCostCad,
    canadianCheckoutCad,
    confidence,
    customsUncertaintyCad,
    thresholds,
    signals,
  } = input;

  const reasons: VerdictReason[] = [];

  /* --- No Canadian baseline: never a BUY, never a SKIP --- */
  if (canadianCheckoutCad === null || !signals.hasCanadianComparison) {
    reasons.push({ code: 'noCanadianComparison', severity: 'warning' });
    appendContextReasons(reasons, signals, confidence, thresholds);
    return {
      verdict: 'MAYBE',
      savingsCad: { currency: 'CAD', minor: 0 },
      savingsPercent: null,
      reasons,
      confidence,
      confidenceBand: confidenceBand(confidence),
      resultCouldFlip: true,
    };
  }

  const savingsCad = subtract(canadianCheckoutCad, allInUsCostCad);
  // Division-by-zero safe: percentOf returns null for a zero baseline.
  const savingsPercent = percentOf(savingsCad, canadianCheckoutCad);
  const resultCouldFlip =
    isPositive(savingsCad) &&
    customsUncertaintyCad.minor >
      Math.round(savingsCad.minor * thresholds.uncertaintyBandFraction);

  /* --- SKIP: the U.S. option is not cheaper --- */
  if (!isPositive(savingsCad)) {
    reasons.push({
      code: 'noSavings',
      severity: 'critical',
      params: { savingsMinor: savingsCad.minor },
    });
    appendContextReasons(reasons, signals, confidence, thresholds);
    return {
      verdict: 'SKIP',
      savingsCad,
      savingsPercent,
      reasons,
      confidence,
      confidenceBand: confidenceBand(confidence),
      resultCouldFlip,
    };
  }

  /* --- Savings are positive: decide between BUY and MAYBE --- */
  const meetsAmount = greaterThanOrEqual(savingsCad, {
    currency: 'CAD',
    minor: thresholds.minSavingsCadMinor,
  });
  const meetsPercent =
    savingsPercent !== null && savingsPercent >= thresholds.minSavingsPercent;
  const meetsConfidence = confidence >= thresholds.minConfidenceForBuy;

  let downgraded = false;

  if (!meetsAmount) {
    reasons.push({
      code: 'savingsBelowAmountThreshold',
      severity: 'info',
      params: { thresholdMinor: thresholds.minSavingsCadMinor, savingsMinor: savingsCad.minor },
    });
    downgraded = true;
  }
  if (!meetsPercent) {
    reasons.push({
      code: 'savingsBelowPercentThreshold',
      severity: 'info',
      params: {
        thresholdPercent: thresholds.minSavingsPercent,
        savingsPercent: savingsPercent ?? 0,
      },
    });
    downgraded = true;
  }
  if (!meetsAmount || !meetsPercent) {
    reasons.push({ code: 'goodPriceSmallSaving', severity: 'info' });
  }
  if (!meetsConfidence) {
    reasons.push({
      code: 'lowConfidence',
      severity: 'warning',
      params: { confidence, threshold: thresholds.minConfidenceForBuy },
    });
    downgraded = true;
  }
  if (resultCouldFlip) {
    reasons.push({
      code: 'borderChargesUncertain',
      severity: 'warning',
      params: { spreadMinor: customsUncertaintyCad.minor, savingsMinor: savingsCad.minor },
    });
    downgraded = true;
  }
  if (!signals.comparisonIsExact) {
    reasons.push({ code: 'canadianComparisonNotExact', severity: 'warning' });
    downgraded = true;
  }
  if (!signals.countryOfOriginKnown) {
    reasons.push({ code: 'unknownCountryOfOrigin', severity: 'warning' });
    downgraded = true;
  }
  if (signals.exemptionCliffTriggered) {
    reasons.push({ code: 'exemptionCliffTriggered', severity: 'critical' });
    downgraded = true;
  }

  /* --- Cross-source baseline agreement --- */
  // When independent sources disagree about the Canadian price, the saving is
  // not knowable, so the verdict is capped at MAYBE no matter how large the
  // apparent gap. A single source is usable but unverified.
  if (signals.baselineStatus === 'conflicting') {
    reasons.push({ code: 'baselineConflicting', severity: 'warning' });
    downgraded = true;
  } else if (signals.baselineStatus === 'single_source') {
    reasons.push({ code: 'baselineSingleSource', severity: 'info' });
  } else if (signals.baselineStatus === 'corroborated') {
    reasons.push({ code: 'baselineCorroborated', severity: 'info' });
  }

  appendContextReasons(reasons, signals, confidence, thresholds);

  if (!downgraded) {
    reasons.unshift({ code: 'meetsAllThresholds', severity: 'info' });
  }

  return {
    verdict: downgraded ? 'MAYBE' : 'BUY',
    savingsCad,
    savingsPercent,
    reasons,
    confidence,
    confidenceBand: confidenceBand(confidence),
    resultCouldFlip,
  };
}

/**
 * Adds informational reasons that describe data quality but do not by
 * themselves change the verdict.
 */
function appendContextReasons(
  reasons: VerdictReason[],
  signals: VerdictInput['signals'],
  _confidence: Confidence,
  _thresholds: VerdictThresholdsInput,
): void {
  if (signals.salesTaxIsApproximate) {
    reasons.push({ code: 'approximateSalesTax', severity: 'info' });
  }
  if (signals.exchangeRateIsStale) {
    reasons.push({ code: 'exchangeRateStale', severity: 'warning' });
  }
  if (signals.exchangeRateIsFallbackObservation) {
    reasons.push({ code: 'exchangeRateFallbackDate', severity: 'info' });
  }
}

/** Result returned when a regulated category blocks the calculation entirely. */
export function blockedVerdict(): VerdictResult {
  return {
    verdict: 'BLOCKED',
    savingsCad: { currency: 'CAD', minor: 0 },
    savingsPercent: null,
    reasons: [],
    confidence: 0,
    confidenceBand: 'low',
    resultCouldFlip: false,
  };
}

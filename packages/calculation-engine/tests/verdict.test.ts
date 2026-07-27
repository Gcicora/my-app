import { describe, expect, it } from 'vitest';
import { cad } from '@borderworth/shared';
import { computeVerdict, type VerdictInput } from '../src/verdict';
import { THRESHOLDS } from './helpers';

const CONFIDENT_SIGNALS: VerdictInput['signals'] = {
  hasCanadianComparison: true,
  comparisonIsExact: true,
  countryOfOriginKnown: true,
  salesTaxIsApproximate: false,
  exchangeRateIsStale: false,
  exchangeRateIsFallbackObservation: false,
  exemptionCliffTriggered: false,
  baselineStatus: null,
};

function verdict(overrides: Partial<VerdictInput> = {}) {
  return computeVerdict({
    allInUsCostCad: cad(10_000),
    canadianCheckoutCad: cad(15_000),
    confidence: 0.9,
    customsUncertaintyCad: cad(0),
    thresholds: THRESHOLDS,
    signals: CONFIDENT_SIGNALS,
    ...overrides,
  });
}

describe('BUY', () => {
  it('issues BUY when every threshold is met', () => {
    const result = verdict();
    expect(result.verdict).toBe('BUY');
    // C$150 Canadian vs C$100 all-in U.S. → C$50 saved, 33.3%.
    expect(result.savingsCad.minor).toBe(5_000);
    expect(result.savingsPercent).toBeCloseTo(33.333, 2);
    expect(result.reasons[0].code).toBe('meetsAllThresholds');
  });
});

describe('SKIP', () => {
  it('issues SKIP when the U.S. cost equals the Canadian cost', () => {
    const result = verdict({ canadianCheckoutCad: cad(10_000) });
    expect(result.verdict).toBe('SKIP');
    expect(result.savingsCad.minor).toBe(0);
  });

  it('issues SKIP when the U.S. cost is higher', () => {
    const result = verdict({ canadianCheckoutCad: cad(9_000) });
    expect(result.verdict).toBe('SKIP');
    expect(result.savingsCad.minor).toBe(-1_000);
    expect(result.reasons.map((r) => r.code)).toContain('noSavings');
  });

  it('issues SKIP even when confidence is low — a loss is a loss', () => {
    const result = verdict({ canadianCheckoutCad: cad(9_000), confidence: 0.1 });
    expect(result.verdict).toBe('SKIP');
  });
});

describe('MAYBE', () => {
  it('downgrades when the saving is below the C$10 minimum', () => {
    // C$105 vs C$100 → C$5 saved, but 4.76% and under C$10.
    const result = verdict({ canadianCheckoutCad: cad(10_500) });
    expect(result.verdict).toBe('MAYBE');
    expect(result.reasons.map((r) => r.code)).toContain('savingsBelowAmountThreshold');
    expect(result.reasons.map((r) => r.code)).toContain('goodPriceSmallSaving');
  });

  it('downgrades when the saving is below the 10% minimum', () => {
    // C$1,050 vs C$1,000 → C$50 saved (over C$10) but only 4.76%.
    const result = verdict({
      allInUsCostCad: cad(100_000),
      canadianCheckoutCad: cad(105_000),
    });
    expect(result.verdict).toBe('MAYBE');
    expect(result.reasons.map((r) => r.code)).toContain('savingsBelowPercentThreshold');
  });

  it('downgrades when confidence is below the BUY floor', () => {
    const result = verdict({ confidence: 0.4 });
    expect(result.verdict).toBe('MAYBE');
    expect(result.reasons.map((r) => r.code)).toContain('lowConfidence');
  });

  it('downgrades when the country of manufacture is unknown', () => {
    const result = verdict({
      signals: { ...CONFIDENT_SIGNALS, countryOfOriginKnown: false },
    });
    expect(result.verdict).toBe('MAYBE');
    expect(result.reasons.map((r) => r.code)).toContain('unknownCountryOfOrigin');
  });

  it('downgrades when the Canadian comparison is not the exact model', () => {
    const result = verdict({ signals: { ...CONFIDENT_SIGNALS, comparisonIsExact: false } });
    expect(result.verdict).toBe('MAYBE');
    expect(result.reasons.map((r) => r.code)).toContain('canadianComparisonNotExact');
  });

  it('downgrades when border-charge uncertainty could flip the result', () => {
    // C$50 saving with a C$40 spread between the best and worst duty case.
    const result = verdict({ customsUncertaintyCad: cad(4_000) });
    expect(result.verdict).toBe('MAYBE');
    expect(result.resultCouldFlip).toBe(true);
    expect(result.reasons.map((r) => r.code)).toContain('borderChargesUncertain');
  });

  it('tolerates a small uncertainty band', () => {
    // C$50 saving with a C$5 spread — well inside the band.
    const result = verdict({ customsUncertaintyCad: cad(500) });
    expect(result.verdict).toBe('BUY');
    expect(result.resultCouldFlip).toBe(false);
  });

  it('downgrades when the exemption cliff was triggered', () => {
    const result = verdict({
      signals: { ...CONFIDENT_SIGNALS, exemptionCliffTriggered: true },
    });
    expect(result.verdict).toBe('MAYBE');
    expect(result.reasons.map((r) => r.code)).toContain('exemptionCliffTriggered');
  });
});

describe('missing Canadian comparison', () => {
  it('returns MAYBE, never a false BUY', () => {
    const result = verdict({
      canadianCheckoutCad: null,
      signals: { ...CONFIDENT_SIGNALS, hasCanadianComparison: false },
    });
    expect(result.verdict).toBe('MAYBE');
    expect(result.savingsPercent).toBeNull();
    expect(result.reasons.map((r) => r.code)).toContain('noCanadianComparison');
  });

  it('returns MAYBE even when the U.S. price is obviously excellent', () => {
    const result = verdict({
      allInUsCostCad: cad(100),
      canadianCheckoutCad: null,
      signals: { ...CONFIDENT_SIGNALS, hasCanadianComparison: false },
    });
    expect(result.verdict).toBe('MAYBE');
  });
});

describe('division by zero', () => {
  it('reports a null percentage against a zero Canadian baseline', () => {
    const result = verdict({ allInUsCostCad: cad(0), canadianCheckoutCad: cad(0) });
    expect(result.savingsPercent).toBeNull();
    expect(result.verdict).toBe('SKIP');
    expect(Number.isFinite(result.savingsCad.minor)).toBe(true);
  });
});

describe('data-quality context', () => {
  it('reports an approximate sales-tax rate without changing the verdict', () => {
    const result = verdict({ signals: { ...CONFIDENT_SIGNALS, salesTaxIsApproximate: true } });
    expect(result.verdict).toBe('BUY');
    expect(result.reasons.map((r) => r.code)).toContain('approximateSalesTax');
  });

  it('reports a stale exchange rate', () => {
    const result = verdict({ signals: { ...CONFIDENT_SIGNALS, exchangeRateIsStale: true } });
    expect(result.reasons.map((r) => r.code)).toContain('exchangeRateStale');
  });

  it('reports a most-recent-business-day exchange rate', () => {
    const result = verdict({
      signals: { ...CONFIDENT_SIGNALS, exchangeRateIsFallbackObservation: true },
    });
    expect(result.reasons.map((r) => r.code)).toContain('exchangeRateFallbackDate');
  });
});

describe('configurable thresholds', () => {
  it('honours a user-raised minimum saving', () => {
    const strict = { ...THRESHOLDS, minSavingsCadMinor: 10_000 };
    const result = verdict({ thresholds: strict });
    expect(result.verdict).toBe('MAYBE');
  });

  it('honours a user-lowered minimum percentage', () => {
    const lenient = { ...THRESHOLDS, minSavingsPercent: 1 };
    const result = verdict({
      allInUsCostCad: cad(100_000),
      canadianCheckoutCad: cad(105_000),
      thresholds: lenient,
    });
    expect(result.verdict).toBe('BUY');
  });
});

describe('confidence banding', () => {
  it('reports a band alongside the numeric confidence', () => {
    expect(verdict({ confidence: 0.9 }).confidenceBand).toBe('high');
    expect(verdict({ confidence: 0.5 }).confidenceBand).toBe('medium');
    expect(verdict({ confidence: 0.2 }).confidenceBand).toBe('low');
  });
});

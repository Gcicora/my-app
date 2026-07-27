/**
 * Shared test fixtures.
 *
 * Values here are deliberately explicit rather than derived, so a change in the
 * engine cannot quietly change what a test asserts against.
 */

import {
  type SalesTaxEstimateData,
  type ExchangeRateSnapshotData,
  rateFromPercent,
  rateFromDecimal,
} from '@borderworth/shared';
import { type EffectiveRate, computeEffectiveRate } from '../src/fx';
import type { VerdictThresholdsInput } from '../src/verdict';

export const FIXED_NOW = new Date('2026-07-27T15:00:00.000Z');

export const THRESHOLDS: VerdictThresholdsInput = {
  minSavingsCadMinor: 1000,
  minSavingsPercent: 10,
  minConfidenceForBuy: 0.6,
  uncertaintyBandFraction: 0.5,
};

/** Reference rate used across tests: 1 USD = 1.3600 CAD. */
export const BASE_RATE_DECIMAL = 1.36;

export function makeSnapshot(
  overrides: Partial<ExchangeRateSnapshotData> = {},
): ExchangeRateSnapshotData {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    baseUsdCadRateNano: rateFromDecimal(BASE_RATE_DECIMAL),
    observationDate: '2026-07-27',
    retrievedAt: FIXED_NOW.toISOString(),
    provider: 'test',
    isFallbackObservation: false,
    kind: 'official_reference',
    ...overrides,
  };
}

export function makeRate(
  cardMarkupPercent = 2.5,
  snapshotOverrides: Partial<ExchangeRateSnapshotData> = {},
): EffectiveRate {
  return computeEffectiveRate(makeSnapshot(snapshotOverrides), {
    cardMarkupPercent,
    staleAfterHours: 36,
    now: FIXED_NOW,
  });
}

/** A fully-resolved, exact sales-tax estimate. */
export function makeTax(
  combinedPercent: number,
  overrides: Partial<SalesTaxEstimateData> = {},
): SalesTaxEstimateData {
  return {
    stateCode: 'VT',
    zipCode: '05401',
    city: 'Burlington',
    stateRateNano: rateFromPercent(combinedPercent),
    countyRateNano: 0,
    cityRateNano: 0,
    specialRateNano: 0,
    combinedRateNano: rateFromPercent(combinedPercent),
    taxability: 'taxable',
    exemptionThresholdMinor: null,
    source: 'test',
    confidence: 1,
    effectiveDate: '2026-01-01',
    isStateLevelApproximation: false,
    ...overrides,
  };
}

export const ZERO_TAX = makeTax(0);

export function traveller(id: string, displayName = id) {
  return { id, displayName, kind: 'adult' as const };
}

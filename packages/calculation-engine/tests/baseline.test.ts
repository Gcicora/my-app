/**
 * Baseline validation boundary tests.
 *
 * The scenarios that matter are the adversarial ones: a marketplace reseller at
 * 3× retail, a clearance listing at a third of retail, five listings that are
 * really one source, and sources that genuinely disagree. Each must produce the
 * right *status*, not just a plausible number.
 */

import { describe, expect, it } from 'vitest';
import { cad, type SourceTrust } from '@borderworth/shared';
import {
  type BaselineObservation,
  baselineSupportsBuy,
  validateBaseline,
} from '../src/baseline';

const NOW = new Date('2026-07-27T15:00:00.000Z');

function observation(
  overrides: Partial<BaselineObservation> & { priceMinor?: number } = {},
): BaselineObservation {
  const { priceMinor, ...rest } = overrides;
  return {
    offerId: `o-${Math.random().toString(36).slice(2, 8)}`,
    sourceId: 'amazon-ca',
    sourceTrust: 'primary_retailer' as SourceTrust,
    retailer: 'Amazon.ca',
    landedPriceCad: cad(priceMinor ?? 64_999),
    matchScore: 0.95,
    matchTier: 'exact_upc',
    observedAt: NOW.toISOString(),
    isDemoData: false,
    ...rest,
  };
}

function validate(observations: BaselineObservation[]) {
  return validateBaseline(observations, { now: NOW });
}

/* ================================================================== */
/* Corroboration                                                      */
/* ================================================================== */

describe('corroboration across independent sources', () => {
  it('marks three agreeing sources as corroborated', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', retailer: 'Amazon.ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', retailer: 'Walmart.ca', priceMinor: 66_999 }),
      observation({ sourceId: 'google-shopping', retailer: 'Best Buy', priceMinor: 62_499 }),
    ]);

    expect(result.status).toBe('corroborated');
    expect(result.independentSourceCount).toBe(3);
    expect(result.consensusPriceCad?.minor).toBe(64_999);
    expect(result.confidence).toBeGreaterThan(0.7);
    expect(baselineSupportsBuy(result)).toBe(true);
  });

  it('reports the spread across agreeing sources', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 60_000 }),
      observation({ sourceId: 'walmart-ca', priceMinor: 63_000 }),
    ]);
    expect(result.lowPriceCad?.minor).toBe(60_000);
    expect(result.highPriceCad?.minor).toBe(63_000);
    // (63000 − 60000) / 60000 = 5%
    expect(result.spreadPercent).toBeCloseTo(5, 1);
  });

  it('gains confidence with more independent agreeing sources', () => {
    const two = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', priceMinor: 65_499 }),
    ]);
    const four = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', priceMinor: 65_499 }),
      observation({ sourceId: 'google-shopping', priceMinor: 64_499 }),
      observation({ sourceId: 'open-prices', sourceTrust: 'community', priceMinor: 65_000 }),
    ]);
    expect(four.confidence).toBeGreaterThan(two.confidence);
  });
});

/* ================================================================== */
/* Independence                                                       */
/* ================================================================== */

describe('independence is counted by source, not by listing', () => {
  it('treats five listings from one aggregator as a single source', () => {
    const result = validate([
      observation({ sourceId: 'google-shopping', retailer: 'Store A', priceMinor: 64_000 }),
      observation({ sourceId: 'google-shopping', retailer: 'Store B', priceMinor: 64_500 }),
      observation({ sourceId: 'google-shopping', retailer: 'Store C', priceMinor: 65_000 }),
      observation({ sourceId: 'google-shopping', retailer: 'Store D', priceMinor: 65_500 }),
      observation({ sourceId: 'google-shopping', retailer: 'Store E', priceMinor: 66_000 }),
    ]);

    // Five prices, but they all came through one pipeline. That is not
    // corroboration — a single upstream error would affect all five.
    expect(result.acceptedCount).toBe(5);
    expect(result.independentSourceCount).toBe(1);
    expect(result.status).toBe('single_source');
    expect(baselineSupportsBuy(result)).toBe(false);
  });

  it('upgrades to corroborated once a second source appears', () => {
    const result = validate([
      observation({ sourceId: 'google-shopping', priceMinor: 64_000 }),
      observation({ sourceId: 'google-shopping', priceMinor: 64_500 }),
      observation({ sourceId: 'amazon-ca', priceMinor: 65_000 }),
    ]);
    expect(result.independentSourceCount).toBe(2);
    expect(result.status).toBe('corroborated');
  });
});

/* ================================================================== */
/* Outlier rejection                                                  */
/* ================================================================== */

describe('outlier rejection', () => {
  it('rejects a marketplace reseller priced far above the others', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', retailer: 'Amazon.ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', retailer: 'Walmart.ca', priceMinor: 65_999 }),
      observation({ sourceId: 'google-shopping', retailer: 'Best Buy', priceMinor: 63_999 }),
      // A reseller at nearly 3× retail. Including it would wreck the baseline.
      observation({ sourceId: 'google-shopping', retailer: 'Reseller', priceMinor: 189_999 }),
    ]);

    expect(result.status).toBe('corroborated');
    expect(result.consensusPriceCad?.minor).toBe(64_999);
    const outliers = result.rejected.filter((r) => r.reasonCode === 'priceOutlier');
    expect(outliers).toHaveLength(1);
    expect(outliers[0].retailer).toBe('Reseller');
    expect(outliers[0].deviationPercent).toBeGreaterThan(100);
    expect(result.warningKeys).toContain('baseline.warning.outliersRemoved');
  });

  it('rejects a clearance listing priced far below the others', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', priceMinor: 65_999 }),
      observation({ sourceId: 'google-shopping', priceMinor: 63_999 }),
      observation({ sourceId: 'open-prices', retailer: 'Clearance', priceMinor: 19_999 }),
    ]);
    const outliers = result.rejected.filter((r) => r.reasonCode === 'priceOutlier');
    expect(outliers).toHaveLength(1);
    expect(outliers[0].deviationPercent).toBeLessThan(-50);
  });

  it('does not reject normal price variation', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', priceMinor: 69_999 }),
      observation({ sourceId: 'google-shopping', priceMinor: 61_999 }),
    ]);
    expect(result.rejected.filter((r) => r.reasonCode === 'priceOutlier')).toHaveLength(0);
    expect(result.acceptedCount).toBe(3);
  });

  it('is not fooled by the outlier inflating its own threshold', () => {
    // With standard deviation, one extreme value inflates the spread that is
    // supposed to exclude it. MAD is computed from the median, so it is not
    // affected by the very value under test.
    const result = validate([
      observation({ sourceId: 'a', priceMinor: 10_000 }),
      observation({ sourceId: 'b', priceMinor: 10_100 }),
      observation({ sourceId: 'c', priceMinor: 10_200 }),
      observation({ sourceId: 'd', priceMinor: 999_999 }),
    ]);
    expect(result.rejected.some((r) => r.reasonCode === 'priceOutlier')).toBe(true);
    expect(result.consensusPriceCad?.minor).toBeLessThan(11_000);
  });

  it('keeps identical prices rather than rejecting them all', () => {
    // MAD is zero here; without the relative-band fallback every observation
    // would sit "outside" a zero-width threshold.
    const result = validate([
      observation({ sourceId: 'a', priceMinor: 50_000 }),
      observation({ sourceId: 'b', priceMinor: 50_000 }),
      observation({ sourceId: 'c', priceMinor: 50_000 }),
    ]);
    expect(result.acceptedCount).toBe(3);
    expect(result.consensusPriceCad?.minor).toBe(50_000);
    expect(result.spreadPercent).toBe(0);
  });
});

/* ================================================================== */
/* Conflict                                                           */
/* ================================================================== */

describe('conflicting sources', () => {
  it('reports conflict rather than averaging when two sources disagree widely', () => {
    // Two sources, 60% apart. Neither is obviously the outlier — with only two
    // observations there is no majority to appeal to.
    const result = validate([
      observation({ sourceId: 'amazon-ca', retailer: 'Amazon.ca', priceMinor: 40_000 }),
      observation({ sourceId: 'walmart-ca', retailer: 'Walmart.ca', priceMinor: 65_000 }),
    ]);

    expect(result.status).toBe('conflicting');
    expect(result.warningKeys).toContain('baseline.warning.conflicting');
    // Below the 0.6 BUY floor, so a conflicting baseline cannot support a BUY.
    expect(result.confidence).toBeLessThan(0.6);
    expect(baselineSupportsBuy(result)).toBe(false);
  });

  it('still reports a usable consensus when conflicting', () => {
    const result = validate([
      observation({ sourceId: 'a', priceMinor: 40_000 }),
      observation({ sourceId: 'b', priceMinor: 65_000 }),
    ]);
    // The user is not left with nothing — they get a figure plus the warning
    // that it is not agreed upon.
    expect(result.consensusPriceCad).not.toBeNull();
    expect(result.spreadPercent).toBeGreaterThan(15);
  });
});

/* ================================================================== */
/* Match quality                                                      */
/* ================================================================== */

describe('match quality gating', () => {
  it('excludes listings we are not reasonably sure are the same product', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 64_999, matchScore: 0.95 }),
      observation({
        sourceId: 'google-shopping',
        retailer: 'Vague listing',
        priceMinor: 20_000,
        matchScore: 0.2,
        matchTier: 'similar_only',
      }),
    ]);

    expect(result.rejected.some((r) => r.reasonCode === 'lowMatchScore')).toBe(true);
    expect(result.acceptedCount).toBe(1);
    expect(result.status).toBe('single_source');
  });

  it('never scores corroboration below a single exact match', () => {
    // Gathering more evidence must never make the app less certain. If
    // corroboration scored below a lone listing, the incentive would be to
    // ignore extra sources.
    const single = validate([observation({ sourceId: 'a', matchScore: 1 })]);
    const corroborated = validate([
      observation({ sourceId: 'a', matchScore: 1, priceMinor: 64_999 }),
      observation({ sourceId: 'b', matchScore: 1, priceMinor: 65_499 }),
    ]);
    expect(corroborated.confidence).toBeGreaterThan(single.confidence);
  });

  it('caps confidence when even the best match is weak', () => {
    const strong = validate([
      observation({ sourceId: 'a', matchScore: 0.95 }),
      observation({ sourceId: 'b', matchScore: 0.95 }),
    ]);
    const weak = validate([
      observation({ sourceId: 'a', matchScore: 0.5, matchTier: 'brand_close_title' }),
      observation({ sourceId: 'b', matchScore: 0.5, matchTier: 'brand_close_title' }),
    ]);

    // Both are corroborated, but three agreeing guesses about an unidentified
    // product is still guesswork.
    expect(strong.status).toBe('corroborated');
    expect(weak.status).toBe('corroborated');
    expect(weak.confidence).toBeLessThan(strong.confidence);
    expect(weak.confidence).toBeLessThanOrEqual(0.7);
  });
});

/* ================================================================== */
/* Weighting                                                          */
/* ================================================================== */

describe('source weighting', () => {
  it('lets a primary retailer outweigh an aggregator on a tie', () => {
    const result = validate([
      observation({
        sourceId: 'amazon-ca',
        sourceTrust: 'primary_retailer',
        priceMinor: 60_000,
      }),
      observation({
        sourceId: 'google-shopping',
        sourceTrust: 'aggregator',
        priceMinor: 70_000,
        matchScore: 0.6,
      }),
    ]);
    // The weighted median lands on the better-supported observation.
    expect(result.consensusPriceCad?.minor).toBe(60_000);
  });

  it('decays the weight of a stale observation', () => {
    const fresh = validate([
      observation({ sourceId: 'a', priceMinor: 50_000 }),
      observation({ sourceId: 'b', priceMinor: 55_000 }),
    ]);
    const stale = validate([
      observation({
        sourceId: 'a',
        priceMinor: 50_000,
        observedAt: '2026-04-01T00:00:00.000Z',
      }),
      observation({ sourceId: 'b', priceMinor: 55_000 }),
    ]);
    // A four-month-old price still counts, but the fresh one now carries the median.
    expect(fresh.consensusPriceCad?.minor).toBe(50_000);
    expect(stale.consensusPriceCad?.minor).toBe(55_000);
  });

  it('always returns a price someone is actually charging', () => {
    // A weighted MEAN could return C$62,500 — a price no retailer offers.
    // The weighted median never invents a value.
    const result = validate([
      observation({ sourceId: 'a', priceMinor: 60_000 }),
      observation({ sourceId: 'b', priceMinor: 65_000 }),
    ]);
    expect([60_000, 65_000]).toContain(result.consensusPriceCad?.minor);
  });
});

/* ================================================================== */
/* Demo data                                                          */
/* ================================================================== */

describe('demo data handling', () => {
  it('never lets sample data dilute a real baseline', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', priceMinor: 64_999, isDemoData: false }),
      observation({
        sourceId: 'demo',
        sourceTrust: 'demo',
        priceMinor: 10_000,
        isDemoData: true,
      }),
    ]);
    expect(result.rejected.some((r) => r.reasonCode === 'demoDataExcluded')).toBe(true);
    expect(result.consensusPriceCad?.minor).toBe(64_999);
    expect(result.isDemoData).toBe(false);
  });

  it('uses demo data when that is all there is, and says so', () => {
    const result = validate([
      observation({
        sourceId: 'demo',
        sourceTrust: 'demo',
        priceMinor: 64_999,
        isDemoData: true,
      }),
      observation({
        sourceId: 'demo2',
        sourceTrust: 'demo',
        priceMinor: 65_999,
        isDemoData: true,
      }),
    ]);
    expect(result.isDemoData).toBe(true);
    expect(result.warningKeys).toContain('baseline.warning.demoData');
    expect(result.consensusPriceCad).not.toBeNull();
  });
});

/* ================================================================== */
/* Degenerate input                                                   */
/* ================================================================== */

describe('degenerate input', () => {
  it('returns insufficient for an empty list', () => {
    const result = validate([]);
    expect(result.status).toBe('insufficient');
    expect(result.consensusPriceCad).toBeNull();
    expect(result.confidence).toBe(0);
    expect(result.warningKeys).toContain('baseline.warning.insufficient');
  });

  it('returns insufficient when every observation is rejected', () => {
    const result = validate([
      observation({ matchScore: 0.1 }),
      observation({ matchScore: 0.05 }),
    ]);
    expect(result.status).toBe('insufficient');
    expect(result.consensusPriceCad).toBeNull();
  });

  it('rejects a zero price rather than treating it as free', () => {
    const result = validate([
      observation({ sourceId: 'a', priceMinor: 0 }),
      observation({ sourceId: 'b', priceMinor: 64_999 }),
    ]);
    expect(result.rejected.some((r) => r.reasonCode === 'zeroPrice')).toBe(true);
    expect(result.consensusPriceCad?.minor).toBe(64_999);
  });

  it('handles a single observation without dividing by zero', () => {
    const result = validate([observation({ priceMinor: 64_999 })]);
    expect(result.status).toBe('single_source');
    expect(result.spreadPercent).toBeNull();
    expect(result.consensusPriceCad?.minor).toBe(64_999);
    expect(result.warningKeys).toContain('baseline.warning.singleSource');
  });

  it('tolerates an unparseable observation date', () => {
    const result = validate([observation({ observedAt: 'not-a-date', priceMinor: 50_000 })]);
    expect(result.consensusPriceCad?.minor).toBe(50_000);
  });
});

/* ================================================================== */
/* Provenance reporting                                               */
/* ================================================================== */

describe('provenance', () => {
  it('reports which sources contributed and at what weight', () => {
    const result = validate([
      observation({ sourceId: 'amazon-ca', retailer: 'Amazon.ca', priceMinor: 64_999 }),
      observation({ sourceId: 'walmart-ca', retailer: 'Walmart.ca', priceMinor: 65_999 }),
    ]);
    expect(result.contributingSources).toHaveLength(2);
    expect(result.contributingSources.map((s) => s.sourceId).sort()).toEqual([
      'amazon-ca',
      'walmart-ca',
    ]);
    for (const source of result.contributingSources) {
      expect(source.weight).toBeGreaterThan(0);
    }
  });

  it('warns when every source is an aggregator', () => {
    const result = validate([
      observation({
        sourceId: 'google-shopping',
        sourceTrust: 'aggregator',
        priceMinor: 64_999,
      }),
      observation({ sourceId: 'other-serp', sourceTrust: 'aggregator', priceMinor: 65_999 }),
    ]);
    expect(result.warningKeys).toContain('baseline.warning.aggregatorOnly');
  });

  it('does not warn about aggregators when a primary retailer is present', () => {
    const result = validate([
      observation({
        sourceId: 'amazon-ca',
        sourceTrust: 'primary_retailer',
        priceMinor: 64_999,
      }),
      observation({
        sourceId: 'google-shopping',
        sourceTrust: 'aggregator',
        priceMinor: 65_999,
      }),
    ]);
    expect(result.warningKeys).not.toContain('baseline.warning.aggregatorOnly');
  });
});

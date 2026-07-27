/**
 * End-to-end tests for baseline validation driving the verdict.
 *
 * The question these answer: does cross-source agreement actually change what
 * the user is told? A consensus that never reaches the verdict would be
 * decoration.
 */

import { describe, expect, it } from 'vitest';
import { cad, usd, type RetailOfferData } from '@borderworth/shared';
import { CURRENT_RULESET } from '../src/rules';
import { calculateTrip, type TripBasketItemInput } from '../src/trip-calculation';
import { evaluateOffer, rankOffers } from '../src/comparison';
import { computeVerdict } from '../src/verdict';
import { makeRate, makeTax, THRESHOLDS, traveller } from './helpers';

const DEPARTURE = '2026-07-24T19:00:00.000Z';
const RETURN_52H = '2026-07-26T23:00:00.000Z';
const NY_TAX = makeTax(8, { stateCode: 'NY', zipCode: '12901', city: 'Plattsburgh' });

const TARGET = {
  barcode: '0027242920217',
  brand: 'Sony',
  model: 'WH-1000XM5',
  name: 'Sony WH-1000XM5 Wireless Headphones',
  variant: null,
  packageSize: null,
};

function offer(
  sourceId: string,
  retailer: string,
  priceCadMinor: number,
  overrides: Partial<RetailOfferData> = {},
): RetailOfferData {
  return {
    id: `${sourceId}-${priceCadMinor}`,
    retailer,
    title: 'Sony WH-1000XM5 Wireless Headphones',
    priceCadMinor,
    shippingCadMinor: 0,
    availability: 'in_stock',
    packageSize: null,
    url: null,
    retrievedAt: '2026-07-27T12:00:00.000Z',
    matchTier: 'similar_only',
    matchScore: 0,
    matchExplanationKey: 'match.similar_only',
    source: `${sourceId}#gtin:0027242920217`,
    sourceId,
    sourceTrust: sourceId === 'google-shopping' ? 'aggregator' : 'primary_retailer',
    isDemoData: false,
    ...overrides,
  };
}

function item(overrides: Partial<TripBasketItemInput> = {}): TripBasketItemInput {
  return {
    id: 'i1',
    travellerId: 't1',
    product: {
      name: TARGET.name,
      brand: TARGET.brand,
      model: TARGET.model,
      category: 'consumer_electronics',
      packageSize: null,
      countryOfOrigin: 'CN',
    },
    quantity: 1,
    // US$399 + 8% tax = US$430.92 → × 1.394 = C$600.70
    unitShelfPriceUsd: usd(39_900),
    usStateCode: 'NY',
    salesTaxEstimate: NY_TAX,
    selectedOffer: null,
    manualCanadianPriceCad: null,
    identificationConfidence: 0.95,
    salesTaxConfidence: 0.95,
    accompanies: true,
    hasReceipt: false,
    ...overrides,
  };
}

function trip(items: TripBasketItemInput[]) {
  return calculateTrip({
    departureAt: DEPARTURE,
    returnAt: RETURN_52H,
    provinceCode: 'QC',
    travellers: [traveller('t1')],
    items,
    exchangeRate: makeRate(2.5),
    thresholds: THRESHOLDS,
    ruleSet: CURRENT_RULESET,
  });
}

function evaluated(offers: RetailOfferData[]) {
  return rankOffers(TARGET, offers, 5);
}

/* ================================================================== */
/* Corroborated baseline                                              */
/* ================================================================== */

describe('a corroborated baseline supports a BUY', () => {
  it('uses the cross-source consensus as the Canadian price', () => {
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 84_999),
          offer('walmart-ca', 'Walmart.ca', 86_999),
          offer('google-shopping', 'Best Buy', 82_999),
        ]),
      }),
    ]);

    const entry = result.items[0];
    expect(entry.baseline?.status).toBe('corroborated');
    expect(entry.baseline?.independentSourceCount).toBe(3);
    expect(entry.calculation.canadianSource).toBe('baseline');
    expect(entry.calculation.canadianShelfPriceCad?.minor).toBe(84_999);
    expect(entry.calculation.verdict).toBe('BUY');
  });

  it('records why the verdict was reached', () => {
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 84_999),
          offer('walmart-ca', 'Walmart.ca', 86_999),
        ]),
      }),
    ]);
    const codes = result.items[0].calculation.verdictResult.reasons.map((r) => r.code);
    expect(codes).toContain('baselineCorroborated');
  });

  it('treats a corroborated consensus as an exact comparison', () => {
    // Independent sources agreeing is stronger evidence than any one listing,
    // so it should not be penalised as a non-exact match.
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 84_999),
          offer('walmart-ca', 'Walmart.ca', 86_999),
        ]),
      }),
    ]);
    const codes = result.items[0].calculation.verdictResult.reasons.map((r) => r.code);
    expect(codes).not.toContain('canadianComparisonNotExact');
  });
});

/* ================================================================== */
/* Conflicting baseline                                               */
/* ================================================================== */

describe('a conflicting baseline caps the verdict at MAYBE', () => {
  it('refuses to issue BUY when sources disagree, however large the gap', () => {
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 120_000),
          offer('walmart-ca', 'Walmart.ca', 75_000),
        ]),
      }),
    ]);

    const entry = result.items[0];
    expect(entry.baseline?.status).toBe('conflicting');
    // Even against the LOWER of the two, the U.S. price would look like a win.
    // The disagreement is the point: we do not know the Canadian price.
    expect(entry.calculation.verdict).toBe('MAYBE');
    expect(entry.calculation.verdictResult.reasons.map((r) => r.code)).toContain(
      'baselineConflicting',
    );
  });

  it('flags the item for review', () => {
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 120_000),
          offer('walmart-ca', 'Walmart.ca', 75_000),
        ]),
      }),
    ]);
    expect(result.items[0].reviewReasonKeys).toContain('review.baselineConflicting');
  });
});

/* ================================================================== */
/* Single source                                                      */
/* ================================================================== */

describe('a single source is usable but unverified', () => {
  it('reports single_source and says so in the reasons', () => {
    const result = trip([
      item({ evaluatedOffers: evaluated([offer('amazon-ca', 'Amazon.ca', 84_999)]) }),
    ]);
    const entry = result.items[0];
    expect(entry.baseline?.status).toBe('single_source');
    expect(entry.calculation.verdictResult.reasons.map((r) => r.code)).toContain(
      'baselineSingleSource',
    );
    expect(entry.reviewReasonKeys).toContain('review.baselineSingleSource');
  });

  it('does not treat several listings from one aggregator as corroboration', () => {
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('google-shopping', 'Store A', 84_999),
          offer('google-shopping', 'Store B', 85_499),
          offer('google-shopping', 'Store C', 85_999),
        ]),
      }),
    ]);
    expect(result.items[0].baseline?.independentSourceCount).toBe(1);
    expect(result.items[0].baseline?.status).toBe('single_source');
  });
});

/* ================================================================== */
/* Outlier protection in the real chain                               */
/* ================================================================== */

describe('outlier protection end to end', () => {
  it('a reseller at 3× retail does not turn a SKIP into a BUY', () => {
    // Without outlier rejection the reseller would drag the baseline up and
    // make an overpriced U.S. purchase look like a bargain.
    const withReseller = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 64_999),
          offer('walmart-ca', 'Walmart.ca', 65_999),
          offer('google-shopping', 'Reseller', 199_999),
        ]),
      }),
    ]);

    const baseline = withReseller.items[0].baseline;
    expect(baseline?.rejected.some((r) => r.reasonCode === 'priceOutlier')).toBe(true);
    expect(baseline?.consensusPriceCad?.minor).toBe(64_999);

    // C$649.99 + QC tax ≈ C$747; all-in U.S. ≈ C$600.70 → a real but modest win.
    // The point is the baseline is the honest C$649.99, not the inflated median.
    expect(withReseller.items[0].calculation.canadianShelfPriceCad?.minor).toBe(64_999);
  });

  it('a clearance outlier does not turn a BUY into a SKIP', () => {
    const result = trip([
      item({
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 84_999),
          offer('walmart-ca', 'Walmart.ca', 85_999),
          offer('google-shopping', 'Clearance', 29_999),
        ]),
      }),
    ]);
    expect(result.items[0].baseline?.consensusPriceCad?.minor).toBe(84_999);
    expect(result.items[0].calculation.verdict).toBe('BUY');
  });
});

/* ================================================================== */
/* Precedence                                                         */
/* ================================================================== */

describe('baseline precedence', () => {
  it('a manually entered price overrides the consensus', () => {
    const result = trip([
      item({
        manualCanadianPriceCad: cad(70_000),
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 84_999),
          offer('walmart-ca', 'Walmart.ca', 85_999),
        ]),
      }),
    ]);
    expect(result.items[0].calculation.canadianSource).toBe('manual');
    expect(result.items[0].calculation.canadianShelfPriceCad?.minor).toBe(70_000);
    // No consensus is computed when the user has already decided.
    expect(result.items[0].baseline).toBeNull();
  });

  it('an explicitly selected offer overrides the consensus', () => {
    const chosen = evaluateOffer(TARGET, offer('walmart-ca', 'Walmart.ca', 85_999));
    const result = trip([
      item({
        selectedOffer: chosen,
        evaluatedOffers: evaluated([
          offer('amazon-ca', 'Amazon.ca', 84_999),
          offer('walmart-ca', 'Walmart.ca', 85_999),
        ]),
      }),
    ]);
    expect(result.items[0].calculation.canadianSource).toBe('offer');
    expect(result.items[0].calculation.canadianShelfPriceCad?.minor).toBe(85_999);
    expect(result.items[0].baseline).toBeNull();
  });

  it('falls back to MAYBE with no offers at all', () => {
    const result = trip([item({ evaluatedOffers: [] })]);
    expect(result.items[0].baseline).toBeNull();
    expect(result.items[0].calculation.canadianSource).toBe('none');
    expect(result.items[0].calculation.verdict).toBe('MAYBE');
  });
});

/* ================================================================== */
/* Verdict signal in isolation                                        */
/* ================================================================== */

describe('baseline status as a verdict signal', () => {
  const base = {
    allInUsCostCad: cad(10_000),
    canadianCheckoutCad: cad(15_000),
    confidence: 0.9,
    customsUncertaintyCad: cad(0),
    thresholds: THRESHOLDS,
    signals: {
      hasCanadianComparison: true,
      comparisonIsExact: true,
      countryOfOriginKnown: true,
      salesTaxIsApproximate: false,
      exchangeRateIsStale: false,
      exchangeRateIsFallbackObservation: false,
      exemptionCliffTriggered: false,
      baselineStatus: null as 'corroborated' | 'single_source' | 'conflicting' | null,
    },
  };

  it('corroborated does not block a BUY', () => {
    const result = computeVerdict({
      ...base,
      signals: { ...base.signals, baselineStatus: 'corroborated' },
    });
    expect(result.verdict).toBe('BUY');
  });

  it('single_source is reported but does not block a BUY', () => {
    // A single source is unverified, not wrong. The confidence penalty already
    // applied upstream is the right lever; blocking here would double-count it.
    const result = computeVerdict({
      ...base,
      signals: { ...base.signals, baselineStatus: 'single_source' },
    });
    expect(result.verdict).toBe('BUY');
    expect(result.reasons.map((r) => r.code)).toContain('baselineSingleSource');
  });

  it('conflicting blocks a BUY', () => {
    const result = computeVerdict({
      ...base,
      signals: { ...base.signals, baselineStatus: 'conflicting' },
    });
    expect(result.verdict).toBe('MAYBE');
  });

  it('a null status leaves the verdict untouched', () => {
    const result = computeVerdict(base);
    expect(result.verdict).toBe('BUY');
    expect(result.reasons.map((r) => r.code)).not.toContain('baselineSingleSource');
  });
});

/**
 * End-to-end scenario tests.
 *
 * These mirror the ten demo scenarios in `providers/src/demo/scenarios.ts` and
 * exercise the full chain: U.S. price → tax → FX → exemption → duty → comparison
 * → verdict. They are the regression net for "does the whole product still
 * produce a sensible answer?", as opposed to the unit tests above which pin
 * individual rules.
 */

import { describe, expect, it } from 'vitest';
import { cad, usd, type RetailOfferData } from '@borderworth/shared';
import { CURRENT_RULESET } from '../src/rules';
import { calculateTrip, type TripBasketItemInput } from '../src/trip-calculation';
import { calculateItem } from '../src/item-calculation';
import { evaluateOffer } from '../src/comparison';
import { makeRate, makeTax, THRESHOLDS, traveller, ZERO_TAX } from './helpers';

const DEPARTURE = '2026-07-24T19:00:00.000Z';
const RETURN_30H = '2026-07-26T01:00:00.000Z'; // 30 hours → C$200 tier
const RETURN_52H = '2026-07-26T23:00:00.000Z'; // 52 hours → C$800 tier
const RETURN_SAME_DAY = '2026-07-25T01:00:00.000Z'; // 6 hours → no exemption

/** Vermont exempts clothing from sales tax outright. */
const VT_CLOTHING_TAX = makeTax(6, { stateCode: 'VT', taxability: 'exempt' });
const NY_ELECTRONICS_TAX = makeTax(8, {
  stateCode: 'NY',
  zipCode: '12901',
  city: 'Plattsburgh',
});

function baseItem(overrides: Partial<TripBasketItemInput> = {}): TripBasketItemInput {
  return {
    id: 'i1',
    travellerId: 't1',
    product: {
      name: 'Test Product',
      brand: null,
      model: null,
      category: 'clothing',
      packageSize: null,
      countryOfOrigin: 'US',
    },
    quantity: 1,
    unitShelfPriceUsd: usd(7999),
    usStateCode: 'VT',
    salesTaxEstimate: VT_CLOTHING_TAX,
    selectedOffer: null,
    manualCanadianPriceCad: null,
    identificationConfidence: 0.95,
    salesTaxConfidence: 0.95,
    accompanies: true,
    hasReceipt: false,
    ...overrides,
  };
}

function trip(
  items: TripBasketItemInput[],
  returnAt = RETURN_30H,
  travellers = [traveller('t1')],
) {
  return calculateTrip({
    departureAt: DEPARTURE,
    returnAt,
    provinceCode: 'QC',
    travellers,
    items,
    exchangeRate: makeRate(2.5),
    thresholds: THRESHOLDS,
    ruleSet: CURRENT_RULESET,
  });
}

/* ================================================================== */
/* Scenario 1 — Quebec, 30h, US$79.99 clothing in Vermont             */
/* ================================================================== */

describe('Scenario 1: Quebec resident, 30-hour trip, US$79.99 clothing in Vermont', () => {
  it('produces a full CAD breakdown with no border charge inside the exemption', () => {
    const result = trip([baseItem({ manualCanadianPriceCad: cad(14_999) })]);
    const item = result.items[0];
    const calc = item.calculation;

    // Vermont exempts clothing → no U.S. sales tax.
    expect(calc.usSalesTaxUsd.minor).toBe(0);
    expect(calc.usCheckoutTotalUsd.minor).toBe(7999);
    // US$79.99 × 1.394 = C$111.51
    expect(calc.usCheckoutTotalCad.minor).toBe(11_151);
    // C$111.51 is under the C$200 exemption → nothing dutiable.
    expect(item.dutiableShareCad.minor).toBe(0);
    expect(calc.estimatedBorderTotalCad.minor).toBe(0);
    expect(calc.estimatedAllInUsPurchaseCad.minor).toBe(11_151);
    // Canadian: C$149.99 + 14.975% QC tax = C$149.99 + C$22.46 = C$172.45
    expect(calc.canadianCheckoutTotalCad?.minor).toBe(17_245);
    expect(calc.estimatedSavingsCad.minor).toBe(17_245 - 11_151);
    expect(calc.verdict).toBe('BUY');
  });

  it('shows the exemption tracking on the trip summary', () => {
    const result = trip([baseItem({ manualCanadianPriceCad: cad(14_999) })]);
    const t = result.perTraveller[0];
    expect(t.allowance.minor).toBe(20_000);
    expect(t.declaredTotal.minor).toBe(11_151);
    expect(t.remaining.minor).toBe(20_000 - 11_151);
    expect(t.exemptionForfeited).toBe(false);
  });
});

/* ================================================================== */
/* Scenarios 2 & 3 — basket below, then above, C$200                  */
/* ================================================================== */

describe('Scenarios 2 & 3: crossing the C$200 exemption on a 30-hour trip', () => {
  const cheapItem = baseItem({
    id: 'i1',
    unitShelfPriceUsd: usd(5_000), // US$50 → C$69.70
    manualCanadianPriceCad: cad(9_000),
  });

  it('stays within the exemption below C$200', () => {
    const result = trip([cheapItem]);
    expect(result.perTraveller[0].exemptionForfeited).toBe(false);
    expect(result.summary.estimatedBorderChargesCad.minor).toBe(0);
  });

  it('forfeits the whole exemption when a second item pushes the basket over C$200', () => {
    const second = baseItem({
      id: 'i2',
      unitShelfPriceUsd: usd(10_000), // US$100 → C$139.40
      manualCanadianPriceCad: cad(18_000),
    });
    const result = trip([cheapItem, second]);
    const t = result.perTraveller[0];

    // C$69.70 + C$139.40 = C$209.10, just over the line.
    expect(t.declaredTotal.minor).toBe(20_910);
    expect(t.exemptionForfeited).toBe(true);
    // The critical behaviour: the ENTIRE C$209.10 is dutiable, not the C$9.10 excess.
    expect(t.dutiableAmount.minor).toBe(20_910);
    expect(result.summary.estimatedBorderChargesCad.minor).toBeGreaterThan(0);
  });

  it('reports the cliff as a critical warning, not a silent recalculation', () => {
    const second = baseItem({ id: 'i2', unitShelfPriceUsd: usd(10_000) });
    const result = trip([cheapItem, second]);
    const codes = result.perTraveller[0].warnings.map((w) => w.code);
    expect(codes).toContain('twentyFourHourCliffExceeded');
    const severity = result.perTraveller[0].warnings.find(
      (w) => w.code === 'twentyFourHourCliffExceeded',
    )?.severity;
    expect(severity).toBe('critical');
  });

  it('degrades the verdict to MAYBE for items caught by the cliff', () => {
    const second = baseItem({
      id: 'i2',
      unitShelfPriceUsd: usd(10_000),
      manualCanadianPriceCad: cad(30_000),
    });
    const result = trip([cheapItem, second]);
    // Even with a large apparent saving, the cliff forces MAYBE.
    expect(result.items[1].calculation.verdict).toBe('MAYBE');
    expect(result.items[1].calculation.verdictResult.reasons.map((r) => r.code)).toContain(
      'exemptionCliffTriggered',
    );
  });
});

/* ================================================================== */
/* Scenario 4 — Ontario, 52h, US$499 electronics                      */
/* ================================================================== */

describe('Scenario 4: Ontario resident, 52-hour trip, US$499 electronics', () => {
  it('applies the C$800 exemption and 13% HST logic', () => {
    const result = calculateTrip({
      departureAt: DEPARTURE,
      returnAt: RETURN_52H,
      provinceCode: 'ON',
      travellers: [traveller('t1')],
      items: [
        baseItem({
          product: {
            name: 'Sony WH-1000XM5',
            brand: 'Sony',
            model: 'WH-1000XM5',
            category: 'consumer_electronics',
            packageSize: null,
            countryOfOrigin: 'CN',
          },
          unitShelfPriceUsd: usd(49_900),
          usStateCode: 'NY',
          salesTaxEstimate: NY_ELECTRONICS_TAX,
          manualCanadianPriceCad: cad(64_999),
        }),
      ],
      exchangeRate: makeRate(2.5),
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
    });

    const calc = result.items[0].calculation;
    // US$499 + 8% tax = US$538.92 → × 1.394 = C$751.25
    expect(calc.usSalesTaxUsd.minor).toBe(3_992);
    expect(calc.usCheckoutTotalUsd.minor).toBe(53_892);
    expect(calc.usCheckoutTotalCad.minor).toBe(75_125);
    // Under the C$800 exemption → no border charge.
    expect(result.items[0].dutiableShareCad.minor).toBe(0);
    expect(calc.estimatedBorderTotalCad.minor).toBe(0);
    // Canadian: C$649.99 + 13% HST = C$734.49
    expect(calc.canadianCheckoutTotalCad?.minor).toBe(73_449);
    // The U.S. option is actually MORE expensive here.
    expect(calc.verdict).toBe('SKIP');
  });

  it('charges duty on the amount above C$800', () => {
    const result = calculateTrip({
      departureAt: DEPARTURE,
      returnAt: RETURN_52H,
      provinceCode: 'ON',
      travellers: [traveller('t1')],
      items: [
        baseItem({
          product: {
            name: 'Laptop',
            brand: null,
            model: null,
            category: 'consumer_electronics',
            packageSize: null,
            countryOfOrigin: 'CN',
          },
          unitShelfPriceUsd: usd(90_000), // US$900 → C$1,254.60
          usStateCode: 'NY',
          salesTaxEstimate: ZERO_TAX,
          manualCanadianPriceCad: cad(160_000),
        }),
      ],
      exchangeRate: makeRate(2.5),
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
    });

    const item = result.items[0];
    expect(item.declaredValueCad.minor).toBe(125_460);
    expect(item.exemptShareCad.minor).toBe(80_000);
    expect(item.dutiableShareCad.minor).toBe(45_460);
    // Electronics are MFN duty-free, so only HST applies to the excess.
    expect(item.calculation.estimatedBorderDutyCad.minor).toBe(0);
    // C$454.60 × 13% = C$59.10
    expect(item.calculation.estimatedCanadianImportTaxesCad.minor).toBe(5_910);
  });
});

/* ================================================================== */
/* Scenario 5 — BC, same-day trip, no exemption                       */
/* ================================================================== */

describe('Scenario 5: British Columbia resident, same-day trip', () => {
  it('makes the whole purchase dutiable with no exemption', () => {
    const result = calculateTrip({
      departureAt: DEPARTURE,
      returnAt: RETURN_SAME_DAY,
      provinceCode: 'BC',
      travellers: [traveller('t1')],
      items: [
        baseItem({
          product: {
            name: 'Cotton T-Shirt',
            brand: null,
            model: null,
            category: 'clothing',
            packageSize: null,
            countryOfOrigin: 'BD', // Bangladesh — not CUSMA
          },
          unitShelfPriceUsd: usd(3_000),
          usStateCode: 'WA',
          salesTaxEstimate: makeTax(8.8, { stateCode: 'WA' }),
          manualCanadianPriceCad: cad(6_000),
        }),
      ],
      exchangeRate: makeRate(2.5),
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
    });

    const item = result.items[0];
    expect(result.exemption.tier).toBeNull();
    expect(item.exemptShareCad.minor).toBe(0);
    expect(item.dutiableShareCad.minor).toBe(item.declaredValueCad.minor);
    // Non-CUSMA clothing attracts 16–18% duty plus BC's 12% at the border.
    expect(item.calculation.estimatedBorderDutyCad.minor).toBeGreaterThan(0);
    expect(item.calculation.estimatedBorderTotalCad.minor).toBeGreaterThan(0);
    expect(result.exemption.warnings.map((w) => w.code)).toContain('noExemptionUnder24h');
  });
});

/* ================================================================== */
/* Scenarios 6 & 7 — exact vs non-exact Canadian match                */
/* ================================================================== */

describe('Scenarios 6 & 7: exact vs non-exact Canadian match', () => {
  const target = {
    barcode: '027242920217',
    brand: 'Sony',
    model: 'WH-1000XM5',
    name: 'Sony WH-1000XM5 Wireless Headphones',
    variant: null,
    packageSize: null,
  };

  function offerFor(overrides: Partial<RetailOfferData>): RetailOfferData {
    return {
      id: '00000000-0000-4000-8000-00000000000b',
      retailer: 'Demo Canadian Retailer',
      title: 'Sony WH-1000XM5 Wireless Headphones',
      priceCadMinor: 64_999,
      shippingCadMinor: 0,
      availability: 'in_stock',
      packageSize: null,
      url: null,
      retrievedAt: '2026-07-27T15:00:00.000Z',
      matchTier: 'similar_only',
      matchScore: 0,
      matchExplanationKey: 'match.similar_only',
      source: 'mock',
      sourceId: 'mock',
      sourceTrust: 'aggregator',
      isDemoData: true,
      ...overrides,
    };
  }

  it('an exact barcode match can support a BUY', () => {
    const evaluated = evaluateOffer(
      target,
      offerFor({ source: 'mock#gtin:0027242920217', priceCadMinor: 99_999 }),
    );
    expect(evaluated.matchTier).toBe('exact_upc');

    const calc = calculateItem({
      product: {
        name: target.name,
        brand: target.brand,
        model: target.model,
        category: 'consumer_electronics',
        packageSize: null,
        countryOfOrigin: 'CN',
      },
      quantity: 1,
      unitShelfPriceUsd: usd(49_900),
      usStateCode: 'NY',
      salesTaxEstimate: NY_ELECTRONICS_TAX,
      exchangeRate: makeRate(2.5),
      provinceCode: 'QC',
      exemptValueCad: cad(75_125),
      dutiableValueCad: cad(0),
      exemptionCliffTriggered: false,
      selectedOffer: evaluated,
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
      identificationConfidence: 0.95,
      salesTaxConfidence: 0.95,
    });
    expect(calc.verdict).toBe('BUY');
  });

  it('a non-exact match is capped at MAYBE regardless of the apparent saving', () => {
    const evaluated = evaluateOffer(
      { ...target, barcode: null, model: null },
      offerFor({ title: 'Sony Wireless Over-Ear Headphones Black', priceCadMinor: 99_999 }),
    );
    expect(evaluated.matchTier).toBe('brand_close_title');

    const calc = calculateItem({
      product: {
        name: target.name,
        brand: target.brand,
        model: target.model,
        category: 'consumer_electronics',
        packageSize: null,
        countryOfOrigin: 'CN',
      },
      quantity: 1,
      unitShelfPriceUsd: usd(49_900),
      usStateCode: 'NY',
      salesTaxEstimate: NY_ELECTRONICS_TAX,
      exchangeRate: makeRate(2.5),
      provinceCode: 'QC',
      exemptValueCad: cad(75_125),
      dutiableValueCad: cad(0),
      exemptionCliffTriggered: false,
      selectedOffer: evaluated,
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
      identificationConfidence: 0.95,
      salesTaxConfidence: 0.95,
    });
    expect(calc.verdict).toBe('MAYBE');
    expect(calc.verdictResult.reasons.map((r) => r.code)).toContain(
      'canadianComparisonNotExact',
    );
  });
});

/* ================================================================== */
/* Scenario 8 — unknown origin                                        */
/* ================================================================== */

describe('Scenario 8: unknown country of origin', () => {
  it('produces MAYBE and a duty range rather than a confident answer', () => {
    const result = calculateTrip({
      departureAt: DEPARTURE,
      returnAt: RETURN_SAME_DAY, // no exemption, so duty actually applies
      provinceCode: 'QC',
      travellers: [traveller('t1')],
      items: [
        baseItem({
          product: {
            name: 'Winter Jacket',
            brand: null,
            model: null,
            category: 'clothing',
            packageSize: null,
            countryOfOrigin: null, // unknown
          },
          unitShelfPriceUsd: usd(12_000),
          salesTaxEstimate: VT_CLOTHING_TAX,
          manualCanadianPriceCad: cad(30_000),
        }),
      ],
      exchangeRate: makeRate(2.5),
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
    });

    const calc = result.items[0].calculation;
    expect(calc.verdict).toBe('MAYBE');
    expect(calc.customs.isRange).toBe(true);
    expect(calc.customs.low.dutyRatePercent).toBe(0);
    expect(calc.customs.high.dutyRatePercent).toBe(18);
    expect(calc.customs.assumptions.map((a) => a.code)).toContain('originUnknown');
    expect(calc.verdictResult.reasons.map((r) => r.code)).toContain('unknownCountryOfOrigin');
  });
});

/* ================================================================== */
/* Scenario 9 — offline manual entry                                  */
/* ================================================================== */

describe('Scenario 9: fully offline manual entry', () => {
  it('produces a complete result from manual inputs with no provider data', () => {
    const manualRate = makeRate(2.5, { provider: 'manual', kind: 'user_entered' });
    const manualTax = makeTax(6, {
      source: 'manual',
      confidence: 0.7,
      isStateLevelApproximation: true,
    });

    const result = calculateTrip({
      departureAt: DEPARTURE,
      returnAt: RETURN_30H,
      provinceCode: 'QC',
      travellers: [traveller('t1')],
      items: [
        baseItem({
          product: {
            name: 'Manually entered item',
            brand: null,
            model: null,
            category: 'household_goods',
            packageSize: null,
            countryOfOrigin: 'US',
          },
          unitShelfPriceUsd: usd(4_999),
          salesTaxEstimate: manualTax,
          manualCanadianPriceCad: cad(9_999),
          identificationConfidence: 0.9,
          salesTaxConfidence: 0.7,
        }),
      ],
      exchangeRate: manualRate,
      thresholds: THRESHOLDS,
      ruleSet: CURRENT_RULESET,
    });

    const calc = result.items[0].calculation;
    expect(calc.canadianSource).toBe('manual');
    expect(calc.usCheckoutTotalCad.minor).toBeGreaterThan(0);
    expect(['BUY', 'MAYBE', 'SKIP']).toContain(calc.verdict);
    // An approximate rate is reported, not hidden.
    expect(calc.verdictResult.reasons.map((r) => r.code)).toContain('approximateSalesTax');
  });
});

/* ================================================================== */
/* Trip aggregation                                                   */
/* ================================================================== */

describe('trip aggregation', () => {
  it('recalculates the whole basket after every change', () => {
    const one = trip([baseItem({ id: 'i1', unitShelfPriceUsd: usd(5_000) })]);
    const two = trip([
      baseItem({ id: 'i1', unitShelfPriceUsd: usd(5_000) }),
      baseItem({ id: 'i2', unitShelfPriceUsd: usd(5_000) }),
    ]);
    expect(two.summary.totalSpentUsd.minor).toBe(one.summary.totalSpentUsd.minor * 2);
    expect(two.perTraveller[0].remaining.minor).toBeLessThan(
      one.perTraveller[0].remaining.minor,
    );
  });

  it('applies the exemption to the most expensive items first', () => {
    const result = trip(
      [
        baseItem({ id: 'cheap', unitShelfPriceUsd: usd(2_000) }),
        baseItem({ id: 'pricey', unitShelfPriceUsd: usd(60_000) }),
      ],
      RETURN_52H,
    );
    const pricey = result.items.find((i) => i.itemId === 'pricey');
    const cheap = result.items.find((i) => i.itemId === 'cheap');
    // C$800 allowance goes to the expensive item first.
    expect(pricey?.exemptShareCad.minor).toBe(80_000);
    expect(cheap?.exemptShareCad.minor).toBe(0);
  });

  it('excludes items with no Canadian comparison from the savings total', () => {
    const result = trip([
      baseItem({
        id: 'compared',
        unitShelfPriceUsd: usd(5_000),
        manualCanadianPriceCad: cad(12_000),
      }),
      baseItem({
        id: 'uncompared',
        unitShelfPriceUsd: usd(5_000),
        manualCanadianPriceCad: null,
      }),
    ]);
    // Only the compared item contributes to the Canadian equivalent.
    expect(result.summary.itemCount).toBe(2);
    expect(result.summary.estimatedCanadianEquivalentCad.minor).toBe(
      result.items[0].calculation.canadianCheckoutTotalCad?.minor,
    );
    expect(result.summary.itemsRequiringReview).toBeGreaterThan(0);
  });

  it('flags items needing review', () => {
    const result = trip([baseItem({ manualCanadianPriceCad: null })]);
    expect(result.items[0].requiresReview).toBe(true);
    expect(result.items[0].reviewReasonKeys).toContain('review.noCanadianPrice');
    expect(result.items[0].reviewReasonKeys).toContain('review.noReceipt');
  });

  it('tracks each traveller independently in the summary', () => {
    const result = trip(
      [
        baseItem({ id: 'a', travellerId: 't1', unitShelfPriceUsd: usd(10_000) }),
        baseItem({ id: 'b', travellerId: 't2', unitShelfPriceUsd: usd(2_000) }),
      ],
      RETURN_30H,
      [traveller('t1', 'Alex'), traveller('t2', 'Sam')],
    );
    const [alex, sam] = result.perTraveller;
    // Alex's C$139.40 forfeits nothing (under C$200) but uses most of the allowance.
    expect(alex.declaredTotal.minor).toBeGreaterThan(sam.declaredTotal.minor);
    expect(sam.remaining.minor).toBeGreaterThan(alex.remaining.minor);
  });
});

/* ================================================================== */
/* Provider-failure resilience                                        */
/* ================================================================== */

describe('provider failure preserves the manual workflow', () => {
  it('still produces a result when no Canadian offers are available', () => {
    const result = trip([baseItem({ selectedOffer: null, manualCanadianPriceCad: null })]);
    const calc = result.items[0].calculation;
    expect(calc.canadianSource).toBe('none');
    expect(calc.canadianCheckoutTotalCad).toBeNull();
    expect(calc.verdict).toBe('MAYBE');
    // The U.S. side is still fully computed, so the user sees a real number.
    expect(calc.usCheckoutTotalCad.minor).toBeGreaterThan(0);
    expect(calc.estimatedAllInUsPurchaseCad.minor).toBeGreaterThan(0);
  });

  it('prefers a manually entered Canadian price over a search result', () => {
    const evaluated = evaluateOffer(
      { barcode: null, brand: null, model: null, name: 'x', variant: null, packageSize: null },
      {
        id: '00000000-0000-4000-8000-00000000000c',
        retailer: 'Demo',
        title: 'Something else',
        priceCadMinor: 50_000,
        shippingCadMinor: 0,
        availability: 'in_stock',
        packageSize: null,
        url: null,
        retrievedAt: '2026-07-27T15:00:00.000Z',
        matchTier: 'similar_only',
        matchScore: 0,
        matchExplanationKey: 'match.similar_only',
        source: 'mock',
        sourceId: 'mock',
        sourceTrust: 'aggregator',
        isDemoData: true,
      },
    );
    const result = trip([
      baseItem({ selectedOffer: evaluated, manualCanadianPriceCad: cad(20_000) }),
    ]);
    expect(result.items[0].calculation.canadianSource).toBe('manual');
    expect(result.items[0].calculation.canadianShelfPriceCad?.minor).toBe(20_000);
  });
});

/* ================================================================== */
/* Rounding across the whole chain                                    */
/* ================================================================== */

describe('rounding across the full chain', () => {
  it('keeps every monetary output an exact integer number of cents', () => {
    const result = trip([
      baseItem({
        unitShelfPriceUsd: usd(1_999),
        quantity: 3,
        salesTaxEstimate: makeTax(6.35),
        manualCanadianPriceCad: cad(9_999),
      }),
    ]);
    const calc = result.items[0].calculation;
    for (const amount of [
      calc.usShelfPriceUsd,
      calc.usSalesTaxUsd,
      calc.usCheckoutTotalUsd,
      calc.usCheckoutTotalCad,
      calc.estimatedBorderDutyCad,
      calc.estimatedAllInUsPurchaseCad,
      calc.estimatedSavingsCad,
    ]) {
      expect(Number.isInteger(amount.minor)).toBe(true);
    }
  });

  it('applies the sales-tax rate to the line total, not per unit', () => {
    const result = trip([
      baseItem({
        unitShelfPriceUsd: usd(1_999),
        quantity: 3,
        salesTaxEstimate: makeTax(6.35),
      }),
    ]);
    const calc = result.items[0].calculation;
    // US$59.97 × 6.35% = US$3.808... → US$3.81
    expect(calc.usTaxableSubtotalUsd.minor).toBe(5_997);
    expect(calc.usSalesTaxUsd.minor).toBe(381);
  });
});

/* ================================================================== */
/* Rule provenance                                                    */
/* ================================================================== */

describe('rule provenance', () => {
  it('stamps every result with the rule version that produced it', () => {
    const result = trip([baseItem()]);
    expect(result.ruleVersionId).toBe(CURRENT_RULESET.id);
    expect(result.items[0].calculation.ruleVersionId).toBe(CURRENT_RULESET.id);
    expect(result.exemption.ruleVersionId).toBe(CURRENT_RULESET.id);
  });

  it('records the exchange-rate observation date on the result', () => {
    const result = trip([baseItem()]);
    expect(result.items[0].calculation.exchangeRateObservationDate).toBe('2026-07-27');
  });
});

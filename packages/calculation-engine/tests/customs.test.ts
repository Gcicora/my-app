import { describe, expect, it } from 'vitest';
import { cad, usd } from '@borderworth/shared';
import { CURRENT_RULESET } from '../src/rules';
import {
  CustomsError,
  estimateCustoms,
  customsUncertaintySpread,
  noCustomsCharge,
} from '../src/customs';
import { guardCategory, isBlockedProduct } from '../src/category-guard';

function estimate(overrides: Partial<Parameters<typeof estimateCustoms>[0]> = {}) {
  return estimateCustoms({
    provinceCode: 'QC',
    category: 'clothing',
    dutiableValueCad: cad(10_000),
    declaredValueCad: cad(10_000),
    exemptValueCad: cad(0),
    countryOfOrigin: null,
    quantity: 1,
    ruleSet: CURRENT_RULESET,
    ...overrides,
  });
}

describe('CUSMA eligibility', () => {
  it('charges no duty on goods manufactured in the U.S.', () => {
    const result = estimate({ countryOfOrigin: 'US' });
    expect(result.low.dutyRatePercent).toBe(0);
    expect(result.high.dutyRatePercent).toBe(0);
    expect(result.isRange).toBe(false);
    expect(result.expected.duty.minor).toBe(0);
    expect(result.assumptions.map((a) => a.code)).toContain('cusmaAssumed');
    expect(result.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('treats Mexican origin as CUSMA-eligible', () => {
    expect(estimate({ countryOfOrigin: 'MX' }).expected.duty.minor).toBe(0);
  });

  it('applies the MFN range to non-CUSMA clothing', () => {
    const result = estimate({ countryOfOrigin: 'CN' });
    expect(result.low.dutyRatePercent).toBe(16);
    expect(result.high.dutyRatePercent).toBe(18);
    expect(result.isRange).toBe(true);
    // C$100 × 18% = C$18.00 duty in the worst case.
    expect(result.high.duty.minor).toBe(1800);
    expect(result.assumptions.map((a) => a.code)).toContain('cusmaNotEligible');
  });

  it('spans 0% to the MFN high when origin is unknown, and cuts confidence', () => {
    const result = estimate({ countryOfOrigin: null });
    expect(result.low.dutyRatePercent).toBe(0);
    expect(result.high.dutyRatePercent).toBe(18);
    expect(result.isRange).toBe(true);
    expect(result.assumptions.map((a) => a.code)).toContain('originUnknown');
    // Deliberately below the BUY confidence floor of 0.6.
    expect(result.confidence).toBeLessThan(0.6);
  });

  it('stays confident on unknown origin when the category is duty-free anyway', () => {
    // Consumer electronics are MFN duty-free, so origin does not matter.
    const result = estimate({ category: 'consumer_electronics', countryOfOrigin: null });
    expect(result.isRange).toBe(false);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('honours an explicit CUSMA claim over the inferred one', () => {
    const result = estimate({ countryOfOrigin: 'CN', cusmaEligibility: 'eligible' });
    expect(result.expected.duty.minor).toBe(0);
  });
});

describe('uses the worst case for the verdict', () => {
  it('sets `expected` to the high scenario', () => {
    const result = estimate({ countryOfOrigin: 'CN' });
    expect(result.expected.total.minor).toBe(result.high.total.minor);
    expect(result.expected.total.minor).toBeGreaterThan(result.low.total.minor);
  });

  it('reports the low/high spread', () => {
    const result = estimate({ countryOfOrigin: 'CN' });
    const spread = customsUncertaintySpread(result);
    expect(spread.minor).toBe(result.high.total.minor - result.low.total.minor);
    expect(spread.minor).toBeGreaterThan(0);
  });
});

describe('import taxes by province', () => {
  it('charges Quebec GST + QST on value plus duty', () => {
    const result = estimate({ countryOfOrigin: 'CN', provinceCode: 'QC' });
    // C$100 + C$18 duty = C$118 → GST C$5.90, QST C$11.77
    expect(result.high.gstHst.minor).toBe(590);
    expect(result.high.pstQst.minor).toBe(1177);
    expect(result.high.total.minor).toBe(1800 + 590 + 1177);
  });

  it('charges Ontario HST as a single line', () => {
    const result = estimate({ countryOfOrigin: 'CN', provinceCode: 'ON' });
    expect(result.high.pstQst.minor).toBe(0);
    // C$118 × 13% = C$15.34
    expect(result.high.gstHst.minor).toBe(1534);
  });

  it('charges GST only for Alberta', () => {
    const result = estimate({ countryOfOrigin: 'US', provinceCode: 'AB' });
    expect(result.high.gstHst.minor).toBe(500);
    expect(result.high.pstQst.minor).toBe(0);
  });
});

describe('surtax flagging', () => {
  it('flags categories that may attract special measures rather than omitting them', () => {
    const result = estimate({ category: 'small_appliances', countryOfOrigin: 'CN' });
    expect(result.assumptions.map((a) => a.code)).toContain('mayAttractSurtax');
    // The engine does not invent a surtax number — it warns instead.
    expect(result.expected.surtax.minor).toBe(0);
  });

  it('does not flag categories with no special measures', () => {
    const result = estimate({ category: 'books_and_media', countryOfOrigin: 'CN' });
    expect(result.assumptions.map((a) => a.code)).not.toContain('mayAttractSurtax');
  });
});

describe('zero-rated goods', () => {
  it('charges duty but no GST/QST on zero-rated groceries', () => {
    const result = estimate({
      category: 'grocery_packaged_food',
      countryOfOrigin: 'US',
      taxability: 'zero_rated',
    });
    expect(result.high.gstHst.minor).toBe(0);
    expect(result.high.pstQst.minor).toBe(0);
  });
});

describe('within the exemption', () => {
  it('charges nothing when the dutiable value is zero', () => {
    const result = estimate({ dutiableValueCad: cad(0), exemptValueCad: cad(10_000) });
    expect(result.expected.total.minor).toBe(0);
    expect(result.assumptions.map((a) => a.code)).toContain('withinExemption');
  });

  it('noCustomsCharge produces an all-zero estimate', () => {
    const result = noCustomsCharge(CURRENT_RULESET, cad(5_000));
    expect(result.expected.total.minor).toBe(0);
    expect(result.isRange).toBe(false);
  });
});

describe('invalid input', () => {
  it('rejects a non-CAD dutiable value', () => {
    expect(() => estimate({ dutiableValueCad: usd(100) })).toThrow(CustomsError);
  });

  it('rejects a negative dutiable value', () => {
    expect(() => estimate({ dutiableValueCad: cad(-1) })).toThrow(CustomsError);
  });
});

describe('provenance', () => {
  it('records the rule version and source verification date on every estimate', () => {
    const result = estimate();
    expect(result.ruleVersionId).toBe(CURRENT_RULESET.id);
    expect(result.sourceLastVerifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result.disclaimerKey).toBe('customs.disclaimer');
  });
});

/* ================================================================== */
/* Regulated categories                                               */
/* ================================================================== */

describe('regulated-category guard', () => {
  it('blocks every regulated category', () => {
    for (const category of [
      'alcohol',
      'tobacco',
      'cannabis',
      'weapons',
      'ammunition',
      'prescription_medication',
      'controlled_substances',
      'gambling_products',
      'vehicles',
    ] as const) {
      const result = guardCategory(category);
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.messageKey).toBe('category.blocked.message');
      }
    }
  });

  it('allows supported categories', () => {
    expect(guardCategory('clothing').allowed).toBe(true);
    expect(guardCategory('consumer_electronics').allowed).toBe(true);
  });

  it('catches a regulated product mislabelled with an allowed category', () => {
    // Category says household goods, but the product name gives it away.
    const result = guardCategory('household_goods', "Jack Daniel's Whiskey 750ml");
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.category).toBe('alcohol');
  });

  it('catches tobacco and cannabis in free text', () => {
    expect(isBlockedProduct('unknown', 'Marlboro Gold cigarettes carton')).toBe(true);
    expect(isBlockedProduct('unknown', 'CBD gummies 25mg')).toBe(true);
  });

  it('does not false-positive on ordinary products', () => {
    expect(isBlockedProduct('clothing', "Levi's 501 Original Fit Jeans")).toBe(false);
    expect(isBlockedProduct('consumer_electronics', 'Sony WH-1000XM5 Headphones')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { cad, usd, rateFromPercent } from '@borderworth/shared';
import { CURRENT_RULESET } from '../src/rules';
import { SalesTaxError, computeUsCheckout } from '../src/us-sales-tax';
import {
  CanadianTaxError,
  computeBorderTax,
  computeCanadianTax,
  defaultTaxabilityForCategory,
} from '../src/canadian-tax';
import { makeTax, ZERO_TAX } from './helpers';

/* ================================================================== */
/* U.S. sales tax                                                     */
/* ================================================================== */

describe('U.S. sales tax', () => {
  it('applies a combined rate to the discounted subtotal', () => {
    const result = computeUsCheckout({
      unitShelfPrice: usd(7999),
      quantity: 1,
      taxEstimate: makeTax(7),
    });
    // US$79.99 × 7% = US$5.5993 → US$5.60
    expect(result.salesTax.minor).toBe(560);
    expect(result.checkoutTotal.minor).toBe(8559);
  });

  it('handles a 0% state rate', () => {
    const result = computeUsCheckout({
      unitShelfPrice: usd(7999),
      quantity: 1,
      taxEstimate: ZERO_TAX,
    });
    expect(result.salesTax.minor).toBe(0);
    expect(result.checkoutTotal.minor).toBe(7999);
  });

  it('taxes the sale price, not the regular price', () => {
    const result = computeUsCheckout({
      unitShelfPrice: usd(10_000),
      unitSalePrice: usd(7999),
      quantity: 1,
      taxEstimate: makeTax(7),
    });
    expect(result.discount.minor).toBe(2001);
    expect(result.taxableSubtotal.minor).toBe(7999);
    expect(result.salesTax.minor).toBe(560);
  });

  it('rounds once on the line total rather than per unit', () => {
    // Per-unit: 3 × round(3.33 × 7%) = 3 × 0.23 = 0.69
    // Line:     round(9.99 × 7%) = round(0.6993) = 0.70  ← correct
    const result = computeUsCheckout({
      unitShelfPrice: usd(333),
      quantity: 3,
      taxEstimate: makeTax(7),
    });
    expect(result.taxableSubtotal.minor).toBe(999);
    expect(result.salesTax.minor).toBe(70);
  });

  it('honours a manual local-rate override', () => {
    const override = makeTax(0, {
      combinedRateNano: rateFromPercent(8.875),
      source: 'manual',
      isStateLevelApproximation: false,
    });
    const result = computeUsCheckout({
      unitShelfPrice: usd(10_000),
      quantity: 1,
      taxEstimate: override,
    });
    // US$100 × 8.875% = US$8.875 → US$8.88
    expect(result.salesTax.minor).toBe(888);
    expect(result.isApproximate).toBe(false);
  });

  it('marks a state-level average as approximate', () => {
    const result = computeUsCheckout({
      unitShelfPrice: usd(10_000),
      quantity: 1,
      taxEstimate: makeTax(6, { isStateLevelApproximation: true }),
    });
    expect(result.isApproximate).toBe(true);
  });

  describe('category exemptions', () => {
    it('exempts clothing entirely in Vermont', () => {
      const vtClothing = makeTax(7, { taxability: 'exempt' });
      const result = computeUsCheckout({
        unitShelfPrice: usd(7999),
        quantity: 1,
        taxEstimate: vtClothing,
      });
      expect(result.salesTax.minor).toBe(0);
      expect(result.exemptionApplied).toBe(true);
      expect(result.checkoutTotal.minor).toBe(7999);
    });

    it('applies the New York US$110 clothing threshold per item, not per line', () => {
      const nyClothing = makeTax(4, {
        stateCode: 'NY',
        exemptionThresholdMinor: 11_000,
      });
      // Five US$100 shirts: each is under US$110, so all are exempt even though
      // the line total is US$500.
      const under = computeUsCheckout({
        unitShelfPrice: usd(10_000),
        quantity: 5,
        taxEstimate: nyClothing,
      });
      expect(under.exemptionApplied).toBe(true);
      expect(under.salesTax.minor).toBe(0);

      // One US$120 coat is at or above the threshold: fully taxable.
      const over = computeUsCheckout({
        unitShelfPrice: usd(12_000),
        quantity: 1,
        taxEstimate: nyClothing,
      });
      expect(over.exemptionApplied).toBe(false);
      expect(over.salesTax.minor).toBe(480);
    });

    it('applies the threshold to the discounted price', () => {
      const nyClothing = makeTax(4, { stateCode: 'NY', exemptionThresholdMinor: 11_000 });
      // US$120 marked down to US$99 drops below the threshold → exempt.
      const result = computeUsCheckout({
        unitShelfPrice: usd(12_000),
        unitSalePrice: usd(9_900),
        quantity: 1,
        taxEstimate: nyClothing,
      });
      expect(result.exemptionApplied).toBe(true);
      expect(result.salesTax.minor).toBe(0);
    });

    it('treats unknown taxability as taxable, the conservative direction', () => {
      const result = computeUsCheckout({
        unitShelfPrice: usd(10_000),
        quantity: 1,
        taxEstimate: makeTax(6, { taxability: 'unknown' }),
      });
      expect(result.salesTax.minor).toBe(600);
    });
  });

  describe('invalid input', () => {
    it('rejects a negative price', () => {
      expect(() =>
        computeUsCheckout({ unitShelfPrice: usd(-100), quantity: 1, taxEstimate: ZERO_TAX }),
      ).toThrow(SalesTaxError);
    });

    it('rejects a zero or fractional quantity', () => {
      expect(() =>
        computeUsCheckout({ unitShelfPrice: usd(100), quantity: 0, taxEstimate: ZERO_TAX }),
      ).toThrow(SalesTaxError);
      expect(() =>
        computeUsCheckout({ unitShelfPrice: usd(100), quantity: 1.5, taxEstimate: ZERO_TAX }),
      ).toThrow(SalesTaxError);
    });

    it('rejects a sale price above the shelf price', () => {
      expect(() =>
        computeUsCheckout({
          unitShelfPrice: usd(1000),
          unitSalePrice: usd(2000),
          quantity: 1,
          taxEstimate: ZERO_TAX,
        }),
      ).toThrow(SalesTaxError);
    });

    it('rejects a CAD price on the U.S. side', () => {
      expect(() =>
        computeUsCheckout({ unitShelfPrice: cad(100), quantity: 1, taxEstimate: ZERO_TAX }),
      ).toThrow(SalesTaxError);
    });
  });
});

/* ================================================================== */
/* Canadian sales tax                                                 */
/* ================================================================== */

describe('Canadian sales tax', () => {
  it('computes Quebec GST + QST separately on the pre-tax base', () => {
    const result = computeCanadianTax(cad(10_000), 'QC', CURRENT_RULESET);
    expect(result.federal.minor).toBe(500); // 5% GST
    expect(result.provincial.minor).toBe(998); // 9.975% QST → C$9.975 → C$9.98
    expect(result.total.minor).toBe(1498);
    expect(result.provincialLabel).toBe('QST');
    expect(result.regime).toBe('GST_PST');
  });

  it('does not compound QST on top of GST', () => {
    // If QST were compounded it would be 9.975% of C$105 = C$10.47, not C$9.98.
    const result = computeCanadianTax(cad(10_000), 'QC', CURRENT_RULESET);
    expect(result.provincial.minor).toBe(998);
  });

  it('computes Ontario HST as a single 13%', () => {
    const result = computeCanadianTax(cad(10_000), 'ON', CURRENT_RULESET);
    expect(result.total.minor).toBe(1300);
    expect(result.combinedRatePercent).toBe(13);
    expect(result.regime).toBe('HST');
  });

  it('computes Nova Scotia HST at the reduced 14%', () => {
    const result = computeCanadianTax(cad(10_000), 'NS', CURRENT_RULESET);
    expect(result.total.minor).toBe(1400);
  });

  it('computes British Columbia GST + PST at 12%', () => {
    const result = computeCanadianTax(cad(10_000), 'BC', CURRENT_RULESET);
    expect(result.federal.minor).toBe(500);
    expect(result.provincial.minor).toBe(700);
    expect(result.provincialLabel).toBe('PST');
  });

  it('computes Saskatchewan PST at 6%', () => {
    const result = computeCanadianTax(cad(10_000), 'SK', CURRENT_RULESET);
    expect(result.provincial.minor).toBe(600);
  });

  it('computes Manitoba RST at 7%', () => {
    const result = computeCanadianTax(cad(10_000), 'MB', CURRENT_RULESET);
    expect(result.provincial.minor).toBe(700);
    expect(result.provincialLabel).toBe('RST');
  });

  it('computes Alberta as GST only', () => {
    const result = computeCanadianTax(cad(10_000), 'AB', CURRENT_RULESET);
    expect(result.total.minor).toBe(500);
    expect(result.provincialLabel).toBeNull();
  });

  it('charges nothing on zero-rated goods', () => {
    const result = computeCanadianTax(cad(10_000), 'QC', CURRENT_RULESET, 'zero_rated');
    expect(result.total.minor).toBe(0);
    expect(result.taxability).toBe('zero_rated');
  });

  it('defaults packaged groceries to zero-rated and everything else to standard', () => {
    expect(defaultTaxabilityForCategory('grocery_packaged_food')).toBe('zero_rated');
    expect(defaultTaxabilityForCategory('clothing')).toBe('standard');
  });

  it('rejects USD amounts and negative bases', () => {
    expect(() => computeCanadianTax(usd(100), 'QC', CURRENT_RULESET)).toThrow(CanadianTaxError);
    expect(() => computeCanadianTax(cad(-100), 'QC', CURRENT_RULESET)).toThrow(
      CanadianTaxError,
    );
  });
});

/* ================================================================== */
/* Border tax collection                                              */
/* ================================================================== */

describe('taxes collected at the border', () => {
  it('charges tax on the dutiable value PLUS the duty payable', () => {
    // C$100 dutiable + C$18 duty = C$118 base, at Quebec's 14.975%.
    const result = computeBorderTax(cad(10_000), cad(1_800), 'QC', CURRENT_RULESET);
    expect(result.federal.minor).toBe(590); // 5% of C$118
    expect(result.provincial.minor).toBe(1177); // 9.975% of C$118 → C$11.7705
    expect(result.total.minor).toBe(1767);
  });

  it('collects the full HST for HST provinces', () => {
    const result = computeBorderTax(cad(10_000), cad(0), 'ON', CURRENT_RULESET);
    expect(result.total.minor).toBe(1300);
  });

  it('collects GST only for provinces with no CBSA collection agreement', () => {
    // Alberta has no provincial sales tax at all.
    const result = computeBorderTax(cad(10_000), cad(0), 'AB', CURRENT_RULESET);
    expect(result.total.minor).toBe(500);
    expect(result.provincial.minor).toBe(0);
  });

  it('collects QST at the border for Quebec residents', () => {
    expect(CURRENT_RULESET.canadianTax.provinces.QC.borderCollectsProvincial).toBe(true);
    const result = computeBorderTax(cad(10_000), cad(0), 'QC', CURRENT_RULESET);
    expect(result.provincial.minor).toBe(998);
  });
});

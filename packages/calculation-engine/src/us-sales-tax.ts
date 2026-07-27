/**
 * U.S. sales-tax application.
 *
 * This module only APPLIES a rate; it never decides one. Rate discovery is a
 * provider concern (`USSalesTaxProvider`), because the correct rate depends on
 * street-level jurisdiction data this app does not have. Keeping the two apart
 * is what stops a state-average rate from being presented as a checkout total.
 *
 * Vermont and New York are the demo focus and both exempt clothing, which the
 * `exemptionThresholdMinor` field models: NY exempts clothing under US$110 from
 * the 4% state portion, VT exempts clothing outright.
 */

import {
  type Money,
  type Rate,
  type SalesTaxEstimateData,
  multiplyByRate,
  add,
  subtract,
  zero,
  clampAtZero,
  lessThan,
  rateToPercent,
} from '@borderworth/shared';

export interface UsCheckoutBreakdown {
  /** Undiscounted shelf price × quantity. */
  readonly shelfSubtotal: Money;
  /** Amount taken off by a sale price. Always >= 0. */
  readonly discount: Money;
  /** What tax is actually charged on, after discount and exemptions. */
  readonly taxableSubtotal: Money;
  readonly salesTax: Money;
  readonly checkoutTotal: Money;
  readonly appliedRate: Rate;
  readonly appliedRatePercent: number;
  /** True when the item was fully or partly exempt. */
  readonly exemptionApplied: boolean;
  /** True when the rate was a state-level average, not a resolved local rate. */
  readonly isApproximate: boolean;
}

export interface UsCheckoutInput {
  /** Regular shelf price for a single unit. */
  readonly unitShelfPrice: Money;
  /** Sale price for a single unit, when on promotion. */
  readonly unitSalePrice?: Money | null;
  readonly quantity: number;
  readonly taxEstimate: SalesTaxEstimateData;
}

export class SalesTaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SalesTaxError';
  }
}

/**
 * Computes the U.S. checkout total.
 *
 *   taxableSubtotal = (salePrice ?? shelfPrice) × quantity, less any exemption
 *   salesTax        = taxableSubtotal × combinedRate
 *   checkoutTotal   = discountedSubtotal + salesTax
 *
 * Tax is computed on the discounted price, matching U.S. retail practice for
 * store discounts. Rounding is a single half-up step at the tax line; per-unit
 * rounding would drift on multi-quantity items.
 */
export function computeUsCheckout(input: UsCheckoutInput): UsCheckoutBreakdown {
  const { unitShelfPrice, unitSalePrice, quantity, taxEstimate } = input;

  if (unitShelfPrice.currency !== 'USD') {
    throw new SalesTaxError(`U.S. prices must be in USD, received ${unitShelfPrice.currency}`);
  }
  if (unitShelfPrice.minor < 0) {
    throw new SalesTaxError('Price cannot be negative');
  }
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new SalesTaxError(`Quantity must be a positive integer, received ${quantity}`);
  }
  if (unitSalePrice && unitSalePrice.minor > unitShelfPrice.minor) {
    throw new SalesTaxError('Sale price cannot exceed the regular shelf price');
  }

  const shelfSubtotal = multiplyByQuantityChecked(unitShelfPrice, quantity);
  const effectiveUnitPrice = unitSalePrice ?? unitShelfPrice;
  const discountedSubtotal = multiplyByQuantityChecked(effectiveUnitPrice, quantity);
  const discount = clampAtZero(subtract(shelfSubtotal, discountedSubtotal));

  const { taxableSubtotal, exemptionApplied } = applyTaxability(
    discountedSubtotal,
    effectiveUnitPrice,
    quantity,
    taxEstimate,
  );

  const appliedRate = taxEstimate.combinedRateNano as Rate;
  const salesTax = multiplyByRate(taxableSubtotal, appliedRate);
  const checkoutTotal = add(discountedSubtotal, salesTax);

  return {
    shelfSubtotal,
    discount,
    taxableSubtotal,
    salesTax,
    checkoutTotal,
    appliedRate,
    appliedRatePercent: rateToPercent(appliedRate),
    exemptionApplied,
    isApproximate: taxEstimate.isStateLevelApproximation,
  };
}

function multiplyByQuantityChecked(amount: Money, quantity: number): Money {
  const minor = amount.minor * quantity;
  if (!Number.isSafeInteger(minor)) {
    throw new SalesTaxError('Line total exceeds safe integer range');
  }
  return { currency: amount.currency, minor };
}

/**
 * Resolves how much of the subtotal is taxable.
 *
 * The per-unit threshold check matters: New York's clothing exemption applies
 * per item, so five US$100 shirts are each exempt even though the line total is
 * US$500. Applying the threshold to the line total would wrongly tax all of it.
 */
function applyTaxability(
  discountedSubtotal: Money,
  effectiveUnitPrice: Money,
  quantity: number,
  taxEstimate: SalesTaxEstimateData,
): { taxableSubtotal: Money; exemptionApplied: boolean } {
  switch (taxEstimate.taxability) {
    case 'exempt':
      return { taxableSubtotal: zero('USD'), exemptionApplied: true };

    case 'reduced':
    case 'taxable': {
      const threshold = taxEstimate.exemptionThresholdMinor;
      if (threshold === null) {
        return { taxableSubtotal: discountedSubtotal, exemptionApplied: false };
      }
      // Below the per-item threshold the item is exempt; at or above it, the
      // full price is taxable (these thresholds are cliffs, not deductions).
      const unitIsExempt = lessThan(effectiveUnitPrice, {
        currency: 'USD',
        minor: threshold,
      });
      return unitIsExempt
        ? { taxableSubtotal: zero('USD'), exemptionApplied: true }
        : { taxableSubtotal: discountedSubtotal, exemptionApplied: false };
    }

    case 'unknown':
    default:
      // Unknown taxability is treated as taxable — the conservative direction,
      // since understating cost could turn a SKIP into a false BUY. The provider
      // result carries the warning that surfaces this to the user.
      return { taxableSubtotal: discountedSubtotal, exemptionApplied: false };
  }
}

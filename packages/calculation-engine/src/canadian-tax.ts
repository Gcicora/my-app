/**
 * Canadian sales tax.
 *
 * Used for two different purposes, which must not be conflated:
 *
 *  1. The Canadian comparison price — what the same item costs at checkout in
 *     the user's home province (retail sales tax).
 *  2. Import taxes collected at the border by CBSA on the value above the
 *     personal exemption.
 *
 * They use the same rate tables but different bases, and case 2 depends on
 * whether CBSA collects the provincial portion for that province at all.
 */

import {
  type Money,
  type ProvinceCode,
  type Rate,
  add,
  multiplyByRate,
  rateFromPercent,
  zero,
} from '@borderworth/shared';
import type { ProvincialTaxRule, RuleSet } from './rules';

/** How a product is treated for GST/HST purposes. */
export type CanadianTaxability =
  /** Standard rated — full GST/HST plus provincial tax. */
  | 'standard'
  /** Zero-rated (basic groceries, prescription drugs): 0% but still "taxable". */
  | 'zero_rated'
  /** Exempt (no tax charged). */
  | 'exempt';

export interface CanadianTaxBreakdown {
  readonly federal: Money;
  readonly provincial: Money;
  readonly total: Money;
  readonly federalRatePercent: number;
  readonly provincialRatePercent: number;
  readonly combinedRatePercent: number;
  readonly regime: ProvincialTaxRule['regime'];
  /** `HST`, `QST`, `PST`, `RST`, or null when GST-only. */
  readonly provincialLabel: string | null;
  readonly taxability: CanadianTaxability;
}

export class CanadianTaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanadianTaxError';
  }
}

export function getProvinceRule(
  ruleSet: RuleSet,
  provinceCode: ProvinceCode,
): ProvincialTaxRule {
  const rule = ruleSet.canadianTax.provinces[provinceCode];
  if (!rule) {
    throw new CanadianTaxError(`No tax rule for province ${provinceCode}`);
  }
  return rule;
}

/**
 * Default taxability by category. Basic groceries are zero-rated in Canada, but
 * many packaged snacks and prepared foods are NOT — so grocery items default to
 * zero-rated with the caveat surfaced in the UI, and the user can override.
 */
export function defaultTaxabilityForCategory(category: string): CanadianTaxability {
  return category === 'grocery_packaged_food' ? 'zero_rated' : 'standard';
}

/**
 * Computes Canadian sales tax on a base amount.
 *
 * Both the federal and provincial portions are calculated on the pre-tax base.
 * Quebec de-compounded QST from GST in 2013, so QST applies to the pre-GST
 * price — no province currently compounds, which is why a single formula works.
 */
export function computeCanadianTax(
  base: Money,
  provinceCode: ProvinceCode,
  ruleSet: RuleSet,
  taxability: CanadianTaxability = 'standard',
): CanadianTaxBreakdown {
  if (base.currency !== 'CAD') {
    throw new CanadianTaxError(
      `Canadian tax applies to CAD amounts, received ${base.currency}`,
    );
  }
  if (base.minor < 0) {
    throw new CanadianTaxError('Cannot compute tax on a negative amount');
  }

  const rule = getProvinceRule(ruleSet, provinceCode);

  if (taxability !== 'standard') {
    return {
      federal: zero('CAD'),
      provincial: zero('CAD'),
      total: zero('CAD'),
      federalRatePercent: 0,
      provincialRatePercent: 0,
      combinedRatePercent: 0,
      regime: rule.regime,
      provincialLabel: rule.provincialLabel,
      taxability,
    };
  }

  const federalRate = rateFromPercent(rule.federalRatePercent);
  const provincialRate = rateFromPercent(rule.provincialRatePercent);

  const federal = multiplyByRate(base, federalRate);
  const provincial = multiplyByRate(base, provincialRate);

  return {
    federal,
    provincial,
    total: add(federal, provincial),
    federalRatePercent: rule.federalRatePercent,
    provincialRatePercent: rule.provincialRatePercent,
    combinedRatePercent: rule.federalRatePercent + rule.provincialRatePercent,
    regime: rule.regime,
    provincialLabel: rule.provincialLabel,
    taxability,
  };
}

/**
 * Computes the taxes CBSA collects at the border on the dutiable value.
 *
 * Differs from retail tax in two ways:
 *  - The base includes any duty payable (tax is charged on value + duty).
 *  - The provincial portion is collected only for provinces where CBSA has a
 *    collection agreement. For the others (AB and the territories, which are
 *    GST-only anyway) only GST applies at the border.
 */
export function computeBorderTax(
  dutiableValue: Money,
  dutyPayable: Money,
  provinceCode: ProvinceCode,
  ruleSet: RuleSet,
  taxability: CanadianTaxability = 'standard',
): CanadianTaxBreakdown {
  const rule = getProvinceRule(ruleSet, provinceCode);
  const base = add(dutiableValue, dutyPayable);
  const full = computeCanadianTax(base, provinceCode, ruleSet, taxability);

  if (rule.borderCollectsProvincial) {
    return full;
  }

  // Province not covered by a CBSA collection agreement: GST only at the border.
  return {
    ...full,
    provincial: zero('CAD'),
    total: full.federal,
    provincialRatePercent: 0,
    combinedRatePercent: full.federalRatePercent,
  };
}

/** Combined retail rate for a province, for display in explanations. */
export function combinedRateFor(ruleSet: RuleSet, provinceCode: ProvinceCode): Rate {
  const rule = getProvinceRule(ruleSet, provinceCode);
  return rateFromPercent(rule.federalRatePercent + rule.provincialRatePercent);
}

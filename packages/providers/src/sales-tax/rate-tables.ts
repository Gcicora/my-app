/**
 * U.S. sales-tax reference data.
 *
 * ⚠️  These are STATE-LEVEL rates plus a small set of hand-verified local
 * jurisdictions. They are explicitly NOT a substitute for a real tax API, and
 * every result derived from the state table is returned as `approximate` with
 * `isStateLevelApproximation: true`.
 *
 * The demo focus (Quebec residents shopping in Vermont and New York) is modelled
 * in more detail because those are the jurisdictions the initial users will
 * actually stand in.
 *
 * Verified 2026-07-27 via published state guidance. Re-verify before release.
 */

import type { ProductCategory, UsStateCode } from '@borderworth/shared';

export interface StateTaxRule {
  readonly stateCode: UsStateCode;
  readonly name: string;
  /** Statewide base rate, percent. */
  readonly stateRatePercent: number;
  /**
   * Typical combined state+local rate, percent. Used only to show a plausible
   * range; never presented as an exact checkout rate.
   */
  readonly typicalCombinedPercent: number;
  /** Highest combined rate seen in the state, for the "could be as high as" hint. */
  readonly maxCombinedPercent: number;
  /** Categories exempt statewide. */
  readonly exemptCategories: readonly ProductCategory[];
  /**
   * Per-item price below which a category is exempt, in USD minor units.
   * New York's clothing exemption is the canonical example.
   */
  readonly categoryThresholds?: Readonly<Partial<Record<ProductCategory, number>>>;
  readonly effectiveDate: string;
}

/** Five states levy no general sales tax at all. */
const NO_SALES_TAX: readonly UsStateCode[] = ['AK', 'DE', 'MT', 'NH', 'OR'];

function noTax(stateCode: UsStateCode, name: string): StateTaxRule {
  return {
    stateCode,
    name,
    stateRatePercent: 0,
    typicalCombinedPercent: 0,
    maxCombinedPercent: 0,
    exemptCategories: [],
    effectiveDate: '2020-01-01',
  };
}

function state(
  stateCode: UsStateCode,
  name: string,
  stateRatePercent: number,
  typicalCombinedPercent: number,
  maxCombinedPercent: number,
  extra: Partial<StateTaxRule> = {},
): StateTaxRule {
  return {
    stateCode,
    name,
    stateRatePercent,
    typicalCombinedPercent,
    maxCombinedPercent,
    exemptCategories: [],
    effectiveDate: '2026-01-01',
    ...extra,
  };
}

export const STATE_TAX_RULES: Readonly<Record<UsStateCode, StateTaxRule>> = {
  AK: noTax('AK', 'Alaska'),
  DE: noTax('DE', 'Delaware'),
  MT: noTax('MT', 'Montana'),
  NH: noTax('NH', 'New Hampshire'),
  OR: noTax('OR', 'Oregon'),

  // Vermont: 6% state, plus an optional 1% local option tax in some towns.
  // Clothing is exempt statewide — a major factor for Quebec cross-border
  // shoppers, and the reason Scenario 1 shows zero U.S. sales tax.
  VT: state('VT', 'Vermont', 6, 6, 7, {
    exemptCategories: ['clothing', 'footwear', 'grocery_packaged_food'],
  }),

  // New York: 4% state + local (typically 4–4.875%). Clothing and footwear
  // under US$110 per item are exempt from the 4% state portion statewide;
  // some localities (including New York City) also exempt their portion.
  NY: state('NY', 'New York', 4, 8.52, 8.875, {
    exemptCategories: ['grocery_packaged_food'],
    categoryThresholds: { clothing: 11_000, footwear: 11_000 },
  }),

  AL: state('AL', 'Alabama', 4, 9.29, 12.5),
  AZ: state('AZ', 'Arizona', 5.6, 8.38, 11.2),
  AR: state('AR', 'Arkansas', 6.5, 9.46, 12.625),
  CA: state('CA', 'California', 7.25, 8.85, 10.75, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  CO: state('CO', 'Colorado', 2.9, 7.81, 11.2, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  CT: state('CT', 'Connecticut', 6.35, 6.35, 6.35, {
    exemptCategories: ['grocery_packaged_food'],
    categoryThresholds: { clothing: 5_000 },
  }),
  DC: state('DC', 'District of Columbia', 6, 6, 6, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  FL: state('FL', 'Florida', 6, 7.02, 8, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  GA: state('GA', 'Georgia', 4, 7.4, 9, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  HI: state('HI', 'Hawaii', 4, 4.5, 4.5),
  ID: state('ID', 'Idaho', 6, 6.03, 9),
  IL: state('IL', 'Illinois', 6.25, 8.86, 11.5),
  IN: state('IN', 'Indiana', 7, 7, 7, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  IA: state('IA', 'Iowa', 6, 6.94, 7, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  KS: state('KS', 'Kansas', 6.5, 8.78, 11.6),
  KY: state('KY', 'Kentucky', 6, 6, 6, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  LA: state('LA', 'Louisiana', 4.45, 9.56, 12.95),
  ME: state('ME', 'Maine', 5.5, 5.5, 5.5, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  MD: state('MD', 'Maryland', 6, 6, 6, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  MA: state('MA', 'Massachusetts', 6.25, 6.25, 6.25, {
    exemptCategories: ['grocery_packaged_food'],
    categoryThresholds: { clothing: 17_500, footwear: 17_500 },
  }),
  MI: state('MI', 'Michigan', 6, 6, 6, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  MN: state('MN', 'Minnesota', 6.875, 7.52, 9.025, {
    exemptCategories: ['clothing', 'footwear', 'grocery_packaged_food'],
  }),
  MS: state('MS', 'Mississippi', 7, 7.07, 8),
  MO: state('MO', 'Missouri', 4.225, 8.29, 11.988),
  NE: state('NE', 'Nebraska', 5.5, 6.97, 8, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  NV: state('NV', 'Nevada', 6.85, 8.24, 8.375, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  NJ: state('NJ', 'New Jersey', 6.625, 6.6, 6.625, {
    exemptCategories: ['clothing', 'footwear', 'grocery_packaged_food'],
  }),
  NM: state('NM', 'New Mexico', 4.875, 7.72, 8.9375),
  NC: state('NC', 'North Carolina', 4.75, 7, 7.5),
  ND: state('ND', 'North Dakota', 5, 7.04, 8.5, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  OH: state('OH', 'Ohio', 5.75, 7.24, 8, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  OK: state('OK', 'Oklahoma', 4.5, 8.99, 11.5),
  PA: state('PA', 'Pennsylvania', 6, 6.34, 8, {
    exemptCategories: ['clothing', 'footwear', 'grocery_packaged_food'],
  }),
  RI: state('RI', 'Rhode Island', 7, 7, 7, {
    exemptCategories: ['grocery_packaged_food'],
    categoryThresholds: { clothing: 25_000, footwear: 25_000 },
  }),
  SC: state('SC', 'South Carolina', 6, 7.5, 9, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  SD: state('SD', 'South Dakota', 4.2, 6.11, 7.5),
  TN: state('TN', 'Tennessee', 7, 9.55, 9.75),
  TX: state('TX', 'Texas', 6.25, 8.2, 8.25, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  UT: state('UT', 'Utah', 6.1, 7.25, 9.05),
  VA: state('VA', 'Virginia', 5.3, 5.77, 7),
  WA: state('WA', 'Washington', 6.5, 9.38, 10.6, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  WV: state('WV', 'West Virginia', 6, 6.57, 7, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  WI: state('WI', 'Wisconsin', 5, 5.7, 7.9, {
    exemptCategories: ['grocery_packaged_food'],
  }),
  WY: state('WY', 'Wyoming', 4, 5.44, 6, {
    exemptCategories: ['grocery_packaged_food'],
  }),
};

export function hasNoSalesTax(stateCode: UsStateCode): boolean {
  return NO_SALES_TAX.includes(stateCode);
}

/**
 * Hand-verified local rates for the demo corridor. Keyed by 5-digit ZIP.
 *
 * This table exists to demonstrate the difference between a resolved local rate
 * and a state-level guess — not to be comprehensive. Anything not listed here
 * falls back to the approximate path.
 */
export interface LocalTaxRule {
  readonly zipCode: string;
  readonly city: string;
  readonly stateCode: UsStateCode;
  readonly stateRatePercent: number;
  readonly countyRatePercent: number;
  readonly cityRatePercent: number;
  readonly specialRatePercent: number;
  readonly effectiveDate: string;
}

export const LOCAL_TAX_RULES: readonly LocalTaxRule[] = [
  // Vermont — Burlington levies the 1% local option tax.
  {
    zipCode: '05401',
    city: 'Burlington',
    stateCode: 'VT',
    stateRatePercent: 6,
    countyRatePercent: 0,
    cityRatePercent: 1,
    specialRatePercent: 0,
    effectiveDate: '2026-01-01',
  },
  // South Burlington — also a local-option town.
  {
    zipCode: '05403',
    city: 'South Burlington',
    stateCode: 'VT',
    stateRatePercent: 6,
    countyRatePercent: 0,
    cityRatePercent: 1,
    specialRatePercent: 0,
    effectiveDate: '2026-01-01',
  },
  // St. Albans — no local option, so the state rate is the whole rate.
  {
    zipCode: '05478',
    city: 'St. Albans',
    stateCode: 'VT',
    stateRatePercent: 6,
    countyRatePercent: 0,
    cityRatePercent: 0,
    specialRatePercent: 0,
    effectiveDate: '2026-01-01',
  },
  // New York — Plattsburgh, Clinton County: 4% state + 4% county.
  {
    zipCode: '12901',
    city: 'Plattsburgh',
    stateCode: 'NY',
    stateRatePercent: 4,
    countyRatePercent: 4,
    cityRatePercent: 0,
    specialRatePercent: 0,
    effectiveDate: '2026-01-01',
  },
  // New York City: 4% state + 4.5% city + 0.375% MCTD.
  {
    zipCode: '10001',
    city: 'New York',
    stateCode: 'NY',
    stateRatePercent: 4,
    countyRatePercent: 0,
    cityRatePercent: 4.5,
    specialRatePercent: 0.375,
    effectiveDate: '2026-01-01',
  },
];

export function findLocalRule(
  stateCode: UsStateCode,
  zipCode: string | null | undefined,
): LocalTaxRule | null {
  if (!zipCode) return null;
  const normalized = zipCode.trim().slice(0, 5);
  return (
    LOCAL_TAX_RULES.find(
      (rule) => rule.zipCode === normalized && rule.stateCode === stateCode,
    ) ?? null
  );
}

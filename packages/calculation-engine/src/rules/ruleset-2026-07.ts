/**
 * Rule set 2026.07.0
 *
 * ⚠️  VERIFICATION STATUS
 * The values below were verified on 2026-07-27 through search results that cite
 * the official CBSA and CRA pages listed in each `source`. The build environment's
 * network policy returns HTTP 403 for cbsa-asfc.gc.ca, canada.ca and
 * bankofcanada.ca, so those pages could not be fetched and read directly.
 * `verificationMethod: 'search_summary'` records this honestly.
 *
 * Before any production release, each table must be re-checked against the
 * primary source and the method changed to 'direct'. See
 * docs/CALCULATION-RULES.md § Rule update process.
 */

import type { ProvinceCode, SupportedCategory } from '@borderworth/shared';
import type {
  CanadianTaxRules,
  DutyRule,
  DutyRules,
  ExemptionRules,
  ProvincialTaxRule,
  RuleSet,
} from './types';

const CBSA_EXEMPTION_SOURCE = {
  name: 'CBSA Memorandum D2-3-1 — Personal Exemptions for Residents Returning to Canada',
  url: 'https://www.cbsa-asfc.gc.ca/publications/dm-md/d2/d2-3-1-eng.html',
  lastVerifiedAt: '2026-07-27',
  verificationMethod: 'search_summary',
} as const;

/* ------------------------------------------------------------------ */
/* Personal exemptions                                                 */
/* ------------------------------------------------------------------ */

/**
 * Tiers are ordered ascending by `minHours`; the engine selects the highest tier
 * whose `minHours` is satisfied.
 *
 * The 24-hour tier is `isAllOrNothing: true`. Per D2-3-1, tariff item 9804.40.00
 * may be claimed only if the total value of goods imported does not exceed
 * CAN$200 — exceeding it forfeits the exemption on the whole amount, it does not
 * merely tax the excess. Modelling this as a threshold rather than a cliff would
 * materially understate the cost of a basket just over C$200.
 */
const exemption: ExemptionRules = {
  source: CBSA_EXEMPTION_SOURCE,
  tiers: [
    {
      tariffItem: '9804.40.00',
      minHours: 24,
      allowanceCadMinor: 20_000, // C$200
      isAllOrNothing: true,
      requiresGoodsToAccompany: true,
      labelKey: 'exemption.tier.24h',
    },
    {
      tariffItem: '9804.10.00',
      minHours: 48,
      allowanceCadMinor: 80_000, // C$800
      isAllOrNothing: false,
      requiresGoodsToAccompany: true,
      labelKey: 'exemption.tier.48h',
    },
    {
      // 7 days = 168 hours. Goods other than alcohol/tobacco need not accompany
      // the traveller; BorderWorth surfaces this as guidance only and does not
      // model unaccompanied declarations.
      tariffItem: '9804.20.00',
      minHours: 168,
      allowanceCadMinor: 80_000, // C$800
      isAllOrNothing: false,
      requiresGoodsToAccompany: false,
      labelKey: 'exemption.tier.7d',
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Canadian sales tax                                                  */
/* ------------------------------------------------------------------ */

const CRA_TAX_SOURCE = {
  name: 'CRA — GST/HST rates by province, with provincial PST/QST/RST authorities',
  url: 'https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate.html',
  lastVerifiedAt: '2026-07-27',
  verificationMethod: 'search_summary',
} as const;

function gstOnly(provinceCode: ProvinceCode, nameKey: string): ProvincialTaxRule {
  return {
    provinceCode,
    nameKey,
    federalRatePercent: 5,
    provincialRatePercent: 0,
    regime: 'GST_ONLY',
    provincialLabel: null,
    borderCollectsProvincial: false,
    effectiveDate: '2008-01-01',
  };
}

function hst(
  provinceCode: ProvinceCode,
  nameKey: string,
  provincialRatePercent: number,
  effectiveDate: string,
): ProvincialTaxRule {
  return {
    provinceCode,
    nameKey,
    federalRatePercent: 5,
    provincialRatePercent,
    regime: 'HST',
    provincialLabel: 'HST',
    // HST is a single tax administered federally, so the full rate is collected
    // at the border for returning residents of HST provinces.
    borderCollectsProvincial: true,
    effectiveDate,
  };
}

const provinces: Record<ProvinceCode, ProvincialTaxRule> = {
  AB: gstOnly('AB', 'province.AB'),
  NT: gstOnly('NT', 'province.NT'),
  NU: gstOnly('NU', 'province.NU'),
  YT: gstOnly('YT', 'province.YT'),

  ON: hst('ON', 'province.ON', 8, '2010-07-01'),
  // Nova Scotia reduced its provincial HST portion from 10% to 9% (15% → 14%)
  // effective 2025-04-01.
  NS: hst('NS', 'province.NS', 9, '2025-04-01'),
  NB: hst('NB', 'province.NB', 10, '2016-07-01'),
  NL: hst('NL', 'province.NL', 10, '2016-07-01'),
  PE: hst('PE', 'province.PE', 10, '2016-10-01'),

  BC: {
    provinceCode: 'BC',
    nameKey: 'province.BC',
    federalRatePercent: 5,
    provincialRatePercent: 7,
    regime: 'GST_PST',
    provincialLabel: 'PST',
    borderCollectsProvincial: true,
    effectiveDate: '2013-04-01',
  },
  SK: {
    provinceCode: 'SK',
    nameKey: 'province.SK',
    federalRatePercent: 5,
    provincialRatePercent: 6,
    regime: 'GST_PST',
    provincialLabel: 'PST',
    borderCollectsProvincial: true,
    effectiveDate: '2017-03-23',
  },
  MB: {
    provinceCode: 'MB',
    nameKey: 'province.MB',
    federalRatePercent: 5,
    provincialRatePercent: 7,
    regime: 'GST_PST',
    provincialLabel: 'RST',
    borderCollectsProvincial: true,
    effectiveDate: '2019-07-01',
  },
  QC: {
    provinceCode: 'QC',
    nameKey: 'province.QC',
    federalRatePercent: 5,
    // QST is 9.975%, applied to the pre-GST price (not compounded on GST) since
    // 2013-01-01. Representable exactly as an integer nano rate.
    provincialRatePercent: 9.975,
    regime: 'GST_PST',
    provincialLabel: 'QST',
    borderCollectsProvincial: true,
    effectiveDate: '2013-01-01',
  },
};

const canadianTax: CanadianTaxRules = { provinces, source: CRA_TAX_SOURCE };

/* ------------------------------------------------------------------ */
/* Duty                                                                */
/* ------------------------------------------------------------------ */

const CUSTOMS_TARIFF_SOURCE = {
  name: 'Canadian Customs Tariff (MFN rates) via CBSA Duty and Taxes Estimator category guidance',
  url: 'https://www.cbsa-asfc.gc.ca/travel-voyage/dutyrates-tauxdroits-eng.html',
  lastVerifiedAt: '2026-07-27',
  verificationMethod: 'search_summary',
} as const;

function duty(
  category: SupportedCategory,
  mfnLowPercent: number,
  mfnHighPercent: number,
  noteKey: string,
  mayAttractSurtax = false,
): DutyRule {
  return {
    category,
    mfnLowPercent,
    mfnHighPercent,
    // CUSMA-originating goods from the U.S. or Mexico enter duty-free. Note this
    // requires the goods to ORIGINATE there, not merely be sold there.
    cusmaPercent: 0,
    mayAttractSurtax,
    noteKey,
  };
}

const dutyCategories: Record<SupportedCategory, DutyRule> = {
  // Apparel carries some of the highest MFN rates in the tariff, typically
  // 16–18%. Most U.S.-bought clothing is manufactured in Asia and therefore
  // does NOT qualify for CUSMA — this is the single biggest surprise for
  // shoppers, so the note key calls it out explicitly.
  clothing: duty('clothing', 16, 18, 'duty.note.clothing'),
  footwear: duty('footwear', 16, 20, 'duty.note.footwear'),
  // Most consumer electronics are MFN duty-free under the Information
  // Technology Agreement, regardless of origin.
  consumer_electronics: duty('consumer_electronics', 0, 0, 'duty.note.electronics'),
  small_appliances: duty('small_appliances', 0, 9, 'duty.note.smallAppliances', true),
  toys_and_games: duty('toys_and_games', 0, 8, 'duty.note.toys'),
  cosmetics_personal_care: duty('cosmetics_personal_care', 0, 6.5, 'duty.note.cosmetics'),
  household_goods: duty('household_goods', 0, 11, 'duty.note.household', true),
  // Food is highly heterogeneous: many staples are duty-free, but supply-managed
  // goods (dairy, poultry, eggs) attract prohibitive over-quota rates. The high
  // end of the range is deliberately wide to avoid understating.
  grocery_packaged_food: duty('grocery_packaged_food', 0, 20, 'duty.note.grocery'),
  furniture_home_decor: duty('furniture_home_decor', 0, 9.5, 'duty.note.furniture', true),
  automotive_accessories: duty('automotive_accessories', 0, 8.5, 'duty.note.automotive', true),
  books_and_media: duty('books_and_media', 0, 0, 'duty.note.books'),
};

const dutyRules: DutyRules = { categories: dutyCategories, source: CUSTOMS_TARIFF_SOURCE };

/* ------------------------------------------------------------------ */
/* Rule set                                                            */
/* ------------------------------------------------------------------ */

export const RULESET_2026_07: RuleSet = {
  id: '2026.07.0',
  effectiveDate: '2026-07-01',
  exemption,
  canadianTax,
  duty: dutyRules,
  disclaimerKeys: [
    'rules.disclaimer.estimateOnly',
    'rules.disclaimer.officerDecides',
    'rules.disclaimer.originMatters',
    'rules.disclaimer.verifyBeforeRelease',
  ],
};

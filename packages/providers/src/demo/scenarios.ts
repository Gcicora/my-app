/**
 * The ten demo scenarios.
 *
 * Each one loads a complete, pre-populated trip so the whole product can be
 * walked through with no credentials and no network. They double as the fixtures
 * for `scenarios.test.ts` in the calculation engine.
 *
 * All prices are SAMPLE DATA and are labelled as such wherever they surface.
 */

import type { ProvinceCode, UsStateCode, ProductCategory } from '@borderworth/shared';

export interface DemoScenarioItem {
  readonly productName: string;
  readonly brand: string | null;
  readonly model: string | null;
  readonly barcode: string | null;
  readonly category: ProductCategory;
  readonly countryOfOrigin: string | null;
  readonly unitShelfPriceUsdMinor: number;
  readonly unitSalePriceUsdMinor: number | null;
  readonly quantity: number;
  readonly usStateCode: UsStateCode;
  readonly zipCode: string | null;
  readonly manualCanadianPriceCadMinor: number | null;
  readonly travellerIndex: number;
}

export interface DemoScenario {
  readonly id: string;
  /** i18n key for the scenario title. */
  readonly titleKey: string;
  /** i18n key for what the scenario is meant to demonstrate. */
  readonly descriptionKey: string;
  readonly provinceCode: ProvinceCode;
  readonly departureAt: string;
  readonly returnAt: string;
  readonly travellerNames: readonly string[];
  readonly cardMarkupPercent: number;
  readonly items: readonly DemoScenarioItem[];
  /** What the user should see. Used in the demo screen to set expectations. */
  readonly expectedOutcomeKey: string;
}

const DEPARTURE = '2026-07-24T19:00:00.000Z';
const RETURN_30H = '2026-07-26T01:00:00.000Z';
const RETURN_52H = '2026-07-26T23:00:00.000Z';
const RETURN_SAME_DAY = '2026-07-25T01:00:00.000Z';

function item(overrides: Partial<DemoScenarioItem> = {}): DemoScenarioItem {
  return {
    productName: 'Classic Quilted Vest',
    brand: 'Northbound',
    model: 'NB-QV-100',
    barcode: '0000000000017',
    category: 'clothing',
    countryOfOrigin: 'US',
    unitShelfPriceUsdMinor: 7_999,
    unitSalePriceUsdMinor: null,
    quantity: 1,
    usStateCode: 'VT',
    zipCode: '05401',
    manualCanadianPriceCadMinor: 14_999,
    travellerIndex: 0,
    ...overrides,
  };
}

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  {
    id: 'qc-30h-clothing-vt',
    titleKey: 'demo.scenario.1.title',
    descriptionKey: 'demo.scenario.1.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_30H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [item()],
    expectedOutcomeKey: 'demo.scenario.1.expected',
  },
  {
    id: 'qc-30h-basket-under-200',
    titleKey: 'demo.scenario.2.title',
    descriptionKey: 'demo.scenario.2.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_30H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({ unitShelfPriceUsdMinor: 5_000, manualCanadianPriceCadMinor: 9_000 }),
      item({
        productName: 'Maple Breakfast Cereal',
        brand: 'Northfield',
        model: null,
        barcode: '0064200115322',
        category: 'grocery_packaged_food',
        unitShelfPriceUsdMinor: 599,
        manualCanadianPriceCadMinor: 899,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.2.expected',
  },
  {
    id: 'qc-30h-basket-crosses-200',
    titleKey: 'demo.scenario.3.title',
    descriptionKey: 'demo.scenario.3.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_30H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({ unitShelfPriceUsdMinor: 5_000, manualCanadianPriceCadMinor: 9_000 }),
      item({
        productName: 'Trail Running Shoes',
        brand: 'Summit',
        model: 'SM-TR-22',
        barcode: '0195244712847',
        category: 'footwear',
        countryOfOrigin: 'VN',
        unitShelfPriceUsdMinor: 12_000,
        manualCanadianPriceCadMinor: 19_999,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.3.expected',
  },
  {
    id: 'on-52h-electronics',
    titleKey: 'demo.scenario.4.title',
    descriptionKey: 'demo.scenario.4.description',
    provinceCode: 'ON',
    departureAt: DEPARTURE,
    returnAt: RETURN_52H,
    travellerNames: ['Jordan'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Sony WH-1000XM5 Wireless Headphones',
        brand: 'Sony',
        model: 'WH-1000XM5',
        barcode: '0027242920217',
        category: 'consumer_electronics',
        countryOfOrigin: 'CN',
        unitShelfPriceUsdMinor: 49_900,
        usStateCode: 'NY',
        zipCode: '12901',
        manualCanadianPriceCadMinor: 64_999,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.4.expected',
  },
  {
    id: 'bc-same-day',
    titleKey: 'demo.scenario.5.title',
    descriptionKey: 'demo.scenario.5.description',
    provinceCode: 'BC',
    departureAt: DEPARTURE,
    returnAt: RETURN_SAME_DAY,
    travellerNames: ['Riley'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Cotton T-Shirt',
        brand: null,
        model: null,
        barcode: null,
        countryOfOrigin: 'BD',
        unitShelfPriceUsdMinor: 3_000,
        usStateCode: 'WA',
        zipCode: null,
        manualCanadianPriceCadMinor: 6_000,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.5.expected',
  },
  {
    id: 'exact-barcode-match',
    titleKey: 'demo.scenario.6.title',
    descriptionKey: 'demo.scenario.6.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_52H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Sony WH-1000XM5 Wireless Headphones',
        brand: 'Sony',
        model: 'WH-1000XM5',
        barcode: '0027242920217',
        category: 'consumer_electronics',
        countryOfOrigin: 'CN',
        unitShelfPriceUsdMinor: 39_900,
        usStateCode: 'NY',
        zipCode: '12901',
        // Left null so the demo Canadian price provider supplies the offers.
        manualCanadianPriceCadMinor: null,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.6.expected',
  },
  {
    id: 'non-exact-match',
    titleKey: 'demo.scenario.7.title',
    descriptionKey: 'demo.scenario.7.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_52H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Tide Original Liquid Laundry Detergent',
        brand: 'Tide',
        model: null,
        barcode: '0037000127109',
        category: 'household_goods',
        unitShelfPriceUsdMinor: 1_297,
        manualCanadianPriceCadMinor: null,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.7.expected',
  },
  {
    id: 'unknown-origin',
    titleKey: 'demo.scenario.8.title',
    descriptionKey: 'demo.scenario.8.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_SAME_DAY,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Winter Jacket',
        brand: null,
        model: null,
        barcode: null,
        countryOfOrigin: null,
        unitShelfPriceUsdMinor: 12_000,
        manualCanadianPriceCadMinor: 30_000,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.8.expected',
  },
  {
    id: 'offline-manual',
    titleKey: 'demo.scenario.9.title',
    descriptionKey: 'demo.scenario.9.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_30H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Storage Bins (set of 3)',
        brand: null,
        model: null,
        barcode: null,
        category: 'household_goods',
        unitShelfPriceUsdMinor: 4_999,
        zipCode: null,
        manualCanadianPriceCadMinor: 9_999,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.9.expected',
  },
  {
    id: 'regulated-category',
    titleKey: 'demo.scenario.10.title',
    descriptionKey: 'demo.scenario.10.description',
    provinceCode: 'QC',
    departureAt: DEPARTURE,
    returnAt: RETURN_52H,
    travellerNames: ['Camille'],
    cardMarkupPercent: 2.5,
    items: [
      item({
        productName: 'Kentucky Straight Bourbon Whiskey 750ml',
        brand: 'Demo Distillery',
        model: null,
        barcode: '0082184090565',
        category: 'alcohol',
        unitShelfPriceUsdMinor: 2_999,
        manualCanadianPriceCadMinor: null,
      }),
    ],
    expectedOutcomeKey: 'demo.scenario.10.expected',
  },
];

export function findScenario(id: string): DemoScenario | undefined {
  return DEMO_SCENARIOS.find((scenario) => scenario.id === id);
}

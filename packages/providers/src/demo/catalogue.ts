/**
 * Demo product catalogue and Canadian offer data.
 *
 * ⚠️  EVERY price here is INVENTED SAMPLE DATA. Nothing in this file was
 * scraped, and nothing represents a real current price at a real retailer.
 * Retailer names are used only to make the demo legible; all offers carry
 * `isDemoData: true`, which the UI renders as a visible "Demo data" badge.
 *
 * Barcodes are real GTIN structures with valid check digits so that the
 * barcode-normalization path is genuinely exercised, but the product/price
 * pairings are illustrative.
 */

import type { ProductLookup, RetailOfferData } from '@borderworth/shared';

export interface DemoProduct {
  readonly barcode: string;
  readonly lookup: ProductLookup;
  /** Typical U.S. shelf price in USD minor units, for prefilling the demo. */
  readonly typicalUsPriceUsdMinor: number;
  readonly offers: readonly RetailOfferData[];
}

const RETRIEVED_AT = '2026-07-27T12:00:00.000Z';

function offer(
  id: string,
  retailer: string,
  title: string,
  priceCadMinor: number,
  overrides: Partial<RetailOfferData> = {},
): RetailOfferData {
  return {
    id,
    retailer,
    title,
    priceCadMinor,
    shippingCadMinor: 0,
    availability: 'in_stock',
    packageSize: null,
    url: null,
    retrievedAt: RETRIEVED_AT,
    matchTier: 'similar_only',
    matchScore: 0,
    matchExplanationKey: 'match.similar_only',
    source: 'demo',
    sourceId: 'demo',
    sourceTrust: 'demo',
    isDemoData: true,
    ...overrides,
  };
}

/* ------------------------------------------------------------------ */
/* Products                                                            */
/* ------------------------------------------------------------------ */

export const DEMO_PRODUCTS: readonly DemoProduct[] = [
  /* --- Scenario 1: clothing in Vermont --- */
  {
    barcode: '0000000000017',
    typicalUsPriceUsdMinor: 7_999,
    lookup: {
      barcode: '0000000000017',
      name: 'Classic Quilted Vest',
      brand: 'Northbound',
      model: 'NB-QV-100',
      variant: 'Navy, Medium',
      category: 'clothing',
      rawCategory: 'Apparel > Outerwear > Vests',
      packageSize: null,
      imageUrls: [],
      // Deliberately unknown: most U.S.-sold apparel is made in Asia, and this
      // drives Scenario 8's unknown-origin MAYBE verdict.
      countryOfOrigin: null,
    },
    offers: [
      offer(
        '10000000-0000-4000-8000-000000000001',
        'Demo Outfitters CA',
        'Northbound Classic Quilted Vest — Navy',
        14_999,
        { source: 'demo#gtin:0000000000017', matchTier: 'exact_upc', url: null },
      ),
      offer(
        '10000000-0000-4000-8000-000000000002',
        'Demo Department Store',
        'Quilted Puffer Vest Navy Mens',
        12_999,
      ),
    ],
  },

  /* --- Scenario 4/6/7: consumer electronics --- */
  {
    barcode: '0027242920217',
    typicalUsPriceUsdMinor: 49_900,
    lookup: {
      barcode: '0027242920217',
      name: 'Sony WH-1000XM5 Wireless Headphones',
      brand: 'Sony',
      model: 'WH-1000XM5',
      variant: 'Black',
      category: 'consumer_electronics',
      rawCategory: 'Electronics > Audio > Headphones',
      packageSize: null,
      imageUrls: [],
      countryOfOrigin: 'CN',
    },
    offers: [
      offer(
        '10000000-0000-4000-8000-000000000003',
        'Demo Electronics CA',
        'Sony WH-1000XM5 Wireless Headphones',
        64_999,
        { source: 'demo#gtin:0027242920217', matchTier: 'exact_upc' },
      ),
      offer(
        '10000000-0000-4000-8000-000000000004',
        'Demo Marketplace CA',
        'Sony Wireless Over-Ear Headphones Black',
        59_999,
        { shippingCadMinor: 1_499, availability: 'unknown' },
      ),
      offer(
        '10000000-0000-4000-8000-000000000005',
        'Demo Warehouse CA',
        'Sony WH-1000XM4 Wireless Headphones',
        44_999,
      ),
    ],
  },

  /* --- Package-size normalization demo --- */
  {
    barcode: '0037000127109',
    typicalUsPriceUsdMinor: 1_297,
    lookup: {
      barcode: '0037000127109',
      name: 'Tide Original Liquid Laundry Detergent',
      brand: 'Tide',
      model: null,
      variant: 'Original',
      category: 'household_goods',
      rawCategory: 'Household > Laundry > Detergent',
      packageSize: { quantity: 1.47, unit: 'l' },
      imageUrls: [],
      countryOfOrigin: 'US',
    },
    offers: [
      // Deliberately a DIFFERENT size, so the demo shows normalization working.
      offer(
        '10000000-0000-4000-8000-000000000006',
        'Demo Grocery CA',
        'Tide Original Liquid Laundry Detergent',
        2_299,
        { packageSize: { quantity: 2.72, unit: 'l' }, matchTier: 'brand_title_size' },
      ),
      offer(
        '10000000-0000-4000-8000-000000000007',
        'Demo Pharmacy CA',
        'Tide Original Liquid Detergent 1.47L',
        1_899,
        { packageSize: { quantity: 1.47, unit: 'l' }, source: 'demo#gtin:0037000127109' },
      ),
    ],
  },

  /* --- Footwear, high duty when non-CUSMA --- */
  {
    barcode: '0195244712847',
    typicalUsPriceUsdMinor: 12_000,
    lookup: {
      barcode: '0195244712847',
      name: 'Trail Running Shoes',
      brand: 'Summit',
      model: 'SM-TR-22',
      variant: 'Grey, US 10',
      category: 'footwear',
      rawCategory: 'Footwear > Athletic',
      packageSize: null,
      imageUrls: [],
      countryOfOrigin: 'VN',
    },
    offers: [
      offer(
        '10000000-0000-4000-8000-000000000008',
        'Demo Sports CA',
        'Summit SM-TR-22 Trail Running Shoes Grey',
        19_999,
        { source: 'demo#gtin:0195244712847', matchTier: 'exact_upc' },
      ),
    ],
  },

  /* --- Grocery, zero-rated in Canada --- */
  {
    barcode: '0064200115322',
    typicalUsPriceUsdMinor: 599,
    lookup: {
      barcode: '0064200115322',
      name: 'Maple Breakfast Cereal',
      brand: 'Northfield',
      model: null,
      variant: null,
      category: 'grocery_packaged_food',
      rawCategory: 'Groceries > Breakfast > Cereal',
      packageSize: { quantity: 340, unit: 'g' },
      imageUrls: [],
      countryOfOrigin: 'US',
    },
    offers: [
      offer(
        '10000000-0000-4000-8000-000000000009',
        'Demo Grocery CA',
        'Northfield Maple Breakfast Cereal 500g',
        899,
        { packageSize: { quantity: 500, unit: 'g' } },
      ),
    ],
  },

  /* --- Regulated: must be blocked, never priced --- */
  {
    barcode: '0082184090565',
    typicalUsPriceUsdMinor: 2_999,
    lookup: {
      barcode: '0082184090565',
      name: 'Kentucky Straight Bourbon Whiskey 750ml',
      brand: 'Demo Distillery',
      model: null,
      variant: null,
      category: 'alcohol',
      rawCategory: 'Beverages > Alcoholic > Whiskey',
      packageSize: { quantity: 750, unit: 'ml' },
      imageUrls: [],
      countryOfOrigin: 'US',
    },
    offers: [],
  },
];

export function findDemoProduct(gtin13: string): DemoProduct | undefined {
  return DEMO_PRODUCTS.find((product) => product.barcode === gtin13);
}

/** Every demo offer, for the keyword-based Canadian price search. */
export const ALL_DEMO_OFFERS: readonly RetailOfferData[] = DEMO_PRODUCTS.flatMap(
  (product) => product.offers,
);

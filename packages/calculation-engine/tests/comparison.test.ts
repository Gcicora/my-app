import { describe, expect, it } from 'vitest';
import type { RetailOfferData } from '@borderworth/shared';
import { evaluateOffer, rankOffers, type ComparisonTarget } from '../src/comparison';

function offer(overrides: Partial<RetailOfferData> = {}): RetailOfferData {
  return {
    id: '00000000-0000-4000-8000-00000000000a',
    retailer: 'Demo Retailer',
    title: 'Sony WH-1000XM5 Wireless Headphones',
    priceCadMinor: 49_999,
    shippingCadMinor: 0,
    availability: 'in_stock',
    packageSize: null,
    url: 'https://example.com/product',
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

const target: ComparisonTarget = {
  barcode: '027242920217',
  brand: 'Sony',
  model: 'WH-1000XM5',
  name: 'Sony WH-1000XM5 Wireless Headphones',
  variant: null,
  packageSize: null,
};

describe('match tiers', () => {
  it('scores an exact UPC match highest', () => {
    // The mock providers encode the barcode in the source field.
    const result = evaluateOffer(target, offer({ source: 'mock#gtin:0027242920217' }));
    expect(result.matchTier).toBe('exact_upc');
    expect(result.matchScore).toBeGreaterThan(0.9);
  });

  it('matches a UPC-A against its EAN-13 form', () => {
    // 12-digit UPC-A vs the same code with a leading zero.
    const result = evaluateOffer(
      { ...target, barcode: '027242920217' },
      offer({ source: 'mock#gtin:0027242920217' }),
    );
    expect(result.matchTier).toBe('exact_upc');
  });

  it('falls back to an exact model-number match', () => {
    const result = evaluateOffer(
      { ...target, barcode: null },
      offer({ title: 'SONY WH1000XM5 Noise Cancelling Headphones' }),
    );
    expect(result.matchTier).toBe('exact_model');
  });

  it('scores brand + exact title + same size as a strong match', () => {
    const result = evaluateOffer(
      {
        ...target,
        barcode: null,
        model: null,
        name: 'Tide Original Laundry Detergent',
        brand: 'Tide',
        packageSize: { quantity: 1.47, unit: 'l' },
      },
      offer({
        title: 'Tide Original Laundry Detergent',
        packageSize: { quantity: 1.47, unit: 'l' },
      }),
    );
    expect(result.matchTier).toBe('brand_title_size');
  });

  it('flags a close-but-not-exact title as non-exact', () => {
    const result = evaluateOffer(
      { ...target, barcode: null, model: null },
      offer({ title: 'Sony Wireless Over-Ear Headphones Black' }),
    );
    expect(result.matchTier).toBe('brand_close_title');
    expect(result.cautionKeys).toContain('compare.caution.notExactModel');
  });

  it('marks an unrelated product as similar-only', () => {
    const result = evaluateOffer(
      { ...target, barcode: null, model: null, brand: null },
      offer({ title: 'Generic Bluetooth Earphones' }),
    );
    expect(result.matchTier).toBe('similar_only');
    expect(result.cautionKeys).toContain('compare.caution.notExactModel');
  });
});

describe('package-size normalization', () => {
  const detergentTarget: ComparisonTarget = {
    barcode: null,
    brand: 'Tide',
    model: null,
    name: 'Tide Original Laundry Detergent',
    variant: null,
    packageSize: { quantity: 1.47, unit: 'l' },
  };

  it('never treats a different package size as an exact match', () => {
    const result = evaluateOffer(
      detergentTarget,
      offer({
        title: 'Tide Original Laundry Detergent',
        packageSize: { quantity: 2.72, unit: 'l' },
        priceCadMinor: 1_999,
      }),
    );
    expect(result.matchTier).not.toBe('brand_title_size');
    expect(result.wasRescaled).toBe(true);
    expect(result.cautionKeys).toContain('compare.caution.sizeNormalized');
  });

  it('rescales the Canadian price onto the U.S. package size', () => {
    const result = evaluateOffer(
      detergentTarget,
      offer({
        title: 'Tide Original Laundry Detergent',
        packageSize: { quantity: 2.72, unit: 'l' },
        priceCadMinor: 1_999, // C$19.99 for 2.72 L
      }),
    );
    // C$19.99 × (1.47 / 2.72) = C$10.80
    expect(result.normalizedPriceCad.minor).toBe(1080);
  });

  it('penalises an offer whose size is not comparable at all', () => {
    const result = evaluateOffer(
      detergentTarget,
      offer({ packageSize: { quantity: 500, unit: 'g' }, title: 'Tide Powder Detergent' }),
    );
    expect(result.cautionKeys).toContain('compare.caution.sizeNotComparable');
    expect(result.wasRescaled).toBe(false);
  });

  it('computes a unit price for cost-per-unit display', () => {
    const result = evaluateOffer(
      detergentTarget,
      offer({ packageSize: { quantity: 2.72, unit: 'l' }, priceCadMinor: 1_999 }),
    );
    expect(result.unitPrice?.baseUnit).toBe('ml');
    expect(result.unitPrice?.amountMinorPerBaseUnit).toBeCloseTo(1999 / 2720, 6);
  });
});

describe('landed price', () => {
  it('includes shipping in the price that drives the verdict', () => {
    const result = evaluateOffer(
      target,
      offer({ priceCadMinor: 49_999, shippingCadMinor: 1_500 }),
    );
    expect(result.landedPriceCad.minor).toBe(51_499);
  });

  it('warns when shipping is unknown and treats it as zero', () => {
    const result = evaluateOffer(target, offer({ shippingCadMinor: null }));
    expect(result.landedPriceCad.minor).toBe(49_999);
    expect(result.cautionKeys).toContain('compare.caution.shippingUnknown');
  });
});

describe('availability and demo flags', () => {
  it('penalises an out-of-stock offer', () => {
    const inStock = evaluateOffer(target, offer({ source: 'mock#gtin:0027242920217' }));
    const outOfStock = evaluateOffer(
      target,
      offer({ source: 'mock#gtin:0027242920217', availability: 'out_of_stock' }),
    );
    expect(outOfStock.matchScore).toBeLessThan(inStock.matchScore);
    expect(outOfStock.cautionKeys).toContain('compare.caution.outOfStock');
  });

  it('always labels demo data', () => {
    expect(evaluateOffer(target, offer({ isDemoData: true })).cautionKeys).toContain(
      'compare.caution.demoData',
    );
  });
});

describe('rankOffers', () => {
  it('ranks by match quality first, then by landed price', () => {
    const ranked = rankOffers(target, [
      offer({
        id: '00000000-0000-4000-8000-000000000001',
        title: 'Generic Earbuds',
        priceCadMinor: 999,
      }),
      offer({
        id: '00000000-0000-4000-8000-000000000002',
        source: 'mock#gtin:0027242920217',
        priceCadMinor: 49_999,
      }),
      offer({
        id: '00000000-0000-4000-8000-000000000003',
        source: 'mock#gtin:0027242920217',
        priceCadMinor: 47_999,
      }),
    ]);
    // Exact-UPC matches outrank the cheap unrelated product...
    expect(ranked[0].matchTier).toBe('exact_upc');
    // ...and among equal-quality matches the cheaper one wins.
    expect(ranked[0].offer.priceCadMinor).toBe(47_999);
    expect(ranked[2].offer.title).toBe('Generic Earbuds');
  });

  it('returns at most five offers', () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      offer({ id: `00000000-0000-4000-8000-00000000000${i}`, priceCadMinor: 10_000 + i }),
    );
    expect(rankOffers(target, many)).toHaveLength(5);
  });

  it('returns an empty list when there are no offers', () => {
    expect(rankOffers(target, [])).toHaveLength(0);
  });
});

import { describe, expect, it } from 'vitest';
import { cad } from '../src/money';
import {
  areComparable,
  formatSize,
  normalizeSize,
  parsePackageSize,
  rescalePrice,
  resolveUnit,
  sizeRatio,
  unitPrice,
} from '../src/units';

describe('resolveUnit', () => {
  it('resolves common spellings and abbreviations', () => {
    expect(resolveUnit('ml')?.code).toBe('ml');
    expect(resolveUnit('mL')?.code).toBe('ml');
    expect(resolveUnit('millilitres')?.code).toBe('ml');
    expect(resolveUnit('fl oz')?.code).toBe('floz');
    expect(resolveUnit('lbs')?.code).toBe('lb');
    expect(resolveUnit('ct')?.code).toBe('item');
  });

  it('returns null for unknown units rather than guessing', () => {
    expect(resolveUnit('sploops')).toBeNull();
    expect(resolveUnit(null)).toBeNull();
  });
});

describe('parsePackageSize', () => {
  it('parses simple label forms', () => {
    expect(parsePackageSize('750 ml')).toEqual({ quantity: 750, unit: 'ml' });
    expect(parsePackageSize('1.5L')).toEqual({ quantity: 1.5, unit: 'l' });
    expect(parsePackageSize('12 ct')).toEqual({ quantity: 12, unit: 'item' });
    expect(parsePackageSize('16 fl oz')).toEqual({ quantity: 16, unit: 'floz' });
  });

  it('expands multi-packs to the total quantity', () => {
    expect(parsePackageSize('2 x 500g')).toEqual({ quantity: 1000, unit: 'g' });
    expect(parsePackageSize('6x355ml')).toEqual({ quantity: 2130, unit: 'ml' });
  });

  it('defaults a bare number to a count', () => {
    expect(parsePackageSize('12')).toEqual({ quantity: 12, unit: 'item' });
  });

  it('returns null rather than inventing a unit', () => {
    expect(parsePackageSize('large')).toBeNull();
    expect(parsePackageSize('0 ml')).toBeNull();
    expect(parsePackageSize(null)).toBeNull();
  });
});

describe('normalizeSize', () => {
  it('reduces to base units', () => {
    expect(normalizeSize({ quantity: 1.5, unit: 'l' })?.baseQuantity).toBe(1500);
    expect(normalizeSize({ quantity: 1, unit: 'kg' })?.baseQuantity).toBe(1000);
    expect(normalizeSize({ quantity: 1, unit: 'lb' })?.baseQuantity).toBeCloseTo(453.59237, 5);
  });

  it('rejects non-positive quantities', () => {
    expect(normalizeSize({ quantity: 0, unit: 'ml' })).toBeNull();
    expect(normalizeSize({ quantity: -1, unit: 'ml' })).toBeNull();
  });
});

describe('comparability across dimensions', () => {
  it('refuses to compare mass against volume', () => {
    const mass = normalizeSize({ quantity: 500, unit: 'g' });
    const volume = normalizeSize({ quantity: 500, unit: 'ml' });
    expect(areComparable(mass, volume)).toBe(false);
    expect(sizeRatio(mass, volume)).toBeNull();
  });

  it('compares like dimensions across units', () => {
    const litre = normalizeSize({ quantity: 1, unit: 'l' });
    const millilitres = normalizeSize({ quantity: 750, unit: 'ml' });
    expect(areComparable(litre, millilitres)).toBe(true);
    expect(sizeRatio(millilitres, litre)).toBeCloseTo(0.75, 9);
  });
});

describe('package-size normalization for price comparison', () => {
  it('rescales a 1 L Canadian price onto a 750 ml U.S. package', () => {
    const usPackage = normalizeSize({ quantity: 750, unit: 'ml' });
    const canadianPackage = normalizeSize({ quantity: 1, unit: 'l' });
    // C$6.49 per litre → C$4.87 per 750 ml
    const rescaled = rescalePrice(cad(649), canadianPackage, usPackage);
    expect(rescaled?.minor).toBe(487);
  });

  it('returns null when the sizes are not comparable', () => {
    const mass = normalizeSize({ quantity: 500, unit: 'g' });
    const volume = normalizeSize({ quantity: 500, unit: 'ml' });
    expect(rescalePrice(cad(1000), mass, volume)).toBeNull();
  });

  it('converts across imperial and metric within a dimension', () => {
    const usPackage = normalizeSize({ quantity: 16, unit: 'oz' }); // 453.59 g
    const canadianPackage = normalizeSize({ quantity: 500, unit: 'g' });
    const rescaled = rescalePrice(cad(500), canadianPackage, usPackage);
    // C$5.00 per 500 g → C$4.54 per 453.59 g
    expect(rescaled?.minor).toBe(454);
  });
});

describe('unitPrice', () => {
  it('computes cost per base unit', () => {
    const size = normalizeSize({ quantity: 750, unit: 'ml' });
    const price = unitPrice(cad(649), size);
    expect(price?.baseUnit).toBe('ml');
    expect(price?.amountMinorPerBaseUnit).toBeCloseTo(649 / 750, 9);
  });

  it('computes cost per item for counted packs', () => {
    const size = normalizeSize({ quantity: 12, unit: 'item' });
    expect(unitPrice(cad(1200), size)?.amountMinorPerBaseUnit).toBe(100);
  });

  it('returns null without a size', () => {
    expect(unitPrice(cad(1000), null)).toBeNull();
  });
});

describe('formatSize', () => {
  it('renders a size label', () => {
    expect(formatSize({ quantity: 750, unit: 'ml' })).toBe('750 ml');
    expect(formatSize(null)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  add,
  allocateEvenly,
  cad,
  convert,
  fromMajor,
  multiplyByQuantity,
  multiplyByRate,
  multiplyRates,
  parseUserAmount,
  percentOf,
  rateFromDecimal,
  rateFromPercent,
  subtract,
  toMajorString,
  usd,
} from '../src/money';

describe('fromMajor', () => {
  it('converts decimal strings exactly', () => {
    expect(fromMajor('79.99', 'USD').minor).toBe(7999);
    expect(fromMajor('0.01', 'CAD').minor).toBe(1);
    expect(fromMajor('1000', 'CAD').minor).toBe(100_000);
  });

  it('does not lose precision on values that are inexact as floats', () => {
    // The classic failure: 79.99 * 100 === 7998.999999999999 in float math.
    expect(fromMajor(79.99, 'USD').minor).toBe(7999);
    expect(fromMajor(0.29, 'USD').minor).toBe(29);
    expect(fromMajor(1.1, 'USD').minor).toBe(110);
  });

  it('rejects more than two decimal places rather than silently truncating', () => {
    expect(() => fromMajor('1.005', 'CAD')).toThrow(MoneyError);
    expect(() => fromMajor('79.999', 'USD')).toThrow(MoneyError);
  });

  it('accepts trailing zeros beyond two decimals', () => {
    expect(fromMajor('79.9900', 'USD').minor).toBe(7999);
  });

  it('rejects negative, invalid and non-finite input', () => {
    expect(() => fromMajor('abc', 'CAD')).toThrow(MoneyError);
    expect(() => fromMajor('', 'CAD')).toThrow(MoneyError);
    expect(() => fromMajor(Number.NaN, 'CAD')).toThrow(MoneyError);
    expect(() => fromMajor(Number.POSITIVE_INFINITY, 'CAD')).toThrow(MoneyError);
  });

  it('supports negative amounts', () => {
    expect(fromMajor('-12.34', 'CAD').minor).toBe(-1234);
  });
});

describe('parseUserAmount', () => {
  it('accepts common Canadian and American input forms', () => {
    expect(parseUserAmount('C$79.99', 'CAD')?.minor).toBe(7999);
    expect(parseUserAmount('US$ 79.99', 'USD')?.minor).toBe(7999);
    expect(parseUserAmount('$1,299.00', 'CAD')?.minor).toBe(129_900);
    expect(parseUserAmount('79,99', 'CAD')?.minor).toBe(7999); // fr-CA decimal comma
  });

  it('returns null for unparseable input rather than throwing', () => {
    expect(parseUserAmount('', 'CAD')).toBeNull();
    expect(parseUserAmount('free', 'CAD')).toBeNull();
    expect(parseUserAmount('1.005', 'CAD')).toBeNull();
  });
});

describe('arithmetic', () => {
  it('adds and subtracts exactly', () => {
    expect(add(cad(1999), cad(1)).minor).toBe(2000);
    expect(subtract(cad(2000), cad(1)).minor).toBe(1999);
  });

  it('refuses to mix currencies', () => {
    expect(() => add(cad(100), usd(100) as never)).toThrow(MoneyError);
  });

  it('multiplies by an integer quantity without rounding', () => {
    expect(multiplyByQuantity(usd(7999), 3).minor).toBe(23_997);
  });

  it('rejects fractional or negative quantities', () => {
    expect(() => multiplyByQuantity(usd(100), 1.5)).toThrow(MoneyError);
    expect(() => multiplyByQuantity(usd(100), -1)).toThrow(MoneyError);
  });
});

describe('rounding to cents', () => {
  it('rounds half away from zero', () => {
    // 1000 cents × 0.005 = 5.0 exactly → 5
    expect(multiplyByRate(cad(1000), rateFromPercent(0.5)).minor).toBe(5);
    // 101 cents × 0.005 = 0.505 → 1
    expect(multiplyByRate(cad(101), rateFromPercent(0.5)).minor).toBe(1);
    // 100 cents × 0.005 = 0.5 → 1 (half up, not banker's rounding)
    expect(multiplyByRate(cad(100), rateFromPercent(0.5)).minor).toBe(1);
    // 99 cents × 0.005 = 0.495 → 0
    expect(multiplyByRate(cad(99), rateFromPercent(0.5)).minor).toBe(0);
  });

  it('rounds negative amounts away from zero symmetrically', () => {
    expect(multiplyByRate(cad(-100), rateFromPercent(0.5)).minor).toBe(-1);
  });

  it('computes Quebec QST at 9.975% exactly', () => {
    // C$100.00 × 9.975% = C$9.975 → C$9.98
    expect(multiplyByRate(cad(10_000), rateFromPercent(9.975)).minor).toBe(998);
    // C$79.99 × 9.975% = C$7.978... → C$7.98
    expect(multiplyByRate(cad(7999), rateFromPercent(9.975)).minor).toBe(798);
  });

  it('stays exact for large amounts where float math would drift', () => {
    // 1,000,000.00 CAD × 1.3947 — the BigInt intermediate matters here.
    const result = multiplyByRate(cad(100_000_000), rateFromDecimal(1.3947));
    expect(result.minor).toBe(139_470_000);
  });
});

describe('rates', () => {
  it('represents percentages exactly in nano units', () => {
    expect(rateFromPercent(9.975)).toBe(99_750_000);
    expect(rateFromPercent(0)).toBe(0);
    expect(rateFromPercent(2.5)).toBe(25_000_000);
  });

  it('multiplies rates without float drift', () => {
    const base = rateFromDecimal(1.36);
    const markup = rateFromDecimal(1.025);
    expect(multiplyRates(base, markup)).toBe(rateFromDecimal(1.394));
  });

  it('rejects negative rates', () => {
    expect(() => rateFromPercent(-1)).toThrow(MoneyError);
    expect(() => rateFromDecimal(-0.5)).toThrow(MoneyError);
  });
});

describe('convert', () => {
  it('applies a rate and rounds once', () => {
    // US$79.99 × 1.394 = C$111.506... → C$111.51
    expect(convert(usd(7999), 'CAD', rateFromDecimal(1.394)).minor).toBe(11_151);
  });

  it('is a no-op when the currency already matches', () => {
    const amount = cad(500);
    expect(convert(amount, 'CAD', rateFromDecimal(1.4))).toBe(amount);
  });
});

describe('allocateEvenly', () => {
  it('never loses or invents cents', () => {
    const parts = allocateEvenly(cad(1000), 3);
    expect(parts.map((p) => p.minor)).toEqual([334, 333, 333]);
    expect(parts.reduce((s, p) => s + p.minor, 0)).toBe(1000);
  });

  it('handles negative amounts', () => {
    const parts = allocateEvenly(cad(-1000), 3);
    expect(parts.reduce((s, p) => s + p.minor, 0)).toBe(-1000);
  });

  it('rejects a non-positive part count', () => {
    expect(() => allocateEvenly(cad(100), 0)).toThrow(MoneyError);
  });
});

describe('percentOf', () => {
  it('returns null instead of dividing by zero', () => {
    expect(percentOf(cad(500), cad(0))).toBeNull();
  });

  it('computes a percentage', () => {
    expect(percentOf(cad(250), cad(1000))).toBe(25);
  });
});

describe('toMajorString', () => {
  it('formats exactly, padding cents', () => {
    expect(toMajorString(cad(1234))).toBe('12.34');
    expect(toMajorString(cad(1200))).toBe('12.00');
    expect(toMajorString(cad(5))).toBe('0.05');
    expect(toMajorString(cad(-1234))).toBe('-12.34');
  });
});

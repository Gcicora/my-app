import { describe, expect, it } from 'vitest';
import { rateToDecimal, usd, cad, rateFromDecimal } from '@borderworth/shared';
import {
  FxError,
  computeEffectiveRate,
  convertUsdToCad,
  convertCadToUsd,
  manualSnapshot,
} from '../src/fx';
import { FIXED_NOW, makeRate, makeSnapshot } from './helpers';

describe('card foreign-exchange markup', () => {
  it('applies 0% markup — the effective rate equals the reference rate', () => {
    const rate = makeRate(0);
    expect(rateToDecimal(rate.effectiveRate)).toBeCloseTo(1.36, 9);
    expect(rate.effectiveRate).toBe(rate.baseRate);
  });

  it('applies the default 2.5% markup', () => {
    const rate = makeRate(2.5);
    // 1.36 × 1.025 = 1.394 exactly.
    expect(rateToDecimal(rate.effectiveRate)).toBeCloseTo(1.394, 9);
    expect(rate.effectiveRate).toBe(rateFromDecimal(1.394));
  });

  it('applies a 5% markup', () => {
    const rate = makeRate(5);
    // 1.36 × 1.05 = 1.428
    expect(rateToDecimal(rate.effectiveRate)).toBeCloseTo(1.428, 9);
  });

  it('rejects a negative markup', () => {
    expect(() => makeRate(-1)).toThrow(FxError);
  });

  it('rejects a non-positive base rate', () => {
    expect(() =>
      computeEffectiveRate(makeSnapshot({ baseUsdCadRateNano: 0 }), {
        cardMarkupPercent: 2.5,
        staleAfterHours: 36,
        now: FIXED_NOW,
      }),
    ).toThrow(FxError);
  });
});

describe('conversion', () => {
  it('converts USD to CAD at the effective rate', () => {
    // US$79.99 × 1.394 = C$111.50606 → C$111.51
    expect(convertUsdToCad(usd(7999), makeRate(2.5)).minor).toBe(11_151);
  });

  it('converts at 0% markup for comparison', () => {
    // US$79.99 × 1.36 = C$108.7864 → C$108.79
    expect(convertUsdToCad(usd(7999), makeRate(0)).minor).toBe(10_879);
  });

  it('refuses to convert an amount that is already CAD', () => {
    expect(() => convertUsdToCad(cad(100), makeRate())).toThrow(FxError);
  });

  it('converts CAD back to USD for display', () => {
    // C$111.51 ÷ 1.394 ≈ US$79.99
    expect(convertCadToUsd(cad(11_151), makeRate(2.5)).minor).toBeCloseTo(7999, -1);
  });
});

describe('weekend and holiday fallback', () => {
  it('surfaces that the observation is older than today', () => {
    // Retrieved Sunday, but the Bank of Canada last published on Friday.
    const rate = computeEffectiveRate(
      makeSnapshot({
        observationDate: '2026-07-24', // Friday
        retrievedAt: '2026-07-26T14:00:00.000Z', // Sunday
        isFallbackObservation: true,
      }),
      {
        cardMarkupPercent: 2.5,
        staleAfterHours: 36,
        now: new Date('2026-07-26T14:00:00.000Z'),
      },
    );
    expect(rate.isFallbackObservation).toBe(true);
    expect(rate.observationDate).toBe('2026-07-24');
    // The rate is still usable — the UI just has to say which day it is from.
    expect(rate.isStale).toBe(false);
  });

  it('flags a rate older than the staleness window', () => {
    const rate = computeEffectiveRate(
      makeSnapshot({ retrievedAt: '2026-07-20T15:00:00.000Z' }),
      { cardMarkupPercent: 2.5, staleAfterHours: 36, now: FIXED_NOW },
    );
    expect(rate.isStale).toBe(true);
    expect(rate.ageHours).toBeGreaterThan(36);
  });
});

describe('manual exchange rate', () => {
  it('builds a user-entered snapshot', () => {
    const snapshot = manualSnapshot(1.42, {
      id: '00000000-0000-4000-8000-000000000009',
      observationDate: '2026-07-27',
      now: FIXED_NOW,
    });
    expect(snapshot.kind).toBe('user_entered');
    expect(rateToDecimal(snapshot.baseUsdCadRateNano as never)).toBeCloseTo(1.42, 9);
  });

  it('rejects a zero or negative manual rate', () => {
    const options = {
      id: '00000000-0000-4000-8000-000000000009',
      observationDate: '2026-07-27',
    };
    expect(() => manualSnapshot(0, options)).toThrow(FxError);
    expect(() => manualSnapshot(-1.4, options)).toThrow(FxError);
  });
});

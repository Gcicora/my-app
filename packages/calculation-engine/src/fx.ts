/**
 * Foreign-exchange engine.
 *
 * Three rate concepts are kept strictly distinct, because conflating them is
 * how a shopping app quietly understates cost by 2–3%:
 *
 *   1. Official reference rate — what the Bank of Canada published.
 *   2. Effective card rate    — reference × (1 + card markup).
 *   3. User-entered rate      — whatever the user typed, used verbatim.
 *
 * The UI labels which one produced a number; it never shows a converted amount
 * without saying which rate it used and how old that rate is.
 */

import {
  type CurrencyCode,
  type Money,
  type Rate,
  RATE_ONE,
  ageInHours,
  convert,
  multiplyRates,
  rateFromDecimal,
  rateFromPercent,
  rateToDecimal,
  type ExchangeRateSnapshotData,
} from '@borderworth/shared';

export type RateKind = 'official_reference' | 'user_entered' | 'demo';

export interface EffectiveRate {
  /** Published rate before markup. */
  readonly baseRate: Rate;
  readonly cardMarkupPercent: number;
  /** baseRate × (1 + markup/100) — the rate actually applied to conversions. */
  readonly effectiveRate: Rate;
  /** Date the underlying observation refers to (YYYY-MM-DD). */
  readonly observationDate: string;
  /** When the value was fetched. */
  readonly retrievedAt: string;
  readonly provider: string;
  readonly kind: RateKind;
  /**
   * True when the observation is older than the date requested — typically a
   * weekend or statutory holiday, when the Bank of Canada publishes nothing.
   */
  readonly isFallbackObservation: boolean;
  /** True when the snapshot is older than the staleness window. */
  readonly isStale: boolean;
  readonly ageHours: number;
}

export interface EffectiveRateOptions {
  readonly cardMarkupPercent: number;
  /** Age beyond which the rate is flagged stale in the UI. */
  readonly staleAfterHours: number;
  /** Injectable clock so tests are deterministic. */
  readonly now?: Date;
}

export class FxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FxError';
  }
}

/**
 * Combines a published snapshot with the user's card markup.
 *
 *   effectiveRate = baseUsdCadRate × (1 + cardMarkupPercent / 100)
 *
 * The multiplication is done in integer nano-space, so 1.3847 × 1.025 is exact
 * rather than 1.4193175000000002.
 */
export function computeEffectiveRate(
  snapshot: ExchangeRateSnapshotData,
  options: EffectiveRateOptions,
): EffectiveRate {
  const { cardMarkupPercent, staleAfterHours, now = new Date() } = options;

  if (!Number.isFinite(cardMarkupPercent) || cardMarkupPercent < 0) {
    throw new FxError(
      `Card markup must be a non-negative percentage, received ${cardMarkupPercent}`,
    );
  }
  if (snapshot.baseUsdCadRateNano <= 0) {
    throw new FxError('Exchange rate must be positive');
  }

  const baseRate = snapshot.baseUsdCadRateNano as Rate;
  const markupMultiplier = (RATE_ONE + rateFromPercent(cardMarkupPercent)) as Rate;
  const effectiveRate = multiplyRates(baseRate, markupMultiplier);
  const ageHours = ageInHours(snapshot.retrievedAt, now);

  return {
    baseRate,
    cardMarkupPercent,
    effectiveRate,
    observationDate: snapshot.observationDate,
    retrievedAt: snapshot.retrievedAt,
    provider: snapshot.provider,
    kind: snapshot.kind,
    isFallbackObservation: snapshot.isFallbackObservation,
    isStale: ageHours > staleAfterHours,
    ageHours,
  };
}

/** Converts USD to CAD using an already-computed effective rate. */
export function convertUsdToCad(amount: Money, rate: EffectiveRate): Money {
  if (amount.currency !== 'USD') {
    throw new FxError(`Expected a USD amount, received ${amount.currency}`);
  }
  return convert(amount, 'CAD', rate.effectiveRate);
}

/** Converts CAD to USD — used only to display an equivalent, never for totals. */
export function convertCadToUsd(amount: Money, rate: EffectiveRate): Money {
  if (amount.currency !== 'CAD') {
    throw new FxError(`Expected a CAD amount, received ${amount.currency}`);
  }
  const inverse = rateFromDecimal(1 / rateToDecimal(rate.effectiveRate));
  return convert(amount, 'USD', inverse);
}

export function convertTo(amount: Money, target: CurrencyCode, rate: EffectiveRate): Money {
  if (amount.currency === target) return amount;
  return target === 'CAD' ? convertUsdToCad(amount, rate) : convertCadToUsd(amount, rate);
}

/** Builds a snapshot from a user-entered rate, e.g. one read off a bank app. */
export function manualSnapshot(
  usdCadRate: number,
  options: { id: string; observationDate: string; now?: Date },
): ExchangeRateSnapshotData {
  if (!Number.isFinite(usdCadRate) || usdCadRate <= 0) {
    throw new FxError(`Manual exchange rate must be a positive number, received ${usdCadRate}`);
  }
  const now = options.now ?? new Date();
  return {
    id: options.id,
    baseUsdCadRateNano: rateFromDecimal(usdCadRate),
    observationDate: options.observationDate,
    retrievedAt: now.toISOString(),
    provider: 'manual',
    isFallbackObservation: false,
    kind: 'user_entered',
  };
}

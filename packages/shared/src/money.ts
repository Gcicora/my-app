/**
 * Money and rate arithmetic.
 *
 * Design constraints:
 *  - Monetary amounts are ALWAYS integer minor units (cents). Never a float.
 *  - Rates are integer nano-units (1e-9) so that a percentage like 9.975% or an
 *    FX rate like 1.3847 is represented exactly as an integer.
 *  - Multiplication uses BigInt intermediates: a C$1,000,000 amount (1e8 cents)
 *    times a nano rate (~1e9) is ~1e17, which exceeds Number.MAX_SAFE_INTEGER.
 *    Doing it in BigInt and rounding once is exact.
 *  - Rounding is half-away-from-zero ("half up" for positive amounts), which is
 *    the convention used by CBSA and Canadian retail invoicing.
 *
 * There is deliberately no `Money.fromFloat(1.1)` shortcut that silently accepts
 * accumulated float error; `fromMajor` parses a decimal string or a number with
 * an explicit precision guard.
 */

export type CurrencyCode = 'CAD' | 'USD';

/** An exact monetary amount in integer minor units (cents). */
export interface Money {
  readonly currency: CurrencyCode;
  readonly minor: number;
}

/**
 * A multiplicative rate in integer nano-units. `RATE_SCALE` nano = 1.0.
 * Example: an FX rate of 1.3847 is 1_384_700_000n worth of nanos.
 */
export const RATE_SCALE = 1_000_000_000;

/** A rate expressed in nano-units. Branded to prevent mixing with raw numbers. */
export type Rate = number & { readonly __brand: 'Rate' };

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

export function money(minor: number, currency: CurrencyCode): Money {
  if (!Number.isFinite(minor)) {
    throw new MoneyError(`Money amount must be finite, received ${minor}`);
  }
  if (!Number.isInteger(minor)) {
    throw new MoneyError(
      `Money must be constructed from integer minor units, received ${minor}. ` +
        `Use fromMajor() to convert a decimal amount.`,
    );
  }
  if (!Number.isSafeInteger(minor)) {
    throw new MoneyError(`Money amount ${minor} exceeds safe integer range`);
  }
  return { currency, minor };
}

export const cad = (minor: number): Money => money(minor, 'CAD');
export const usd = (minor: number): Money => money(minor, 'USD');
export const zero = (currency: CurrencyCode): Money => money(0, currency);

/**
 * Converts a major-unit amount ("79.99", 79.99) into exact minor units.
 *
 * Numbers are routed through a string representation so that 79.99 does not
 * become 7998.999999999999. More than two decimal places is rejected rather
 * than silently truncated — an input like "1.005" is ambiguous and the caller
 * must decide how to round it.
 */
export function fromMajor(value: string | number, currency: CurrencyCode): Money {
  const text = typeof value === 'number' ? formatFiniteNumber(value) : value.trim();
  if (text === '') {
    throw new MoneyError('Cannot parse an empty amount');
  }
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    throw new MoneyError(`Invalid monetary amount: ${JSON.stringify(value)}`);
  }
  const [, sign, whole, fractionRaw = ''] = match;
  if (fractionRaw.length > 2) {
    // Allow trailing zeros beyond 2dp ("79.9900") but reject real precision loss.
    if (!/^0+$/.test(fractionRaw.slice(2))) {
      throw new MoneyError(
        `Amount ${text} has more than 2 decimal places; round it explicitly before converting.`,
      );
    }
  }
  const fraction = fractionRaw.slice(0, 2).padEnd(2, '0');
  const minor = Number(whole) * 100 + Number(fraction);
  if (!Number.isSafeInteger(minor)) {
    throw new MoneyError(`Amount ${text} exceeds safe integer range`);
  }
  return money(sign === '-' ? -minor : minor, currency);
}

function formatFiniteNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new MoneyError(`Amount must be finite, received ${value}`);
  }
  // toFixed(4) then trim: preserves genuine 3-4dp inputs so they are rejected
  // by the precision guard above rather than silently rounded here.
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}

/** Parses user input that may include currency symbols, spaces or a comma decimal mark. */
export function parseUserAmount(input: string, currency: CurrencyCode): Money | null {
  const cleaned = input
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/^(?:C|US|CA)?\$/i, '')
    .replace(/\$$/, '')
    .replace(/,(\d{1,2})$/, '.$1') // fr-CA decimal comma
    .replace(/,/g, ''); // en-CA thousands separator
  if (cleaned === '' || cleaned === '-') return null;
  try {
    return fromMajor(cleaned, currency);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Arithmetic                                                          */
/* ------------------------------------------------------------------ */

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(
      `Cannot combine ${a.currency} with ${b.currency}. Convert first via the FX engine.`,
    );
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.minor + b.minor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.minor - b.minor, a.currency);
}

export function sum(items: readonly Money[], currency: CurrencyCode): Money {
  return items.reduce<Money>((acc, item) => add(acc, item), zero(currency));
}

export function negate(a: Money): Money {
  return money(-a.minor, a.currency);
}

export function abs(a: Money): Money {
  return money(Math.abs(a.minor), a.currency);
}

/** Multiplies by a whole count (e.g. quantity). Exact, no rounding needed. */
export function multiplyByQuantity(a: Money, quantity: number): Money {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new MoneyError(`Quantity must be a non-negative integer, received ${quantity}`);
  }
  return money(a.minor * quantity, a.currency);
}

/**
 * Multiplies by a rate, rounding half-away-from-zero to the nearest cent.
 * This is the only place a rate meets an amount.
 */
export function multiplyByRate(a: Money, rate: Rate): Money {
  const product = BigInt(a.minor) * BigInt(rate);
  return money(divRoundHalfUp(product, BigInt(RATE_SCALE)), a.currency);
}

/** Integer division rounding halves away from zero. */
function divRoundHalfUp(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    throw new MoneyError('Denominator must be positive');
  }
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  const quotient = magnitude / denominator;
  const remainder = magnitude % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  const signed = negative ? -rounded : rounded;
  const result = Number(signed);
  if (!Number.isSafeInteger(result)) {
    throw new MoneyError('Result exceeds safe integer range');
  }
  return result;
}

/**
 * Splits an amount across `parts` recipients with no lost or invented cents.
 * Remainder cents are distributed to the earliest recipients.
 */
export function allocateEvenly(a: Money, parts: number): Money[] {
  if (!Number.isInteger(parts) || parts <= 0) {
    throw new MoneyError(`Cannot allocate across ${parts} parts`);
  }
  const base = Math.trunc(a.minor / parts);
  let remainder = a.minor - base * parts;
  const step = remainder >= 0 ? 1 : -1;
  return Array.from({ length: parts }, () => {
    const extra = remainder !== 0 ? step : 0;
    remainder -= extra;
    return money(base + extra, a.currency);
  });
}

/* ------------------------------------------------------------------ */
/* Comparison                                                          */
/* ------------------------------------------------------------------ */

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  if (a.minor < b.minor) return -1;
  if (a.minor > b.minor) return 1;
  return 0;
}

export const isZero = (a: Money): boolean => a.minor === 0;
export const isPositive = (a: Money): boolean => a.minor > 0;
export const isNegative = (a: Money): boolean => a.minor < 0;
export const greaterThan = (a: Money, b: Money): boolean => compare(a, b) === 1;
export const greaterThanOrEqual = (a: Money, b: Money): boolean => compare(a, b) >= 0;
export const lessThan = (a: Money, b: Money): boolean => compare(a, b) === -1;
export const equals = (a: Money, b: Money): boolean => compare(a, b) === 0;

/** Returns the smaller of two amounts. Used to cap exemption usage. */
export function min(a: Money, b: Money): Money {
  return compare(a, b) <= 0 ? a : b;
}

export function max(a: Money, b: Money): Money {
  return compare(a, b) >= 0 ? a : b;
}

/** Clamps at zero — border charges and savings are never reported as negative-zero noise. */
export function clampAtZero(a: Money): Money {
  return a.minor < 0 ? zero(a.currency) : a;
}

/* ------------------------------------------------------------------ */
/* Rates                                                               */
/* ------------------------------------------------------------------ */

/** Builds a Rate from a decimal multiplier, e.g. `rateFromDecimal(1.3847)`. */
export function rateFromDecimal(value: number): Rate {
  if (!Number.isFinite(value)) {
    throw new MoneyError(`Rate must be finite, received ${value}`);
  }
  if (value < 0) {
    throw new MoneyError(`Rate must not be negative, received ${value}`);
  }
  return Math.round(value * RATE_SCALE) as Rate;
}

/** Builds a Rate from a percentage, e.g. `rateFromPercent(9.975)` → 0.09975. */
export function rateFromPercent(percent: number): Rate {
  if (!Number.isFinite(percent)) {
    throw new MoneyError(`Percent must be finite, received ${percent}`);
  }
  if (percent < 0) {
    throw new MoneyError(`Percent must not be negative, received ${percent}`);
  }
  // Scale through an integer intermediate so 9.975% is exactly 99_750_000 nanos.
  return Math.round((percent * RATE_SCALE) / 100) as Rate;
}

export const RATE_ONE = RATE_SCALE as Rate;

/** Multiplies two rates, e.g. base FX rate × (1 + markup). */
export function multiplyRates(a: Rate, b: Rate): Rate {
  const product = BigInt(a) * BigInt(b);
  return divRoundHalfUp(product, BigInt(RATE_SCALE)) as Rate;
}

export function addRates(a: Rate, b: Rate): Rate {
  return (a + b) as Rate;
}

export const rateToDecimal = (rate: Rate): number => rate / RATE_SCALE;
export const rateToPercent = (rate: Rate): number => (rate * 100) / RATE_SCALE;

/* ------------------------------------------------------------------ */
/* Conversion + presentation helpers                                   */
/* ------------------------------------------------------------------ */

/**
 * Converts between currencies using an explicit rate. The rate must be
 * expressed as "units of `to` per unit of `from`".
 */
export function convert(amount: Money, to: CurrencyCode, rate: Rate): Money {
  if (amount.currency === to) return amount;
  const product = BigInt(amount.minor) * BigInt(rate);
  return money(divRoundHalfUp(product, BigInt(RATE_SCALE)), to);
}

/** Exact major-unit string, e.g. `-1234` cents → "-12.34". Never locale-formatted. */
export function toMajorString(a: Money): string {
  const negative = a.minor < 0;
  const magnitude = Math.abs(a.minor);
  const whole = Math.trunc(magnitude / 100);
  const fraction = String(magnitude % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/**
 * Number of major units. FOR DISPLAY AND RATIOS ONLY — never feed this back
 * into monetary arithmetic.
 */
export const toMajorNumber = (a: Money): number => a.minor / 100;

/**
 * Percentage that `part` represents of `whole`, returning `null` when `whole`
 * is zero. Callers must handle the null; there is no silent 0% or Infinity.
 */
export function percentOf(part: Money, whole: Money): number | null {
  assertSameCurrency(part, whole);
  if (whole.minor === 0) return null;
  return (part.minor / whole.minor) * 100;
}

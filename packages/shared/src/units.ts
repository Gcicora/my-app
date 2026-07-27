/**
 * Package-size parsing and normalization.
 *
 * A US$4.99 750 ml bottle is not comparable to a C$6.49 1 L bottle until both
 * are reduced to a price per base unit. The comparison engine refuses to score
 * two offers as an exact match unless their normalized sizes agree, so this
 * module is what makes "never compare different package sizes" enforceable
 * rather than aspirational.
 */

import { type Money, type CurrencyCode, money, MoneyError } from './money';

/** Dimension a unit measures. Only like dimensions are comparable. */
export type UnitDimension = 'mass' | 'volume' | 'length' | 'count' | 'area';

export interface UnitDefinition {
  readonly code: string;
  readonly dimension: UnitDimension;
  /** How many base units one of these represents. Base units: g, mL, m, item, m². */
  readonly toBase: number;
  /** Canonical base unit code for the dimension. */
  readonly baseCode: string;
}

const UNITS: readonly UnitDefinition[] = [
  // Mass — base gram
  { code: 'g', dimension: 'mass', toBase: 1, baseCode: 'g' },
  { code: 'kg', dimension: 'mass', toBase: 1000, baseCode: 'g' },
  { code: 'mg', dimension: 'mass', toBase: 0.001, baseCode: 'g' },
  { code: 'oz', dimension: 'mass', toBase: 28.349523125, baseCode: 'g' },
  { code: 'lb', dimension: 'mass', toBase: 453.59237, baseCode: 'g' },
  // Volume — base millilitre
  { code: 'ml', dimension: 'volume', toBase: 1, baseCode: 'ml' },
  { code: 'l', dimension: 'volume', toBase: 1000, baseCode: 'ml' },
  { code: 'cl', dimension: 'volume', toBase: 10, baseCode: 'ml' },
  // US fluid ounce. Canadian/imperial fl oz differs (28.4131 mL); US retail
  // labelling is assumed because the scan happens in a U.S. store.
  { code: 'floz', dimension: 'volume', toBase: 29.5735295625, baseCode: 'ml' },
  { code: 'gal', dimension: 'volume', toBase: 3785.411784, baseCode: 'ml' },
  { code: 'qt', dimension: 'volume', toBase: 946.352946, baseCode: 'ml' },
  { code: 'pt', dimension: 'volume', toBase: 473.176473, baseCode: 'ml' },
  // Length — base metre
  { code: 'm', dimension: 'length', toBase: 1, baseCode: 'm' },
  { code: 'cm', dimension: 'length', toBase: 0.01, baseCode: 'm' },
  { code: 'mm', dimension: 'length', toBase: 0.001, baseCode: 'm' },
  { code: 'in', dimension: 'length', toBase: 0.0254, baseCode: 'm' },
  { code: 'ft', dimension: 'length', toBase: 0.3048, baseCode: 'm' },
  { code: 'yd', dimension: 'length', toBase: 0.9144, baseCode: 'm' },
  // Count — base item
  { code: 'item', dimension: 'count', toBase: 1, baseCode: 'item' },
  { code: 'pack', dimension: 'count', toBase: 1, baseCode: 'item' },
  { code: 'sheet', dimension: 'count', toBase: 1, baseCode: 'item' },
  { code: 'roll', dimension: 'count', toBase: 1, baseCode: 'item' },
  // Area — base square metre
  { code: 'm2', dimension: 'area', toBase: 1, baseCode: 'm2' },
  { code: 'ft2', dimension: 'area', toBase: 0.09290304, baseCode: 'm2' },
];

/** Spellings seen on U.S. and Canadian packaging, mapped to canonical codes. */
const UNIT_ALIASES: Readonly<Record<string, string>> = {
  gram: 'g',
  grams: 'g',
  gm: 'g',
  g: 'g',
  kilogram: 'kg',
  kilograms: 'kg',
  kgs: 'kg',
  kg: 'kg',
  milligram: 'mg',
  milligrams: 'mg',
  mg: 'mg',
  ounce: 'oz',
  ounces: 'oz',
  oz: 'oz',
  pound: 'lb',
  pounds: 'lb',
  lbs: 'lb',
  lb: 'lb',
  '#': 'lb',
  millilitre: 'ml',
  milliliter: 'ml',
  millilitres: 'ml',
  milliliters: 'ml',
  ml: 'ml',
  mls: 'ml',
  litre: 'l',
  liter: 'l',
  litres: 'l',
  liters: 'l',
  l: 'l',
  lt: 'l',
  centilitre: 'cl',
  centiliter: 'cl',
  cl: 'cl',
  'fl oz': 'floz',
  'fl.oz': 'floz',
  'fl-oz': 'floz',
  floz: 'floz',
  'fluid ounce': 'floz',
  'fluid ounces': 'floz',
  'fl oz.': 'floz',
  gallon: 'gal',
  gallons: 'gal',
  gal: 'gal',
  quart: 'qt',
  quarts: 'qt',
  qt: 'qt',
  pint: 'pt',
  pints: 'pt',
  pt: 'pt',
  metre: 'm',
  meter: 'm',
  metres: 'm',
  meters: 'm',
  m: 'm',
  centimetre: 'cm',
  centimeter: 'cm',
  cm: 'cm',
  millimetre: 'mm',
  millimeter: 'mm',
  mm: 'mm',
  inch: 'in',
  inches: 'in',
  in: 'in',
  '"': 'in',
  foot: 'ft',
  feet: 'ft',
  ft: 'ft',
  "'": 'ft',
  yard: 'yd',
  yards: 'yd',
  yd: 'yd',
  count: 'item',
  ct: 'item',
  items: 'item',
  item: 'item',
  pc: 'item',
  pcs: 'item',
  piece: 'item',
  pieces: 'item',
  unit: 'item',
  units: 'item',
  ea: 'item',
  each: 'item',
  pack: 'pack',
  packs: 'pack',
  pk: 'pack',
  pkg: 'pack',
  sheet: 'sheet',
  sheets: 'sheet',
  roll: 'roll',
  rolls: 'roll',
  'sq m': 'm2',
  m2: 'm2',
  'sq ft': 'ft2',
  ft2: 'ft2',
  sqft: 'ft2',
};

const UNIT_BY_CODE = new Map(UNITS.map((u) => [u.code, u]));

/** Resolves a raw unit string to a definition, or `null` if unrecognised. */
export function resolveUnit(raw: string | null | undefined): UnitDefinition | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/\.$/, '');
  const canonical = UNIT_ALIASES[key] ?? key;
  return UNIT_BY_CODE.get(canonical) ?? null;
}

/** A package size the engine can reason about. */
export interface PackageSize {
  readonly quantity: number;
  readonly unit: string;
}

/** A package size reduced to base units, ready for comparison. */
export interface NormalizedSize {
  readonly dimension: UnitDimension;
  readonly baseUnit: string;
  readonly baseQuantity: number;
  readonly original: PackageSize;
}

export function normalizeSize(size: PackageSize | null | undefined): NormalizedSize | null {
  if (!size || !Number.isFinite(size.quantity) || size.quantity <= 0) return null;
  const unit = resolveUnit(size.unit);
  if (!unit) return null;
  return {
    dimension: unit.dimension,
    baseUnit: unit.baseCode,
    baseQuantity: size.quantity * unit.toBase,
    original: size,
  };
}

/**
 * Parses sizes as they appear on labels: "750 ml", "2 x 500g", "12 ct",
 * "1.5L", "16 fl oz". Multi-pack forms are expanded to the total.
 */
export function parsePackageSize(text: string | null | undefined): PackageSize | null {
  if (!text) return null;
  const cleaned = text.trim().toLowerCase().replace(/,/g, '');

  // Multi-pack: "2 x 500 g", "6x355ml"
  const multi = /^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*([a-z"'#.\s]+)$/.exec(cleaned);
  if (multi) {
    const count = Number(multi[1]);
    const each = Number(multi[2]);
    const unit = resolveUnit(multi[3]);
    if (unit && count > 0 && each > 0) {
      return { quantity: count * each, unit: unit.code };
    }
    return null;
  }

  // Simple: "750 ml", "1.5L", "12ct"
  const simple = /^(\d+(?:\.\d+)?)\s*([a-z"'#.\s]*)$/.exec(cleaned);
  if (simple) {
    const quantity = Number(simple[1]);
    if (!(quantity > 0)) return null;
    const unitText = simple[2].trim();
    if (unitText === '') return { quantity, unit: 'item' };
    const unit = resolveUnit(unitText);
    return unit ? { quantity, unit: unit.code } : null;
  }

  return null;
}

/** Two sizes are comparable when they share a dimension. */
export function areComparable(a: NormalizedSize | null, b: NormalizedSize | null): boolean {
  return a !== null && b !== null && a.dimension === b.dimension;
}

/**
 * Ratio of `a` to `b` in base units, or `null` when they are not comparable or
 * `b` is zero. Used to rescale a Canadian price onto the U.S. package size.
 */
export function sizeRatio(a: NormalizedSize | null, b: NormalizedSize | null): number | null {
  if (!areComparable(a, b)) return null;
  if (b!.baseQuantity === 0) return null;
  return a!.baseQuantity / b!.baseQuantity;
}

/** Price per base unit, in minor units, as a float (display + ranking only). */
export interface UnitPrice {
  readonly amountMinorPerBaseUnit: number;
  readonly baseUnit: string;
  readonly currency: CurrencyCode;
  readonly dimension: UnitDimension;
}

export function unitPrice(price: Money, size: NormalizedSize | null): UnitPrice | null {
  if (!size || size.baseQuantity <= 0) return null;
  return {
    amountMinorPerBaseUnit: price.minor / size.baseQuantity,
    baseUnit: size.baseUnit,
    currency: price.currency,
    dimension: size.dimension,
  };
}

/**
 * Rescales `price` (for package `from`) onto package `to`, so a 1 L Canadian
 * price can be compared against a 750 mL U.S. package. Returns `null` when the
 * sizes are not comparable — the caller must then treat the match as non-exact.
 */
export function rescalePrice(
  price: Money,
  from: NormalizedSize | null,
  to: NormalizedSize | null,
): Money | null {
  const ratio = sizeRatio(to, from);
  if (ratio === null) return null;
  const scaled = Math.round(price.minor * ratio);
  if (!Number.isSafeInteger(scaled)) {
    throw new MoneyError('Rescaled price exceeds safe integer range');
  }
  return money(scaled, price.currency);
}

/** Human-facing size label, e.g. `750 ml`. Localisation applies only to the number. */
export function formatSize(size: PackageSize | null): string | null {
  if (!size) return null;
  return `${size.quantity} ${size.unit}`;
}

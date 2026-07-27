/**
 * Barcode normalization and checksum validation.
 *
 * The scanner returns whatever the symbology encodes; a UPC-A read as EAN-13
 * differs by a leading zero, and a UPC-E read is a compressed form of a UPC-A.
 * Normalizing to GTIN-13 before cache lookups avoids treating the same product
 * as two different products.
 */

export type BarcodeFormat = 'upc_a' | 'upc_e' | 'ean_8' | 'ean_13' | 'gtin_14' | 'unknown';

export interface NormalizedBarcode {
  /** Digits as scanned, whitespace stripped. */
  readonly raw: string;
  /** GTIN-13 form used as the canonical cache key. */
  readonly gtin13: string;
  readonly format: BarcodeFormat;
  readonly checksumValid: boolean;
}

/** GS1 mod-10 check digit over all digits except the last. */
export function computeCheckDigit(digitsWithoutCheck: string): number {
  let sum = 0;
  // Weights alternate 3,1 from the rightmost body digit leftward.
  for (
    let i = digitsWithoutCheck.length - 1, weight = 3;
    i >= 0;
    i -= 1, weight = weight === 3 ? 1 : 3
  ) {
    sum += Number(digitsWithoutCheck[i]) * weight;
  }
  return (10 - (sum % 10)) % 10;
}

export function isChecksumValid(digits: string): boolean {
  if (digits.length < 8) return false;
  const body = digits.slice(0, -1);
  const check = Number(digits.slice(-1));
  return computeCheckDigit(body) === check;
}

/**
 * Expands a UPC-E (8 digits incl. number system + check) to UPC-A (12 digits),
 * per the GS1 zero-suppression rules.
 */
export function expandUpcE(upcE: string): string | null {
  if (!/^\d{8}$/.test(upcE)) return null;
  const numberSystem = upcE[0];
  if (numberSystem !== '0' && numberSystem !== '1') return null;
  const body = upcE.slice(1, 7);
  const check = upcE[7];
  const manufacturer = body.slice(0, 5);
  const lastDigit = body[5];

  let expanded: string;
  switch (lastDigit) {
    case '0':
    case '1':
    case '2':
      expanded = `${manufacturer.slice(0, 2)}${lastDigit}0000${manufacturer.slice(2, 5)}`;
      break;
    case '3':
      expanded = `${manufacturer.slice(0, 3)}00000${manufacturer.slice(3, 5)}`;
      break;
    case '4':
      expanded = `${manufacturer.slice(0, 4)}00000${manufacturer[4]}`;
      break;
    default:
      expanded = `${manufacturer}0000${lastDigit}`;
      break;
  }
  return `${numberSystem}${expanded}${check}`;
}

function detectFormat(digits: string, wasUpcE: boolean): BarcodeFormat {
  if (wasUpcE) return 'upc_e';
  switch (digits.length) {
    case 8:
      return 'ean_8';
    case 12:
      return 'upc_a';
    case 13:
      return 'ean_13';
    case 14:
      return 'gtin_14';
    default:
      return 'unknown';
  }
}

/**
 * Normalizes a scanned or typed barcode. Returns `null` for input that is not
 * a plausible retail barcode at all; an invalid checksum is reported via the
 * `checksumValid` flag rather than rejected, because some private-label items
 * legitimately carry non-standard codes and the user can still proceed manually.
 *
 * `hintedFormat` should be passed when the scanner reports the symbology. It
 * matters for 8-digit codes, which are genuinely ambiguous: many strings are
 * valid as BOTH an EAN-8 and a UPC-E, and the two expand to different products.
 * Without a hint an 8-digit code is read as EAN-8 when its checksum is valid,
 * since that is the more common retail case; UPC-E expansion is attempted only
 * when the EAN-8 reading fails or the scanner says otherwise.
 */
export function normalizeBarcode(
  input: string,
  hintedFormat?: BarcodeFormat,
): NormalizedBarcode | null {
  const raw = input.replace(/[\s-]/g, '');
  if (!/^\d{8,14}$/.test(raw)) return null;

  let digits = raw;
  let wasUpcE = false;

  const eightDigitZeroSuppressed = raw.length === 8 && (raw[0] === '0' || raw[0] === '1');
  const shouldTryUpcE =
    hintedFormat === 'upc_e' ||
    (hintedFormat === undefined && eightDigitZeroSuppressed && !isChecksumValid(raw));

  if (shouldTryUpcE && eightDigitZeroSuppressed) {
    const expanded = expandUpcE(raw);
    if (expanded && isChecksumValid(expanded)) {
      digits = expanded;
      wasUpcE = true;
    }
  }

  const format = detectFormat(digits, wasUpcE);
  // GTIN-13 canonical form: left-pad 8/12-digit codes, keep 13, strip a leading
  // zero from a 14-digit GTIN when it is only an indicator digit of 0.
  let gtin13: string;
  if (digits.length === 14 && digits[0] === '0') {
    gtin13 = digits.slice(1);
  } else if (digits.length <= 13) {
    gtin13 = digits.padStart(13, '0');
  } else {
    gtin13 = digits;
  }

  return {
    raw,
    gtin13,
    format,
    checksumValid: isChecksumValid(digits),
  };
}

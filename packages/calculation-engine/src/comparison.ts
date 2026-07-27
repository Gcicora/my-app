/**
 * Canadian offer matching and normalization.
 *
 * The hard rule this module enforces: an offer for a different package size is
 * never scored as an exact match. When sizes differ but are comparable, the
 * Canadian price is rescaled onto the U.S. package size and the match is
 * downgraded — the user always sees that a normalization happened.
 *
 * Match tiers, in priority order:
 *   1. exact_upc          — same barcode
 *   2. exact_model        — same manufacturer model number
 *   3. brand_title_size   — same brand, same title, same normalized size
 *   4. brand_close_title  — same brand, similar title, normalized size
 *   5. similar_only       — anything weaker; always flagged as non-exact
 */

import {
  type Money,
  type RetailOfferData,
  type NormalizedSize,
  type PackageSize,
  add,
  cad,
  clampConfidence,
  normalizeSize,
  rescalePrice,
  sizeRatio,
  unitPrice,
  type UnitPrice,
  normalizeBarcode,
} from '@borderworth/shared';
import type { BaselineObservation } from './baseline';

export type MatchTier = RetailOfferData['matchTier'];

/** Base score contributed by each tier before penalties. */
const TIER_SCORES: Record<MatchTier, number> = {
  exact_upc: 1.0,
  exact_model: 0.92,
  brand_title_size: 0.8,
  brand_close_title: 0.62,
  similar_only: 0.35,
};

export interface ComparisonTarget {
  readonly barcode: string | null;
  readonly brand: string | null;
  readonly model: string | null;
  readonly name: string;
  readonly variant: string | null;
  readonly packageSize: PackageSize | null;
}

export interface EvaluatedOffer {
  readonly offer: RetailOfferData;
  readonly matchTier: MatchTier;
  readonly matchScore: number;
  /** i18n key explaining the match, shown next to the offer. */
  readonly explanationKey: string;
  /** Price adjusted onto the target's package size, when normalization applied. */
  readonly normalizedPriceCad: Money;
  /** True when the price was rescaled because sizes differed. */
  readonly wasRescaled: boolean;
  /** Ratio of target size to offer size; null when not comparable. */
  readonly sizeRatio: number | null;
  /** Price per base unit, for cost-per-gram/ml/item display. */
  readonly unitPrice: UnitPrice | null;
  /** Landed cost including shipping. This is what drives the verdict. */
  readonly landedPriceCad: Money;
  /** Reasons this match is imperfect. i18n keys. */
  readonly cautionKeys: readonly string[];
}

/* ------------------------------------------------------------------ */
/* Text normalization                                                  */
/* ------------------------------------------------------------------ */

function normalizeText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip accents so "décor" matches "decor"
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(value: string | null | undefined): Set<string> {
  const normalized = normalizeText(value);
  return new Set(normalized === '' ? [] : normalized.split(' ').filter((t) => t.length > 1));
}

interface TitleSimilarity {
  /**
   * Jaccard index. Strict — penalises extra tokens on either side, which is
   * what "the same title" should require.
   */
  readonly jaccard: number;
  /**
   * Overlap (containment) coefficient. Forgiving of one title carrying extra
   * descriptors, e.g. "Sony WH-1000XM5 Wireless Headphones" against
   * "Sony Wireless Over-Ear Headphones Black". Used only for the deliberately
   * non-exact `brand_close_title` tier.
   */
  readonly overlap: number;
}

function titleSimilarity(a: string | null, b: string | null): TitleSimilarity {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return { jaccard: 0, overlap: 0 };
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  const union = setA.size + setB.size - intersection;
  return {
    jaccard: union === 0 ? 0 : intersection / union,
    overlap: intersection / Math.min(setA.size, setB.size),
  };
}

/** Model numbers compare after stripping separators: "WH-1000XM5" ≡ "wh1000xm5". */
function modelKey(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/* ------------------------------------------------------------------ */
/* Tier assignment                                                     */
/* ------------------------------------------------------------------ */

/** Titles at or above this similarity count as "the same product title". */
const TITLE_EXACT_THRESHOLD = 0.85;
const TITLE_CLOSE_THRESHOLD = 0.55;
/** Sizes within 1% are treated as the same size (rounding on labels). */
const SIZE_EQUALITY_TOLERANCE = 0.01;

function sizesMatch(target: NormalizedSize | null, offer: NormalizedSize | null): boolean {
  if (target === null && offer === null) return true;
  const ratio = sizeRatio(target, offer);
  if (ratio === null) return false;
  return Math.abs(ratio - 1) <= SIZE_EQUALITY_TOLERANCE;
}

function determineTier(
  target: ComparisonTarget,
  offer: RetailOfferData,
  targetSize: NormalizedSize | null,
  offerSize: NormalizedSize | null,
): MatchTier {
  // 1. Exact UPC — compare canonical GTIN-13 so a UPC-A and its EAN-13 form match.
  const targetBarcode = target.barcode ? normalizeBarcode(target.barcode)?.gtin13 : null;
  const offerBarcode = extractOfferBarcode(offer);
  if (targetBarcode && offerBarcode && targetBarcode === offerBarcode) {
    return 'exact_upc';
  }

  // 2. Exact manufacturer model number.
  const targetModel = modelKey(target.model);
  if (targetModel.length >= 3) {
    const offerText = modelKey(offer.title);
    if (offerText.includes(targetModel)) {
      return 'exact_model';
    }
  }

  const brandMatches =
    target.brand !== null &&
    normalizeText(offer.title).includes(normalizeText(target.brand)) &&
    normalizeText(target.brand) !== '';

  const similarity = titleSimilarity(target.name, offer.title);

  // 3. Brand + exact title + same size.
  if (
    brandMatches &&
    similarity.jaccard >= TITLE_EXACT_THRESHOLD &&
    sizesMatch(targetSize, offerSize)
  ) {
    return 'brand_title_size';
  }

  // 4. Brand + close title. Containment rather than Jaccard, so a listing with
  //    extra marketing words still matches — but the tier itself is flagged
  //    non-exact, so the user is always told it is not a confirmed match.
  if (brandMatches && similarity.overlap >= TITLE_CLOSE_THRESHOLD) {
    return 'brand_close_title';
  }

  // 5. Anything else is explicitly non-exact.
  return 'similar_only';
}

/**
 * A shopping API may return the barcode in the offer's source metadata. The
 * demo/mock providers encode it in the `source` field as `...#gtin:<digits>`.
 */
function extractOfferBarcode(offer: RetailOfferData): string | null {
  const match = /#gtin:(\d{8,14})/.exec(offer.source);
  if (!match) return null;
  return normalizeBarcode(match[1])?.gtin13 ?? null;
}

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export function evaluateOffer(
  target: ComparisonTarget,
  offer: RetailOfferData,
): EvaluatedOffer {
  const targetSize = normalizeSize(target.packageSize);
  const offerSize = normalizeSize(offer.packageSize);
  const tier = determineTier(target, offer, targetSize, offerSize);

  const cautionKeys: string[] = [];
  let score = TIER_SCORES[tier];

  const offerPrice = cad(offer.priceCadMinor);
  const ratio = sizeRatio(targetSize, offerSize);

  // Package-size normalization. A rescaled price is usable but never exact.
  let normalizedPriceCad = offerPrice;
  let wasRescaled = false;
  if (targetSize && offerSize && !sizesMatch(targetSize, offerSize)) {
    const rescaled = rescalePrice(offerPrice, offerSize, targetSize);
    if (rescaled) {
      normalizedPriceCad = rescaled;
      wasRescaled = true;
      cautionKeys.push('compare.caution.sizeNormalized');
      score *= 0.9;
    } else {
      cautionKeys.push('compare.caution.sizeNotComparable');
      score *= 0.6;
    }
  } else if (targetSize && !offerSize) {
    cautionKeys.push('compare.caution.offerSizeUnknown');
    score *= 0.85;
  } else if (!targetSize && offerSize) {
    cautionKeys.push('compare.caution.targetSizeUnknown');
    score *= 0.9;
  }

  if (tier === 'similar_only' || tier === 'brand_close_title') {
    cautionKeys.push('compare.caution.notExactModel');
  }
  if (offer.availability === 'out_of_stock') {
    cautionKeys.push('compare.caution.outOfStock');
    score *= 0.7;
  }
  if (offer.availability === 'unknown') {
    cautionKeys.push('compare.caution.availabilityUnknown');
    score *= 0.95;
  }
  if (offer.isDemoData) {
    cautionKeys.push('compare.caution.demoData');
  }

  const shipping = offer.shippingCadMinor === null ? cad(0) : cad(offer.shippingCadMinor);
  if (offer.shippingCadMinor === null) {
    cautionKeys.push('compare.caution.shippingUnknown');
    score *= 0.95;
  }

  return {
    offer,
    matchTier: tier,
    matchScore: clampConfidence(score),
    explanationKey: `match.${tier}`,
    normalizedPriceCad,
    wasRescaled,
    sizeRatio: ratio,
    unitPrice: unitPrice(offerPrice, offerSize),
    landedPriceCad: add(normalizedPriceCad, shipping),
    cautionKeys,
  };
}

/** Evaluates and ranks offers, best match first. At most `limit` are returned. */
export function rankOffers(
  target: ComparisonTarget,
  offers: readonly RetailOfferData[],
  limit = 5,
): readonly EvaluatedOffer[] {
  return offers
    .map((offer) => evaluateOffer(target, offer))
    .sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      // Same match quality: cheapest landed price wins.
      return a.landedPriceCad.minor - b.landedPriceCad.minor;
    })
    .slice(0, limit);
}

/**
 * Picks the offer that should drive the verdict when the user has not chosen
 * one. Prefers match quality over price: comparing against a cheap but wrong
 * product is worse than comparing against a correct, pricier one.
 */
export function defaultSelectedOffer(
  evaluated: readonly EvaluatedOffer[],
): EvaluatedOffer | null {
  return evaluated.length > 0 ? evaluated[0] : null;
}

/** Confidence contribution of the Canadian comparison to the overall verdict. */
export function comparisonConfidence(selected: EvaluatedOffer | null): number {
  if (selected === null) return 0;
  return selected.matchScore;
}

/**
 * Converts ranked offers into baseline observations.
 *
 * The landed price used here is the *normalized* one — already rescaled onto
 * the target package size — so a 2.72 L listing and a 1.47 L listing become
 * directly comparable observations rather than a spurious outlier.
 */
export function toBaselineObservations(
  evaluated: readonly EvaluatedOffer[],
): BaselineObservation[] {
  return evaluated.map((entry) => ({
    offerId: entry.offer.id,
    sourceId: entry.offer.sourceId,
    sourceTrust: entry.offer.sourceTrust,
    retailer: entry.offer.retailer,
    landedPriceCad: entry.landedPriceCad,
    matchScore: entry.matchScore,
    matchTier: entry.matchTier,
    observedAt: entry.offer.retrievedAt,
    isDemoData: entry.offer.isDemoData,
  }));
}

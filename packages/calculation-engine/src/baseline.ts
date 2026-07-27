/**
 * Canadian baseline validation.
 *
 * The problem this solves: a single Canadian listing is a weak baseline. It can
 * be a different model, a marketplace reseller at 3× retail, a stale cached
 * price, or a clearance outlier. Comparing a U.S. shelf price against one such
 * number and calling the result BUY is exactly the failure mode this app exists
 * to avoid.
 *
 * So instead of trusting one listing, this module asks: **do independent
 * sources agree?**
 *
 *   Amazon.ca says C$64.99
 *   Walmart.ca says C$66.99      → three independent sources within 6%
 *   Google Shopping says C$62.49    → corroborated baseline C$64.99
 *
 *   Amazon.ca says C$64.99
 *   Some marketplace says C$19.99 → 69% below the others → rejected as an outlier
 *
 * Design choices and why:
 *
 * - **Weighted median, not mean.** One wrong listing must not drag the
 *   baseline. The median is unmoved by a single extreme value; a mean is not.
 * - **MAD (median absolute deviation) for outlier rejection**, not standard
 *   deviation. Standard deviation is itself computed from the outlier, so a bad
 *   value inflates the threshold that should have excluded it. MAD does not.
 * - **Independence is counted by source, not by listing.** Five listings from
 *   one aggregator are one observation, not five. Corroboration requires
 *   genuinely separate sources.
 * - **Disagreement is reported, never averaged away.** When sources conflict,
 *   the status says so and the verdict is capped at MAYBE.
 *
 * Pure. No I/O, no clock reads that are not injected.
 */

import {
  type Money,
  type SourceTrust,
  cad,
  clampConfidence,
  percentOf,
  subtract,
} from '@borderworth/shared';

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

/** One price sighting, already normalized to the target package size. */
export interface BaselineObservation {
  readonly offerId: string;
  /** Stable id of the source SYSTEM. Two observations sharing this are not independent. */
  readonly sourceId: string;
  readonly sourceTrust: SourceTrust;
  readonly retailer: string;
  /** Landed price in CAD: normalized price + shipping. */
  readonly landedPriceCad: Money;
  /** How confident we are this is the same product. */
  readonly matchScore: number;
  readonly matchTier: string;
  readonly observedAt: string;
  readonly isDemoData: boolean;
}

export interface BaselineOptions {
  /**
   * Observations at or below this match score are excluded outright. A listing
   * we are not reasonably sure is the same product tells us nothing about its
   * price.
   */
  readonly minMatchScore?: number;
  /**
   * Rejection threshold in MAD units. 3.0 is the conventional robust-statistics
   * choice: it keeps normal price variation and rejects genuine outliers.
   */
  readonly madThreshold?: number;
  /**
   * Maximum spread (as a fraction of the consensus) for sources to count as
   * agreeing. Canadian retail prices for the same SKU typically sit within
   * ~15% of each other; beyond that the listings are probably not the same
   * product.
   */
  readonly agreementToleranceFraction?: number;
  /** Observations older than this contribute at a decayed weight. */
  readonly freshnessHalfLifeDays?: number;
  /** Injected clock, so tests are deterministic. */
  readonly now?: Date;
}

const DEFAULTS = {
  minMatchScore: 0.45,
  madThreshold: 3,
  agreementToleranceFraction: 0.15,
  freshnessHalfLifeDays: 14,
} as const;

/**
 * How much a source's word is worth.
 *
 * This is about *directness and independence*, not brand quality:
 * a retailer's own feed is a primary observation; an aggregator is reporting
 * someone else's listing and may be stale or mis-attributed.
 */
const TRUST_WEIGHTS: Record<SourceTrust, number> = {
  user: 1.0,
  primary_retailer: 1.0,
  community: 0.7,
  aggregator: 0.65,
  demo: 0.5,
};

/* ------------------------------------------------------------------ */
/* Outputs                                                             */
/* ------------------------------------------------------------------ */

export type BaselineStatus =
  /** Two or more independent sources agree within tolerance. */
  | 'corroborated'
  /** Exactly one usable source. Usable, but unverified. */
  | 'single_source'
  /** Multiple sources, but they disagree beyond tolerance. */
  | 'conflicting'
  /** Nothing usable at all. */
  | 'insufficient';

export interface RejectedObservation {
  readonly offerId: string;
  readonly retailer: string;
  readonly priceCad: Money;
  readonly reasonCode: 'lowMatchScore' | 'priceOutlier' | 'demoDataExcluded' | 'zeroPrice';
  /** Signed deviation from the consensus, in percent. Null when not price-based. */
  readonly deviationPercent: number | null;
}

export interface ContributingSource {
  readonly sourceId: string;
  readonly sourceTrust: SourceTrust;
  readonly retailer: string;
  readonly priceCad: Money;
  readonly weight: number;
}

export interface BaselineValidation {
  readonly status: BaselineStatus;
  /** The consensus price. Null only when `status === 'insufficient'`. */
  readonly consensusPriceCad: Money | null;
  /** Cheapest and dearest accepted observation. */
  readonly lowPriceCad: Money | null;
  readonly highPriceCad: Money | null;
  /** (high − low) / consensus, as a percentage. Null when fewer than 2 accepted. */
  readonly spreadPercent: number | null;
  readonly acceptedCount: number;
  /** Distinct source systems among the accepted observations. */
  readonly independentSourceCount: number;
  readonly contributingSources: readonly ContributingSource[];
  readonly rejected: readonly RejectedObservation[];
  /** Confidence in the baseline itself, feeding the overall verdict confidence. */
  readonly confidence: number;
  /** i18n keys, e.g. `baseline.warning.singleSource`. */
  readonly warningKeys: readonly string[];
  /** True when every contributing observation was demo data. */
  readonly isDemoData: boolean;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export function validateBaseline(
  observations: readonly BaselineObservation[],
  options: BaselineOptions = {},
): BaselineValidation {
  const minMatchScore = options.minMatchScore ?? DEFAULTS.minMatchScore;
  const madThreshold = options.madThreshold ?? DEFAULTS.madThreshold;
  const tolerance = options.agreementToleranceFraction ?? DEFAULTS.agreementToleranceFraction;
  const halfLifeDays = options.freshnessHalfLifeDays ?? DEFAULTS.freshnessHalfLifeDays;
  const now = options.now ?? new Date();

  const rejected: RejectedObservation[] = [];

  /* --- 1. Admissibility --- */
  // Demo data is excluded whenever any real observation exists, so a sample
  // price can never dilute a genuine baseline. If everything is demo, the demo
  // set is used and the whole result is flagged as demo.
  const hasRealData = observations.some((o) => !o.isDemoData);

  const admissible = observations.filter((observation) => {
    if (hasRealData && observation.isDemoData) {
      rejected.push({
        offerId: observation.offerId,
        retailer: observation.retailer,
        priceCad: observation.landedPriceCad,
        reasonCode: 'demoDataExcluded',
        deviationPercent: null,
      });
      return false;
    }
    if (observation.landedPriceCad.minor <= 0) {
      rejected.push({
        offerId: observation.offerId,
        retailer: observation.retailer,
        priceCad: observation.landedPriceCad,
        reasonCode: 'zeroPrice',
        deviationPercent: null,
      });
      return false;
    }
    if (observation.matchScore < minMatchScore) {
      rejected.push({
        offerId: observation.offerId,
        retailer: observation.retailer,
        priceCad: observation.landedPriceCad,
        reasonCode: 'lowMatchScore',
        deviationPercent: null,
      });
      return false;
    }
    return true;
  });

  if (admissible.length === 0) {
    return insufficient(rejected);
  }

  /* --- 2. Provisional consensus, used only to find outliers --- */
  const weighted = admissible.map((observation) => ({
    observation,
    weight: weightOf(observation, now, halfLifeDays),
  }));

  const provisional = weightedMedianMinor(weighted);

  /* --- 3. Outlier rejection by MAD --- */
  // MAD is computed against the provisional median, so a single extreme value
  // cannot inflate the threshold meant to exclude it.
  const deviations = admissible.map((o) => Math.abs(o.landedPriceCad.minor - provisional));
  const mad = median(deviations);

  // When MAD is zero (all prices identical, or only one observation) fall back
  // to a relative band, otherwise every non-identical price would be rejected.
  const cutoff = mad > 0 ? madThreshold * mad : Math.max(provisional * tolerance, 100);

  const accepted = weighted.filter(({ observation }) => {
    const deviation = Math.abs(observation.landedPriceCad.minor - provisional);
    if (deviation > cutoff) {
      rejected.push({
        offerId: observation.offerId,
        retailer: observation.retailer,
        priceCad: observation.landedPriceCad,
        reasonCode: 'priceOutlier',
        deviationPercent:
          provisional === 0
            ? null
            : ((observation.landedPriceCad.minor - provisional) / provisional) * 100,
      });
      return false;
    }
    return true;
  });

  if (accepted.length === 0) {
    return insufficient(rejected);
  }

  /* --- 4. Final consensus over the accepted set --- */
  const consensusMinor = weightedMedianMinor(accepted);
  const consensusPriceCad = cad(consensusMinor);

  const prices = accepted.map(({ observation }) => observation.landedPriceCad.minor);
  const lowPriceCad = cad(Math.min(...prices));
  const highPriceCad = cad(Math.max(...prices));

  const independentSources = new Set(accepted.map(({ observation }) => observation.sourceId));
  const independentSourceCount = independentSources.size;

  const spreadPercent =
    accepted.length < 2
      ? null
      : percentOf(subtract(highPriceCad, lowPriceCad), consensusPriceCad);

  /* --- 5. Status --- */
  const withinTolerance = spreadPercent === null || spreadPercent <= tolerance * 100;

  let status: BaselineStatus;
  if (independentSourceCount >= 2 && withinTolerance) {
    status = 'corroborated';
  } else if (independentSourceCount >= 2) {
    status = 'conflicting';
  } else {
    status = 'single_source';
  }

  /* --- 6. Confidence and warnings --- */
  //
  // Confidence has two independent factors, multiplied:
  //
  //   product certainty  — are these listings even the same product?
  //   × agreement        — do independent sources concur on the price?
  //
  // Multiplying rather than taking a fixed band per status matters: three
  // agreeing "similar product" listings are still three guesses about a product
  // we have not identified, and must not out-score one confirmed barcode match.
  //
  // Equally, corroboration must never score BELOW a single exact match — if it
  // did, gathering more evidence would make the app less certain, which is
  // obviously wrong. Hence the agreement factor tops out at 1.0 rather than
  // capping the product-certainty term.
  const warningKeys: string[] = [];
  const bestMatchScore = Math.max(...accepted.map(({ observation }) => observation.matchScore));

  let agreementFactor: number;
  switch (status) {
    case 'corroborated':
      // More independent agreeing sources is better, with diminishing returns.
      agreementFactor = Math.min(1, 0.9 + 0.05 * (independentSourceCount - 2));
      break;
    case 'single_source':
      // Usable, but nothing has checked it.
      agreementFactor = 0.8;
      warningKeys.push('baseline.warning.singleSource');
      break;
    case 'conflicting':
      // Deliberately low enough to land under the BUY confidence floor: when
      // sources disagree about the Canadian price, the saving is not knowable.
      agreementFactor = 0.45;
      warningKeys.push('baseline.warning.conflicting');
      break;
    default:
      agreementFactor = 0;
      break;
  }

  const confidence = bestMatchScore * agreementFactor;

  if (rejected.some((r) => r.reasonCode === 'priceOutlier')) {
    warningKeys.push('baseline.warning.outliersRemoved');
  }
  const isDemoData = accepted.every(({ observation }) => observation.isDemoData);
  if (isDemoData) {
    warningKeys.push('baseline.warning.demoData');
  }
  if (accepted.every(({ observation }) => observation.sourceTrust === 'aggregator')) {
    warningKeys.push('baseline.warning.aggregatorOnly');
  }

  return {
    status,
    consensusPriceCad,
    lowPriceCad,
    highPriceCad,
    spreadPercent,
    acceptedCount: accepted.length,
    independentSourceCount,
    contributingSources: accepted.map(({ observation, weight }) => ({
      sourceId: observation.sourceId,
      sourceTrust: observation.sourceTrust,
      retailer: observation.retailer,
      priceCad: observation.landedPriceCad,
      weight,
    })),
    rejected,
    confidence: clampConfidence(confidence),
    warningKeys,
    isDemoData,
  };
}

function insufficient(rejected: readonly RejectedObservation[]): BaselineValidation {
  return {
    status: 'insufficient',
    consensusPriceCad: null,
    lowPriceCad: null,
    highPriceCad: null,
    spreadPercent: null,
    acceptedCount: 0,
    independentSourceCount: 0,
    contributingSources: [],
    rejected,
    confidence: 0,
    warningKeys: ['baseline.warning.insufficient'],
    isDemoData: false,
  };
}

/* ------------------------------------------------------------------ */
/* Statistics                                                          */
/* ------------------------------------------------------------------ */

interface Weighted {
  readonly observation: BaselineObservation;
  readonly weight: number;
}

/**
 * Observation weight = source trust × match score × freshness decay.
 *
 * Freshness uses exponential half-life decay: a price at the half-life age
 * counts half as much as one observed now. A month-old price is evidence, just
 * weaker evidence.
 */
function weightOf(observation: BaselineObservation, now: Date, halfLifeDays: number): number {
  const trust = TRUST_WEIGHTS[observation.sourceTrust] ?? 0.5;

  const observedAt = new Date(observation.observedAt).getTime();
  const ageDays = Number.isNaN(observedAt)
    ? 0
    : Math.max(0, (now.getTime() - observedAt) / 86_400_000);
  const freshness = halfLifeDays > 0 ? Math.pow(0.5, ageDays / halfLifeDays) : 1;

  // Floor at a small positive value so a stale-but-valid observation still
  // participates rather than silently vanishing.
  return Math.max(
    0.01,
    trust * Math.max(0.1, observation.matchScore) * Math.max(0.05, freshness),
  );
}

/**
 * Weighted median: the value at which cumulative weight crosses half the total.
 *
 * Unlike a weighted mean, this always returns one of the observed prices, so
 * the consensus is always a price someone is actually charging.
 */
function weightedMedianMinor(entries: readonly Weighted[]): number {
  if (entries.length === 0) return 0;
  if (entries.length === 1) return entries[0].observation.landedPriceCad.minor;

  const sorted = [...entries].sort(
    (a, b) => a.observation.landedPriceCad.minor - b.observation.landedPriceCad.minor,
  );
  const totalWeight = sorted.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalWeight <= 0) {
    return sorted[Math.floor(sorted.length / 2)].observation.landedPriceCad.minor;
  }

  const half = totalWeight / 2;
  let cumulative = 0;
  for (const entry of sorted) {
    cumulative += entry.weight;
    if (cumulative >= half) {
      return entry.observation.landedPriceCad.minor;
    }
  }
  return sorted[sorted.length - 1].observation.landedPriceCad.minor;
}

/** Plain median of a numeric list. Used for the MAD calculation. */
function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[middle - 1] + sorted[middle]) / 2)
    : sorted[middle];
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** True when the baseline is strong enough to support a BUY verdict. */
export function baselineSupportsBuy(validation: BaselineValidation): boolean {
  return validation.status === 'corroborated';
}

/** Human-facing summary key for the baseline status chip. */
export function baselineStatusKey(validation: BaselineValidation): string {
  return `baseline.status.${validation.status}`;
}

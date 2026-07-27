/**
 * Personal-exemption engine.
 *
 * Four properties this module exists to guarantee:
 *
 *  1. **Exact duration.** Eligibility is decided on elapsed hours, never on
 *     calendar-date arithmetic. 23h59m gets nothing; 24h00m gets C$200.
 *  2. **The C$200 cliff.** Under 24–48 hours, exceeding C$200 forfeits the
 *     exemption entirely rather than taxing the excess (CBSA D2-3-1, tariff
 *     item 9804.40.00). This is modelled as a cliff and warned about loudly.
 *  3. **Exemptions are individual and non-transferable.** They are computed per
 *     traveller from that traveller's own assigned items. Nothing in the API
 *     lets one traveller's unused allowance absorb another's overage.
 *  4. **Whole-basket basis.** Usage is computed from every item assigned to the
 *     traveller on the trip, not just the item being scanned.
 *
 * Everything is pure: the same inputs always produce the same output.
 */

import {
  type Money,
  add,
  cad,
  clampAtZero,
  greaterThan,
  min,
  subtract,
  sum,
  zero,
  computeTripDuration,
  type ProvinceCode,
} from '@borderworth/shared';
import type { ExemptionTier, RuleSet } from './rules';

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

/** One declared item, already converted to CAD. */
export interface ExemptionBasketItem {
  readonly itemId: string;
  readonly travellerId: string;
  /** Declared value in CAD — the U.S. purchase price converted to CAD. */
  readonly declaredValueCad: Money;
  /** Whether the goods will be physically with the traveller at the border. */
  readonly accompanies: boolean;
  readonly description: string;
}

export interface ExemptionTraveller {
  readonly id: string;
  readonly displayName: string;
  readonly kind: 'adult' | 'dependent';
}

export interface ExemptionInput {
  readonly departureAt: string | Date;
  readonly returnAt: string | Date;
  readonly travellers: readonly ExemptionTraveller[];
  readonly items: readonly ExemptionBasketItem[];
  readonly provinceCode: ProvinceCode;
  readonly ruleSet: RuleSet;
}

/* ------------------------------------------------------------------ */
/* Outputs                                                             */
/* ------------------------------------------------------------------ */

export type ExemptionWarningCode =
  /** Trip is under 24 hours: no exemption exists at all. */
  | 'noExemptionUnder24h'
  /** Basket exceeds C$200 on a 24–48h trip: the whole exemption is forfeited. */
  | 'twentyFourHourCliffExceeded'
  /** Basket is within C$20 of the C$200 cliff. */
  | 'approachingTwentyFourHourCliff'
  /** Allowance fully consumed; further purchases are dutiable. */
  | 'exemptionFullyUsed'
  /** A single item exceeds one traveller's allowance and cannot be split. */
  | 'singleItemExceedsAllowance'
  /** Goods must accompany the traveller for this tier but are marked as not doing so. */
  | 'goodsMustAccompany'
  /** 7-day tier: unaccompanied goods may be allowed but need a BSF192 declaration. */
  | 'unaccompaniedGoodsNeedDeclaration';

export interface ExemptionWarning {
  readonly code: ExemptionWarningCode;
  readonly severity: 'info' | 'warning' | 'critical';
  readonly params?: Readonly<Record<string, string | number>>;
  /** Item this warning is attributable to, when applicable. */
  readonly itemId?: string;
}

export interface TravellerExemption {
  readonly travellerId: string;
  readonly displayName: string;
  /** Allowance granted by the applicable tier, before any cliff forfeiture. */
  readonly allowance: Money;
  /** Total declared value assigned to this traveller. */
  readonly declaredTotal: Money;
  /** Allowance actually applied after cliff rules. Zero when forfeited. */
  readonly exemptAmount: Money;
  /** Value that will be assessed for duty and import taxes. */
  readonly dutiableAmount: Money;
  /** Allowance still available. Zero once forfeited or fully used. */
  readonly remaining: Money;
  /** True when the C$200 all-or-nothing exemption was lost. */
  readonly exemptionForfeited: boolean;
  readonly warnings: readonly ExemptionWarning[];
  readonly itemIds: readonly string[];
}

export interface ExemptionResult {
  readonly totalHours: number;
  readonly durationLabel: { days: number; hours: number; minutes: number };
  /** The tier that applies, or null when the trip is under 24 hours. */
  readonly tier: ExemptionTier | null;
  readonly perTraveller: readonly TravellerExemption[];
  readonly totalDeclared: Money;
  readonly totalExempt: Money;
  readonly totalDutiable: Money;
  readonly warnings: readonly ExemptionWarning[];
  readonly ruleVersionId: string;
}

export class ExemptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExemptionError';
  }
}

/* ------------------------------------------------------------------ */
/* Tier selection                                                      */
/* ------------------------------------------------------------------ */

/**
 * Selects the most favourable tier the absence qualifies for.
 *
 * Comparison is `>=` on exact fractional hours, so exactly 24.0 hours qualifies
 * and 23.999 does not. Tiers are scanned from the highest `minHours` down, and
 * ties are broken by the larger allowance.
 */
export function selectExemptionTier(
  totalHours: number,
  ruleSet: RuleSet,
): ExemptionTier | null {
  const eligible = ruleSet.exemption.tiers.filter((tier) => totalHours >= tier.minHours);
  if (eligible.length === 0) return null;
  return eligible.reduce((best, tier) => {
    if (tier.allowanceCadMinor > best.allowanceCadMinor) return tier;
    if (tier.allowanceCadMinor === best.allowanceCadMinor && tier.minHours > best.minHours) {
      return tier;
    }
    return best;
  });
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

/** Warn when the basket is within this distance of the C$200 cliff. */
const CLIFF_PROXIMITY_WARNING_MINOR = 2_000; // C$20

export function calculateExemptions(input: ExemptionInput): ExemptionResult {
  const { travellers, items, ruleSet } = input;

  if (travellers.length === 0) {
    throw new ExemptionError('A trip must have at least one traveller');
  }

  const duration = computeTripDuration(input.departureAt, input.returnAt);
  const tier = selectExemptionTier(duration.totalHours, ruleSet);

  const travellerIds = new Set(travellers.map((t) => t.id));
  for (const item of items) {
    if (!travellerIds.has(item.travellerId)) {
      throw new ExemptionError(
        `Item ${item.itemId} is assigned to unknown traveller ${item.travellerId}`,
      );
    }
    if (item.declaredValueCad.currency !== 'CAD') {
      throw new ExemptionError(
        `Declared values must be in CAD, item ${item.itemId} is ${item.declaredValueCad.currency}`,
      );
    }
    if (item.declaredValueCad.minor < 0) {
      throw new ExemptionError(`Item ${item.itemId} has a negative declared value`);
    }
  }

  const globalWarnings: ExemptionWarning[] = [];
  if (tier === null) {
    globalWarnings.push({
      code: 'noExemptionUnder24h',
      severity: 'warning',
      params: { hours: Math.floor(duration.totalHours) },
    });
  }

  const perTraveller = travellers.map((traveller) =>
    calculateForTraveller(
      traveller,
      items.filter((item) => item.travellerId === traveller.id),
      tier,
    ),
  );

  return {
    totalHours: duration.totalHours,
    durationLabel: {
      days: duration.wholeDays,
      hours: duration.remainderHours,
      minutes: duration.remainderMinutes,
    },
    tier,
    perTraveller,
    totalDeclared: sum(
      perTraveller.map((t) => t.declaredTotal),
      'CAD',
    ),
    totalExempt: sum(
      perTraveller.map((t) => t.exemptAmount),
      'CAD',
    ),
    totalDutiable: sum(
      perTraveller.map((t) => t.dutiableAmount),
      'CAD',
    ),
    warnings: globalWarnings,
    ruleVersionId: ruleSet.id,
  };
}

/**
 * Computes one traveller's exemption from only that traveller's own items.
 *
 * The signature is the enforcement mechanism for non-transferability: this
 * function never sees the other travellers or their allowances, so there is no
 * code path by which one traveller's unused C$800 could offset another's bill.
 */
function calculateForTraveller(
  traveller: ExemptionTraveller,
  items: readonly ExemptionBasketItem[],
  tier: ExemptionTier | null,
): TravellerExemption {
  const warnings: ExemptionWarning[] = [];
  const declaredTotal = sum(
    items.map((i) => i.declaredValueCad),
    'CAD',
  );
  const itemIds = items.map((i) => i.itemId);

  // No qualifying absence: everything is dutiable.
  if (tier === null) {
    return {
      travellerId: traveller.id,
      displayName: traveller.displayName,
      allowance: zero('CAD'),
      declaredTotal,
      exemptAmount: zero('CAD'),
      dutiableAmount: declaredTotal,
      remaining: zero('CAD'),
      exemptionForfeited: false,
      warnings,
      itemIds,
    };
  }

  const allowance = cad(tier.allowanceCadMinor);

  if (tier.requiresGoodsToAccompany) {
    for (const item of items.filter((i) => !i.accompanies)) {
      warnings.push({
        code: 'goodsMustAccompany',
        severity: 'warning',
        itemId: item.itemId,
        params: { item: item.description, tariffItem: tier.tariffItem },
      });
    }
  } else {
    for (const item of items.filter((i) => !i.accompanies)) {
      warnings.push({
        code: 'unaccompaniedGoodsNeedDeclaration',
        severity: 'info',
        itemId: item.itemId,
        params: { item: item.description },
      });
    }
  }

  /* --- The C$200 all-or-nothing cliff (24–48 hour absence) --- */
  if (tier.isAllOrNothing) {
    if (greaterThan(declaredTotal, allowance)) {
      warnings.push({
        code: 'twentyFourHourCliffExceeded',
        severity: 'critical',
        params: {
          allowanceMinor: allowance.minor,
          declaredMinor: declaredTotal.minor,
          overageMinor: subtract(declaredTotal, allowance).minor,
        },
      });
      // Exemption forfeited: the ENTIRE declared value becomes dutiable.
      return {
        travellerId: traveller.id,
        displayName: traveller.displayName,
        allowance,
        declaredTotal,
        exemptAmount: zero('CAD'),
        dutiableAmount: declaredTotal,
        remaining: zero('CAD'),
        exemptionForfeited: true,
        warnings,
        itemIds,
      };
    }

    const headroom = subtract(allowance, declaredTotal);
    if (headroom.minor <= CLIFF_PROXIMITY_WARNING_MINOR) {
      warnings.push({
        code: 'approachingTwentyFourHourCliff',
        severity: 'warning',
        params: { remainingMinor: headroom.minor, allowanceMinor: allowance.minor },
      });
    }

    return {
      travellerId: traveller.id,
      displayName: traveller.displayName,
      allowance,
      declaredTotal,
      exemptAmount: declaredTotal,
      dutiableAmount: zero('CAD'),
      remaining: headroom,
      exemptionForfeited: false,
      warnings,
      itemIds,
    };
  }

  /* --- Standard tiers (48h / 7d): only the excess is dutiable --- */
  const exemptAmount = min(declaredTotal, allowance);
  const dutiableAmount = clampAtZero(subtract(declaredTotal, allowance));
  const remaining = clampAtZero(subtract(allowance, declaredTotal));

  if (remaining.minor === 0 && declaredTotal.minor > 0) {
    warnings.push({
      code: 'exemptionFullyUsed',
      severity: 'info',
      params: { allowanceMinor: allowance.minor, dutiableMinor: dutiableAmount.minor },
    });
  }

  // A single item worth more than one traveller's allowance cannot be split
  // across travellers. Flagged so the UI can explain why, rather than silently
  // producing a number the border would reject.
  for (const item of items) {
    if (greaterThan(item.declaredValueCad, allowance)) {
      warnings.push({
        code: 'singleItemExceedsAllowance',
        severity: 'warning',
        itemId: item.itemId,
        params: {
          item: item.description,
          valueMinor: item.declaredValueCad.minor,
          allowanceMinor: allowance.minor,
        },
      });
    }
  }

  return {
    travellerId: traveller.id,
    displayName: traveller.displayName,
    allowance,
    declaredTotal,
    exemptAmount,
    dutiableAmount,
    remaining,
    exemptionForfeited: false,
    warnings,
    itemIds,
  };
}

/* ------------------------------------------------------------------ */
/* Incremental "what if I add this?" check                             */
/* ------------------------------------------------------------------ */

export interface PendingPurchaseImpact {
  /** Exemption state before adding the item. */
  readonly before: TravellerExemption;
  /** Exemption state if the item is added. */
  readonly after: TravellerExemption;
  /** True when adding this item triggers the C$200 forfeiture. */
  readonly triggersCliff: boolean;
  /** Extra value that becomes dutiable because of this item. */
  readonly additionalDutiable: Money;
  readonly warnings: readonly ExemptionWarning[];
}

/**
 * Answers "what does adding this item do to my exemption?" — the question the
 * Scan screen needs before the user commits to a purchase. Runs the full
 * calculation twice rather than approximating an increment, so the cliff is
 * detected exactly.
 */
export function evaluatePendingPurchase(
  input: ExemptionInput,
  pending: ExemptionBasketItem,
): PendingPurchaseImpact {
  const before = calculateExemptions(input);
  const after = calculateExemptions({ ...input, items: [...input.items, pending] });

  const beforeTraveller = findTraveller(before, pending.travellerId);
  const afterTraveller = findTraveller(after, pending.travellerId);

  const triggersCliff =
    !beforeTraveller.exemptionForfeited && afterTraveller.exemptionForfeited;
  const additionalDutiable = clampAtZero(
    subtract(afterTraveller.dutiableAmount, beforeTraveller.dutiableAmount),
  );

  const warnings: ExemptionWarning[] = [...afterTraveller.warnings];
  if (triggersCliff) {
    warnings.unshift({
      code: 'twentyFourHourCliffExceeded',
      severity: 'critical',
      itemId: pending.itemId,
      params: {
        item: pending.description,
        allowanceMinor: afterTraveller.allowance.minor,
        declaredMinor: afterTraveller.declaredTotal.minor,
      },
    });
  }

  return {
    before: beforeTraveller,
    after: afterTraveller,
    triggersCliff,
    additionalDutiable,
    warnings,
  };
}

function findTraveller(result: ExemptionResult, travellerId: string): TravellerExemption {
  const found = result.perTraveller.find((t) => t.travellerId === travellerId);
  if (!found) {
    throw new ExemptionError(`Traveller ${travellerId} is not part of this trip`);
  }
  return found;
}

/** Total remaining allowance across travellers — display only. */
export function totalRemaining(result: ExemptionResult): Money {
  return result.perTraveller.reduce<Money>((acc, t) => add(acc, t.remaining), zero('CAD'));
}

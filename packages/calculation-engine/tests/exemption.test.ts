/**
 * Personal-exemption boundary tests.
 *
 * These are the tests that matter most: every one corresponds to a legal
 * threshold where being off by a minute or a cent changes the answer.
 */

import { describe, expect, it } from 'vitest';
import { cad } from '@borderworth/shared';
import { CURRENT_RULESET } from '../src/rules';
import {
  type ExemptionBasketItem,
  ExemptionError,
  calculateExemptions,
  evaluatePendingPurchase,
  selectExemptionTier,
} from '../src/exemption';
import { traveller } from './helpers';

const DEPARTURE = '2026-07-24T19:00:00.000Z';

/** Builds a return time exactly `hours` + `minutes` after departure. */
function returnAfter(hours: number, minutes = 0): string {
  const base = new Date(DEPARTURE).getTime();
  return new Date(base + hours * 3_600_000 + minutes * 60_000).toISOString();
}

function item(
  id: string,
  valueMinor: number,
  travellerId = 't1',
  accompanies = true,
): ExemptionBasketItem {
  return {
    itemId: id,
    travellerId,
    declaredValueCad: cad(valueMinor),
    accompanies,
    description: `Item ${id}`,
  };
}

function run(returnAt: string, items: ExemptionBasketItem[], travellers = [traveller('t1')]) {
  return calculateExemptions({
    departureAt: DEPARTURE,
    returnAt,
    travellers,
    items,
    provinceCode: 'QC',
    ruleSet: CURRENT_RULESET,
  });
}

/* ================================================================== */
/* Trip-duration boundaries                                           */
/* ================================================================== */

describe('trip duration boundaries', () => {
  it('23 hours 59 minutes → no exemption', () => {
    const result = run(returnAfter(23, 59), []);
    expect(result.tier).toBeNull();
    expect(result.warnings.map((w) => w.code)).toContain('noExemptionUnder24h');
  });

  it('exactly 24 hours → C$200 exemption', () => {
    const result = run(returnAfter(24), []);
    expect(result.tier?.allowanceCadMinor).toBe(20_000);
    expect(result.tier?.tariffItem).toBe('9804.40.00');
    expect(result.tier?.isAllOrNothing).toBe(true);
  });

  it('47 hours 59 minutes → still the C$200 tier', () => {
    const result = run(returnAfter(47, 59), []);
    expect(result.tier?.allowanceCadMinor).toBe(20_000);
  });

  it('exactly 48 hours → C$800 exemption', () => {
    const result = run(returnAfter(48), []);
    expect(result.tier?.allowanceCadMinor).toBe(80_000);
    expect(result.tier?.tariffItem).toBe('9804.10.00');
    expect(result.tier?.isAllOrNothing).toBe(false);
  });

  it('exactly seven days → the 7-day C$800 tier with unaccompanied goods allowed', () => {
    const result = run(returnAfter(24 * 7), []);
    expect(result.tier?.allowanceCadMinor).toBe(80_000);
    expect(result.tier?.tariffItem).toBe('9804.20.00');
    expect(result.tier?.requiresGoodsToAccompany).toBe(false);
  });

  it('reports duration in exact hours, not calendar days', () => {
    // Leaves Friday 19:00, returns Saturday 09:00 — two calendar dates, 14 hours.
    const result = calculateExemptions({
      departureAt: '2026-07-24T19:00:00.000Z',
      returnAt: '2026-07-25T09:00:00.000Z',
      travellers: [traveller('t1')],
      items: [],
      provinceCode: 'QC',
      ruleSet: CURRENT_RULESET,
    });
    expect(result.totalHours).toBe(14);
    expect(result.tier).toBeNull();
  });

  it('rejects a return before departure', () => {
    expect(() => run(returnAfter(-1), [])).toThrow();
  });
});

describe('selectExemptionTier', () => {
  it('picks the highest qualifying tier', () => {
    expect(selectExemptionTier(23.99, CURRENT_RULESET)).toBeNull();
    expect(selectExemptionTier(24, CURRENT_RULESET)?.allowanceCadMinor).toBe(20_000);
    expect(selectExemptionTier(48, CURRENT_RULESET)?.allowanceCadMinor).toBe(80_000);
    // At 7 days both C$800 tiers qualify; the longer-absence tier wins because
    // it carries the more permissive accompanied-goods rule.
    expect(selectExemptionTier(168, CURRENT_RULESET)?.tariffItem).toBe('9804.20.00');
  });
});

/* ================================================================== */
/* The C$200 all-or-nothing cliff (24–48 hours)                       */
/* ================================================================== */

describe('24-hour C$200 exemption cliff', () => {
  const RETURN_30H = returnAfter(30);

  it('C$199.99 → fully exempt, nothing dutiable', () => {
    const result = run(RETURN_30H, [item('a', 19_999)]);
    const t = result.perTraveller[0];
    expect(t.exemptAmount.minor).toBe(19_999);
    expect(t.dutiableAmount.minor).toBe(0);
    expect(t.exemptionForfeited).toBe(false);
    expect(t.remaining.minor).toBe(1);
  });

  it('exactly C$200.00 → fully exempt (the limit is inclusive)', () => {
    const result = run(RETURN_30H, [item('a', 20_000)]);
    const t = result.perTraveller[0];
    expect(t.exemptAmount.minor).toBe(20_000);
    expect(t.dutiableAmount.minor).toBe(0);
    expect(t.exemptionForfeited).toBe(false);
    expect(t.remaining.minor).toBe(0);
  });

  it('C$200.01 → the ENTIRE exemption is forfeited, not just the excess', () => {
    const result = run(RETURN_30H, [item('a', 20_001)]);
    const t = result.perTraveller[0];
    expect(t.exemptionForfeited).toBe(true);
    expect(t.exemptAmount.minor).toBe(0);
    // The critical assertion: the whole C$200.01 is dutiable, not C$0.01.
    expect(t.dutiableAmount.minor).toBe(20_001);
    expect(t.warnings.map((w) => w.code)).toContain('twentyFourHourCliffExceeded');
  });

  it('multiple items crossing C$200 in aggregate forfeit the exemption', () => {
    const result = run(RETURN_30H, [
      item('a', 9_000),
      item('b', 8_000),
      item('c', 3_500), // total C$205.00
    ]);
    const t = result.perTraveller[0];
    expect(t.declaredTotal.minor).toBe(20_500);
    expect(t.exemptionForfeited).toBe(true);
    expect(t.dutiableAmount.minor).toBe(20_500);
  });

  it('warns when the basket approaches the cliff', () => {
    const result = run(RETURN_30H, [item('a', 18_500)]); // C$15 of headroom
    expect(result.perTraveller[0].warnings.map((w) => w.code)).toContain(
      'approachingTwentyFourHourCliff',
    );
  });

  it('does not warn when there is comfortable headroom', () => {
    const result = run(RETURN_30H, [item('a', 5_000)]);
    expect(result.perTraveller[0].warnings.map((w) => w.code)).not.toContain(
      'approachingTwentyFourHourCliff',
    );
  });
});

/* ================================================================== */
/* The C$800 exemption (48+ hours) — excess is taxed, not forfeited   */
/* ================================================================== */

describe('48-hour C$800 exemption', () => {
  const RETURN_52H = returnAfter(52);

  it('C$799.99 → fully exempt', () => {
    const t = run(RETURN_52H, [item('a', 79_999)]).perTraveller[0];
    expect(t.exemptAmount.minor).toBe(79_999);
    expect(t.dutiableAmount.minor).toBe(0);
    expect(t.remaining.minor).toBe(1);
  });

  it('exactly C$800.00 → fully exempt, nothing remaining', () => {
    const t = run(RETURN_52H, [item('a', 80_000)]).perTraveller[0];
    expect(t.exemptAmount.minor).toBe(80_000);
    expect(t.dutiableAmount.minor).toBe(0);
    expect(t.remaining.minor).toBe(0);
    expect(t.warnings.map((w) => w.code)).toContain('exemptionFullyUsed');
  });

  it('C$800.01 → only the one cent above the limit is dutiable', () => {
    const t = run(RETURN_52H, [item('a', 80_001)]).perTraveller[0];
    expect(t.exemptionForfeited).toBe(false);
    expect(t.exemptAmount.minor).toBe(80_000);
    expect(t.dutiableAmount.minor).toBe(1);
  });

  it('flags a single item worth more than one traveller’s allowance', () => {
    const t = run(RETURN_52H, [item('a', 150_000)]).perTraveller[0];
    expect(t.warnings.map((w) => w.code)).toContain('singleItemExceedsAllowance');
  });
});

/* ================================================================== */
/* Under 24 hours                                                     */
/* ================================================================== */

describe('same-day trip', () => {
  it('makes the whole basket dutiable with no allowance', () => {
    const t = run(returnAfter(6), [item('a', 5_000)]).perTraveller[0];
    expect(t.allowance.minor).toBe(0);
    expect(t.exemptAmount.minor).toBe(0);
    expect(t.dutiableAmount.minor).toBe(5_000);
  });
});

/* ================================================================== */
/* Individuality and non-transferability                              */
/* ================================================================== */

describe('exemptions are individual and non-transferable', () => {
  const travellers = [traveller('t1', 'Alex'), traveller('t2', 'Sam')];

  it('computes each traveller from only their own items', () => {
    const result = run(
      returnAfter(52),
      [item('a', 90_000, 't1'), item('b', 10_000, 't2')],
      travellers,
    );
    const [alex, sam] = result.perTraveller;

    // Alex is C$100 over; Sam has C$700 unused. That headroom must NOT absorb
    // Alex's overage.
    expect(alex.dutiableAmount.minor).toBe(10_000);
    expect(sam.dutiableAmount.minor).toBe(0);
    expect(sam.remaining.minor).toBe(70_000);
    expect(result.totalDutiable.minor).toBe(10_000);
  });

  it('does not let one traveller’s unused allowance rescue another from the cliff', () => {
    const result = run(
      returnAfter(30),
      [item('a', 25_000, 't1')], // Sam buys nothing
      travellers,
    );
    const [alex, sam] = result.perTraveller;
    expect(alex.exemptionForfeited).toBe(true);
    expect(alex.dutiableAmount.minor).toBe(25_000);
    expect(sam.remaining.minor).toBe(20_000);
  });

  it('cannot split one indivisible item across two travellers', () => {
    // A C$1,500 item assigned to t1 stays wholly with t1: C$800 exempt,
    // C$700 dutiable. It is never partly charged to t2.
    const result = run(returnAfter(52), [item('a', 150_000, 't1')], travellers);
    const [alex, sam] = result.perTraveller;
    expect(alex.exemptAmount.minor).toBe(80_000);
    expect(alex.dutiableAmount.minor).toBe(70_000);
    expect(sam.declaredTotal.minor).toBe(0);
    expect(sam.remaining.minor).toBe(80_000);
    expect(alex.warnings.map((w) => w.code)).toContain('singleItemExceedsAllowance');
  });

  it('rejects an item assigned to an unknown traveller', () => {
    expect(() => run(returnAfter(52), [item('a', 1000, 'ghost')], travellers)).toThrow(
      ExemptionError,
    );
  });
});

/* ================================================================== */
/* Accompanying-goods rules                                           */
/* ================================================================== */

describe('accompanying goods', () => {
  it('warns when 48-hour goods will not accompany the traveller', () => {
    const t = run(returnAfter(52), [item('a', 10_000, 't1', false)]).perTraveller[0];
    expect(t.warnings.map((w) => w.code)).toContain('goodsMustAccompany');
  });

  it('treats unaccompanied goods as declarable, not disqualifying, at 7 days', () => {
    const t = run(returnAfter(24 * 7), [item('a', 10_000, 't1', false)]).perTraveller[0];
    expect(t.warnings.map((w) => w.code)).toContain('unaccompaniedGoodsNeedDeclaration');
    expect(t.exemptAmount.minor).toBe(10_000);
  });
});

/* ================================================================== */
/* Pending-purchase impact                                            */
/* ================================================================== */

describe('evaluatePendingPurchase', () => {
  const base = {
    departureAt: DEPARTURE,
    returnAt: returnAfter(30),
    travellers: [traveller('t1')],
    provinceCode: 'QC' as const,
    ruleSet: CURRENT_RULESET,
  };

  it('detects that adding an item triggers the C$200 cliff', () => {
    const impact = evaluatePendingPurchase(
      { ...base, items: [item('a', 18_000)] },
      item('pending', 5_000),
    );
    expect(impact.triggersCliff).toBe(true);
    // Before: nothing dutiable. After: the whole C$230 becomes dutiable.
    expect(impact.before.dutiableAmount.minor).toBe(0);
    expect(impact.after.dutiableAmount.minor).toBe(23_000);
    expect(impact.additionalDutiable.minor).toBe(23_000);
    expect(impact.warnings[0].code).toBe('twentyFourHourCliffExceeded');
  });

  it('reports no cliff when the basket stays within C$200', () => {
    const impact = evaluatePendingPurchase(
      { ...base, items: [item('a', 10_000)] },
      item('pending', 5_000),
    );
    expect(impact.triggersCliff).toBe(false);
    expect(impact.additionalDutiable.minor).toBe(0);
    expect(impact.after.remaining.minor).toBe(5_000);
  });

  it('reports only the incremental dutiable amount above C$800', () => {
    const impact = evaluatePendingPurchase(
      { ...base, returnAt: returnAfter(52), items: [item('a', 75_000)] },
      item('pending', 10_000),
    );
    expect(impact.triggersCliff).toBe(false);
    expect(impact.additionalDutiable.minor).toBe(5_000);
  });
});

describe('input validation', () => {
  it('requires at least one traveller', () => {
    expect(() =>
      calculateExemptions({
        departureAt: DEPARTURE,
        returnAt: returnAfter(30),
        travellers: [],
        items: [],
        provinceCode: 'QC',
        ruleSet: CURRENT_RULESET,
      }),
    ).toThrow(ExemptionError);
  });

  it('rejects a negative declared value', () => {
    expect(() => run(returnAfter(30), [item('a', -100)])).toThrow(ExemptionError);
  });
});

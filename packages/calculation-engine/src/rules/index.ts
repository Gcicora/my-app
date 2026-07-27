/**
 * Rule-set registry.
 *
 * Results reference a rule set by id so a stored trip can always be re-explained
 * with the rules that were in force when it was calculated, even after an update.
 */

import { RULESET_2026_07 } from './ruleset-2026-07';
import type { RuleSet } from './types';

export * from './types';
export { RULESET_2026_07 };

const REGISTRY: readonly RuleSet[] = [RULESET_2026_07];

/** The rule set applied to new calculations. */
export const CURRENT_RULESET: RuleSet = RULESET_2026_07;

export const CURRENT_RULE_VERSION_ID = CURRENT_RULESET.id;

/** Looks up a historical rule set. Returns `undefined` for unknown ids. */
export function getRuleSet(id: string): RuleSet | undefined {
  return REGISTRY.find((set) => set.id === id);
}

/**
 * Resolves a rule set for replaying a stored result. Falls back to the current
 * set when the recorded version is unknown (e.g. a downgrade), and reports that
 * it did so rather than pretending the original rules were used.
 */
export function resolveRuleSet(id: string | null | undefined): {
  ruleSet: RuleSet;
  isFallback: boolean;
} {
  if (!id) return { ruleSet: CURRENT_RULESET, isFallback: false };
  const found = getRuleSet(id);
  return found
    ? { ruleSet: found, isFallback: false }
    : { ruleSet: CURRENT_RULESET, isFallback: true };
}

export function listRuleSets(): readonly RuleSet[] {
  return REGISTRY;
}

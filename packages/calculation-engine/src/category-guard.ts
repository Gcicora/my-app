/**
 * Regulated-category guard.
 *
 * Runs BEFORE any calculation. If a product falls into a regulated category the
 * engine refuses to produce a verdict at all — it does not compute a number and
 * then hide it. There is no override flag, because there is no version of this
 * product that should be giving purchasing advice on alcohol, tobacco, cannabis,
 * weapons, ammunition, medication, controlled substances or gambling products.
 */

import {
  type ProductCategory,
  type RegulatedCategory,
  inferCategory,
  isRegulatedCategory,
} from '@borderworth/shared';

export interface CategoryAllowed {
  readonly allowed: true;
  readonly category: ProductCategory;
}

export interface CategoryBlocked {
  readonly allowed: false;
  readonly category: RegulatedCategory;
  /**
   * i18n key for the exact required message:
   * "This product category is not supported by BorderWorth.
   *  Consult the applicable official Canadian import rules."
   */
  readonly messageKey: 'category.blocked.message';
  readonly detailKey: string;
}

export type CategoryGuardResult = CategoryAllowed | CategoryBlocked;

/**
 * Checks an explicit category, and additionally re-checks free text (product
 * name, brand, retailer category) so that an item mislabelled as `household_goods`
 * but named "Jack Daniel's Whiskey 750ml" is still caught.
 */
export function guardCategory(
  category: ProductCategory,
  freeText?: string | null,
): CategoryGuardResult {
  if (isRegulatedCategory(category)) {
    return blocked(category);
  }

  if (freeText) {
    const inferred = inferCategory(freeText);
    if (isRegulatedCategory(inferred)) {
      return blocked(inferred);
    }
  }

  return { allowed: true, category };
}

function blocked(category: RegulatedCategory): CategoryBlocked {
  return {
    allowed: false,
    category,
    messageKey: 'category.blocked.message',
    detailKey: `category.blocked.detail.${category}`,
  };
}

/** Convenience predicate for UI code that only needs a boolean. */
export function isBlockedProduct(category: ProductCategory, freeText?: string | null): boolean {
  return !guardCategory(category, freeText).allowed;
}

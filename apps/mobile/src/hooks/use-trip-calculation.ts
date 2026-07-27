/**
 * Trip calculation hook.
 *
 * Recomputes the entire basket from scratch whenever anything changes. That is
 * intentional and cheap: the engine is pure, the basket is small (tens of items
 * at most), and a full recompute is the only way the C$200 cliff stays correct
 * — a per-item incremental update cannot know that adding item N forfeits the
 * exemption on items 1..N-1.
 */

import { useMemo } from 'react';
import {
  CURRENT_RULESET,
  calculateTrip,
  computeEffectiveRate,
  evaluateOffer,
  rankOffers,
  type EffectiveRate,
  type EvaluatedOffer,
  type TripCalculation,
  type TripBasketItemInput,
} from '@borderworth/calculation-engine';
import { DEFAULT_FX } from '@borderworth/config';
import {
  type BasketItemData,
  type ExchangeRateSnapshotData,
  type SalesTaxEstimateData,
  type SupportedCategory,
  type TripData,
  isSupportedCategory,
  rateFromDecimal,
  rateFromPercent,
} from '@borderworth/shared';
import { useSettingsStore, useVerdictThresholds } from '@/state/settings-store';
import { useActiveTrip, useActiveTripItems, useTripStore } from '@/state/trip-store';
import { DEMO_USD_CAD_RATE, resolveTableSalesTax } from '@borderworth/providers';

/**
 * Falls back to a clearly-labelled demo rate when nothing has been fetched yet,
 * so the very first calculation still produces a number instead of an empty
 * screen. `kind: 'demo'` makes the UI badge it.
 */
function fallbackSnapshot(): ExchangeRateSnapshotData {
  const now = new Date();
  return {
    id: 'fallback',
    baseUsdCadRateNano: rateFromDecimal(DEMO_USD_CAD_RATE),
    observationDate: now.toISOString().slice(0, 10),
    retrievedAt: now.toISOString(),
    provider: 'fallback',
    isFallbackObservation: false,
    kind: 'demo',
  };
}

export function useEffectiveRate(): EffectiveRate {
  const fxSnapshot = useTripStore((state) => state.fxSnapshot);
  const settings = useSettingsStore((state) => state.settings);
  const trip = useActiveTrip();

  return useMemo(() => {
    const snapshot =
      settings.manualExchangeRateNano !== null
        ? {
            ...fallbackSnapshot(),
            baseUsdCadRateNano: settings.manualExchangeRateNano,
            provider: 'manual',
            kind: 'user_entered' as const,
          }
        : (fxSnapshot ?? fallbackSnapshot());

    return computeEffectiveRate(snapshot, {
      // The trip's own markup wins, so a rate captured for one trip stays
      // consistent even if the user later changes their default card.
      cardMarkupPercent: trip?.cardMarkupPercent ?? settings.cardMarkupPercent,
      staleAfterHours: DEFAULT_FX.staleAfterHours,
    });
  }, [fxSnapshot, settings.manualExchangeRateNano, settings.cardMarkupPercent, trip]);
}

/**
 * Builds a sales-tax estimate for an item.
 *
 * A per-item manual override is treated as exact; otherwise the stored estimate
 * from the provider is used. If neither exists we fall back to a zero-rate
 * estimate explicitly marked approximate, so the UI warns rather than implying
 * the item is tax-free.
 */
function resolveTaxEstimate(item: BasketItemData): SalesTaxEstimateData {
  if (item.manualSalesTaxRateNano !== null) {
    return {
      stateCode: item.usStateCode,
      zipCode: item.zipCode,
      city: null,
      stateRateNano: item.manualSalesTaxRateNano,
      countyRateNano: 0,
      cityRateNano: 0,
      specialRateNano: 0,
      combinedRateNano: item.manualSalesTaxRateNano,
      taxability: 'taxable',
      exemptionThresholdMinor: null,
      source: 'manual',
      confidence: 0.95,
      effectiveDate: null,
      isStateLevelApproximation: false,
    };
  }
  if (item.salesTaxEstimate) return item.salesTaxEstimate;

  // Resolve from the built-in tables. These are local data with no I/O, so this
  // is safe inside a pure render — and it is what stops every item silently
  // falling back to 0% U.S. sales tax, which would understate the U.S. cost of
  // every single calculation.
  const resolved = resolveTableSalesTax({
    stateCode: item.usStateCode,
    zipCode: item.zipCode,
    city: null,
    category: item.product.category,
    unitPriceUsdMinor: item.usSalePriceUsdMinor ?? item.usShelfPriceUsdMinor,
  });
  if (resolved) return resolved.estimate;

  // Unknown state: report zero but flag it as an approximation with low
  // confidence, so the UI warns rather than implying the item is tax-free.
  return {
    stateCode: item.usStateCode,
    zipCode: item.zipCode,
    city: null,
    stateRateNano: 0,
    countyRateNano: 0,
    cityRateNano: 0,
    specialRateNano: 0,
    combinedRateNano: rateFromPercent(0),
    taxability: 'unknown',
    exemptionThresholdMinor: null,
    source: 'none',
    confidence: 0.3,
    effectiveDate: null,
    isStateLevelApproximation: true,
  };
}

function comparisonTarget(item: BasketItemData) {
  return {
    barcode: item.product.barcode,
    brand: item.product.brand,
    model: item.product.model,
    name: item.product.name,
    variant: item.product.variant,
    packageSize: item.product.packageSize,
  };
}

/** Every offer, ranked. Feeds the cross-source baseline consensus. */
function resolveEvaluatedOffers(item: BasketItemData): readonly EvaluatedOffer[] {
  if (item.offers.length === 0) return [];
  return rankOffers(comparisonTarget(item), item.offers, 5);
}

function resolveSelectedOffer(item: BasketItemData): EvaluatedOffer | null {
  if (item.offers.length === 0) return null;
  const target = comparisonTarget(item);

  if (item.selectedOfferId) {
    const chosen = item.offers.find((offer) => offer.id === item.selectedOfferId);
    if (chosen) return evaluateOffer(target, chosen);
  }
  // No explicit choice: leave it to the baseline engine, which builds a
  // cross-source consensus rather than picking one listing.
  return null;
}

/**
 * Categories outside the supported list cannot be duty-estimated. They are
 * mapped to `household_goods` for the arithmetic and flagged for review — the
 * regulated categories never reach here at all, because `guardCategory` blocks
 * them before an item can be added.
 */
function resolveCategory(category: string): SupportedCategory {
  return isSupportedCategory(category as never)
    ? (category as SupportedCategory)
    : 'household_goods';
}

export function toEngineItem(item: BasketItemData): TripBasketItemInput {
  return {
    id: item.id,
    travellerId: item.travellerId,
    product: {
      name: item.product.name,
      brand: item.product.brand,
      model: item.product.model,
      category: resolveCategory(item.product.category),
      packageSize: item.product.packageSize,
      countryOfOrigin: item.product.countryOfOrigin,
    },
    quantity: item.quantity,
    unitShelfPriceUsd: { currency: 'USD', minor: item.usShelfPriceUsdMinor },
    unitSalePriceUsd:
      item.usSalePriceUsdMinor === null
        ? null
        : { currency: 'USD', minor: item.usSalePriceUsdMinor },
    usStateCode: item.usStateCode,
    salesTaxEstimate: resolveTaxEstimate(item),
    selectedOffer: resolveSelectedOffer(item),
    evaluatedOffers: resolveEvaluatedOffers(item),
    manualCanadianPriceCad:
      item.canadianPriceCadMinor === null
        ? null
        : { currency: 'CAD', minor: item.canadianPriceCadMinor },
    identificationConfidence: item.product.barcode ? 0.9 : 0.8,
    salesTaxConfidence: resolveTaxEstimate(item).confidence,
    accompanies: true,
    hasReceipt: item.hasReceipt,
  };
}

/** Full trip calculation, or `null` when there is no active trip. */
export function useTripCalculation(): TripCalculation | null {
  const trip = useActiveTrip();
  const items = useActiveTripItems();
  const rate = useEffectiveRate();
  const thresholds = useVerdictThresholds();

  return useMemo(() => {
    if (!trip) return null;
    try {
      return calculateTrip({
        departureAt: trip.departureAt,
        // An in-progress trip has no return time yet; use "now" so the exemption
        // reflects how long the traveller has actually been away so far. This
        // is the conservative reading — it never credits a tier not yet earned.
        returnAt: trip.returnAt ?? new Date().toISOString(),
        provinceCode: trip.provinceCode,
        travellers: trip.travellers,
        items: items.map(toEngineItem),
        exchangeRate: rate,
        thresholds,
        ruleSet: CURRENT_RULESET,
      });
    } catch {
      // A malformed trip (e.g. a return before departure) must not white-screen
      // the app; the Trip screen shows an edit prompt when this is null.
      return null;
    }
  }, [trip, items, rate, thresholds]);
}

/** Trip metadata plus its calculation, for screens that need both. */
export function useTripContext(): {
  trip: TripData | null;
  items: BasketItemData[];
  calculation: TripCalculation | null;
  rate: EffectiveRate;
} {
  const trip = useActiveTrip();
  const items = useActiveTripItems();
  const calculation = useTripCalculation();
  const rate = useEffectiveRate();
  return { trip, items, calculation, rate };
}

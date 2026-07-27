/**
 * Manual and mock exchange-rate providers.
 *
 * `ManualExchangeRateProvider` is what keeps the app working with no
 * connectivity at all: the user reads a rate off their banking app and types it
 * in. It is a first-class provider, not a degraded mode.
 *
 * `MockExchangeRateProvider` returns a fixed, clearly-labelled demo rate so the
 * whole product is demonstrable without network access. Its results always carry
 * `isDemoData: true`, which the UI renders as a visible "demo data" badge.
 */

import {
  type ExchangeRateSnapshotData,
  approximate,
  manualRequired,
  meta,
  newId,
  ok,
  rateFromDecimal,
  toIsoDate,
} from '@borderworth/shared';
import type { ExchangeRateProvider, ExchangeRateRequest } from '../types';

/* ------------------------------------------------------------------ */
/* Manual                                                              */
/* ------------------------------------------------------------------ */

export interface ManualExchangeRateOptions {
  /** Reads the user's stored manual rate, or null when they have not set one. */
  readonly readStoredRate: () => { usdCadRate: number; enteredAt: string } | null;
  readonly now?: () => Date;
}

export function createManualExchangeRateProvider(
  options: ManualExchangeRateOptions,
): ExchangeRateProvider {
  const now = options.now ?? (() => new Date());

  return {
    id: 'manual',

    async getUsdCadRate() {
      const stored = options.readStoredRate();
      if (!stored) {
        // Not an error — the UI shows a rate input.
        return manualRequired({ code: 'fx.manual.required' }, meta('manual'));
      }
      const snapshot: ExchangeRateSnapshotData = {
        id: newId(),
        baseUsdCadRateNano: rateFromDecimal(stored.usdCadRate),
        observationDate: toIsoDate(stored.enteredAt),
        retrievedAt: stored.enteredAt,
        provider: 'manual',
        isFallbackObservation: false,
        kind: 'user_entered',
      };
      // Approximate rather than ok: a hand-typed rate is authoritative for the
      // user's intent but is not an official reference rate, and the result
      // screen must say so.
      return approximate(
        snapshot,
        0.9,
        [{ code: 'fx.warning.userEntered' }],
        meta('manual', { retrievedAt: now().toISOString() }),
      );
    },
  };
}

/* ------------------------------------------------------------------ */
/* Mock / demo                                                         */
/* ------------------------------------------------------------------ */

/**
 * Fixed demo rate. Chosen to be plausible but obviously a round number, so a
 * screenshot cannot be mistaken for a live quote.
 */
export const DEMO_USD_CAD_RATE = 1.36;

export interface MockExchangeRateOptions {
  readonly rate?: number;
  readonly observationDate?: string;
  readonly now?: () => Date;
  /** Force a weekend-style fallback, for exercising that UI state. */
  readonly simulateFallback?: boolean;
}

export function createMockExchangeRateProvider(
  options: MockExchangeRateOptions = {},
): ExchangeRateProvider {
  const now = options.now ?? (() => new Date());

  return {
    id: 'mock',

    async getUsdCadRate(request: ExchangeRateRequest = {}) {
      const at = now();
      const observationDate = options.observationDate ?? toIsoDate(at);
      const requestedDate = request.forDate ?? toIsoDate(at);
      const isFallback = options.simulateFallback === true || observationDate < requestedDate;

      const snapshot: ExchangeRateSnapshotData = {
        id: newId(),
        baseUsdCadRateNano: rateFromDecimal(options.rate ?? DEMO_USD_CAD_RATE),
        observationDate,
        retrievedAt: at.toISOString(),
        provider: 'mock',
        isFallbackObservation: isFallback,
        kind: 'demo',
      };

      return ok(snapshot, 1, meta('mock', { isDemoData: true, retrievedAt: at.toISOString() }));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Cached / offline wrapper                                            */
/* ------------------------------------------------------------------ */

export interface CachedExchangeRateOptions {
  readonly primary: ExchangeRateProvider;
  readonly readCached: () => ExchangeRateSnapshotData | null;
  readonly writeCache: (snapshot: ExchangeRateSnapshotData) => void;
}

/**
 * Wraps a provider so a network failure falls back to the last known rate
 * rather than blocking the calculation.
 *
 * The fallback is explicit: it downgrades the result to `approximate` and adds
 * a `fx.warning.usingCachedRate` warning, so the user is told the number is old
 * instead of being shown a stale rate that looks live.
 */
export function withExchangeRateCache(
  options: CachedExchangeRateOptions,
): ExchangeRateProvider {
  return {
    id: `${options.primary.id}+cache`,

    async getUsdCadRate(request) {
      const result = await options.primary.getUsdCadRate(request);

      if (result.status === 'ok' || result.status === 'approximate') {
        options.writeCache(result.value);
        return result;
      }

      const cached = options.readCached();
      if (!cached) return result;

      return approximate(
        cached,
        0.7,
        [
          { code: 'fx.warning.usingCachedRate', params: { date: cached.observationDate } },
          result.reason,
        ],
        meta(options.primary.id, { fromCache: true, retrievedAt: cached.retrievedAt }),
      );
    },
  };
}

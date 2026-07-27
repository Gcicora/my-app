/**
 * Bank of Canada Valet exchange-rate provider.
 *
 * Uses the public Valet data service, which requires no API key:
 *   https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=5
 *
 * `FXUSDCAD` is the daily USD/CAD indicative reference rate, published once each
 * business day around 16:30 ET. It is a reference rate, NOT a rate anyone can
 * transact at — which is exactly why the FX engine layers an explicit card
 * markup on top and the UI labels the two separately.
 *
 * Weekends and statutory holidays have no observation. The provider requests
 * several recent days and returns the most recent one, flagging
 * `isFallbackObservation` when that is older than the date asked for.
 */

import {
  type ExchangeRateSnapshotData,
  type ProviderResult,
  approximate,
  meta,
  newId,
  ok,
  rateFromDecimal,
  retryable,
  toIsoDate,
} from '@borderworth/shared';
import type { ExchangeRateProvider, ExchangeRateRequest } from '../types';
import { instrument } from '../observability';

const VALET_URL = 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json';
const PROVIDER_ID = 'bank-of-canada';
const REQUEST_TIMEOUT_MS = 8_000;

/** Shape of the Valet response we depend on. */
interface ValetResponse {
  observations?: Array<{
    d?: string;
    FXUSDCAD?: { v?: string };
  }>;
}

export interface BankOfCanadaOptions {
  /** Injectable fetch, so tests never touch the network. */
  readonly fetchImpl?: typeof fetch;
  /** How many recent observations to request. 7 covers a long weekend. */
  readonly recentDays?: number;
  readonly now?: () => Date;
}

export function createBankOfCanadaProvider(
  options: BankOfCanadaOptions = {},
): ExchangeRateProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const recentDays = options.recentDays ?? 7;
  const now = options.now ?? (() => new Date());

  return {
    id: PROVIDER_ID,

    async getUsdCadRate(request: ExchangeRateRequest = {}) {
      const requestedDate = request.forDate ?? toIsoDate(now());

      const { result, latencyMs } = await instrument(
        PROVIDER_ID,
        'getUsdCadRate',
        () => fetchRate(fetchImpl, recentDays, requestedDate, request.signal),
        (r) => ({ status: r.status, cacheHit: false }),
      );

      // Re-stamp latency onto the meta now that it has been measured.
      return withLatency(result, latencyMs);
    },
  };
}

async function fetchRate(
  fetchImpl: typeof fetch | undefined,
  recentDays: number,
  requestedDate: string,
  signal: AbortSignal | undefined,
): Promise<ProviderResult<ExchangeRateSnapshotData>> {
  if (typeof fetchImpl !== 'function') {
    return retryable({ code: 'fx.error.noNetworkLayer' }, meta(PROVIDER_ID));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  if (signal) {
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const response = await fetchImpl(`${VALET_URL}?recent=${recentDays}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });

    if (!response.ok) {
      return retryable(
        { code: 'fx.error.httpStatus', params: { status: response.status } },
        meta(PROVIDER_ID),
        response.status === 429 ? 60_000 : 5_000,
      );
    }

    const payload = (await response.json()) as ValetResponse;
    const observation = latestObservation(payload);

    if (!observation) {
      // A well-formed response with no usable observation is not retryable in
      // the short term, but the user can still enter a rate manually.
      return retryable({ code: 'fx.error.noObservation' }, meta(PROVIDER_ID), 300_000);
    }

    const snapshot: ExchangeRateSnapshotData = {
      id: newId(),
      baseUsdCadRateNano: rateFromDecimal(observation.rate),
      observationDate: observation.date,
      retrievedAt: new Date().toISOString(),
      provider: PROVIDER_ID,
      isFallbackObservation: observation.date < requestedDate,
      kind: 'official_reference',
    };

    // A rate from an earlier business day is still correct and usable — it is
    // just not from today, and the UI must show which day it is from.
    if (snapshot.isFallbackObservation) {
      return approximate(
        snapshot,
        0.95,
        [{ code: 'fx.warning.mostRecentBusinessDay', params: { date: observation.date } }],
        meta(PROVIDER_ID),
      );
    }

    return ok(snapshot, 1, meta(PROVIDER_ID));
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return retryable(
      {
        code: aborted ? 'fx.error.timeout' : 'fx.error.network',
        params: { message: error instanceof Error ? error.message : 'unknown' },
      },
      meta(PROVIDER_ID),
      aborted ? 2_000 : 5_000,
    );
  } finally {
    clearTimeout(timeout);
  }
}

/** Picks the newest observation that carries a parseable numeric rate. */
function latestObservation(payload: ValetResponse): { date: string; rate: number } | null {
  const observations = payload.observations ?? [];
  let best: { date: string; rate: number } | null = null;

  for (const entry of observations) {
    const date = entry?.d;
    const raw = entry?.FXUSDCAD?.v;
    if (typeof date !== 'string' || typeof raw !== 'string') continue;
    const rate = Number(raw);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    if (best === null || date > best.date) {
      best = { date, rate };
    }
  }
  return best;
}

function withLatency<T>(result: ProviderResult<T>, latencyMs: number): ProviderResult<T> {
  return { ...result, meta: { ...result.meta, latencyMs } } as ProviderResult<T>;
}

/**
 * U.S. sales-tax providers.
 *
 * The invariant across all of them: a rate the provider could not resolve to a
 * specific jurisdiction is returned as `approximate` with
 * `isStateLevelApproximation: true`. Nothing here ever presents a state average
 * as an exact checkout rate.
 */

import {
  type ProviderResult,
  type SalesTaxEstimateData,
  type UsStateCode,
  approximate,
  manualRequired,
  meta,
  ok,
  rateFromPercent,
  retryable,
  unsupported,
} from '@borderworth/shared';
import type { SalesTaxRequest, USSalesTaxProvider } from '../types';
import {
  type StateTaxRule,
  STATE_TAX_RULES,
  findLocalRule,
  hasNoSalesTax,
} from './rate-tables';

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function resolveTaxability(
  rule: StateTaxRule,
  request: SalesTaxRequest,
): { taxability: SalesTaxEstimateData['taxability']; threshold: number | null } {
  if (rule.exemptCategories.includes(request.category)) {
    return { taxability: 'exempt', threshold: null };
  }
  const threshold = rule.categoryThresholds?.[request.category];
  if (typeof threshold === 'number') {
    // Taxable in principle, but exempt below the per-item threshold. The
    // calculation engine applies the cliff; the provider only reports it.
    return { taxability: 'taxable', threshold };
  }
  if (request.category === 'unknown') {
    return { taxability: 'unknown', threshold: null };
  }
  return { taxability: 'taxable', threshold: null };
}

function buildEstimate(
  stateCode: UsStateCode,
  parts: {
    statePercent: number;
    countyPercent: number;
    cityPercent: number;
    specialPercent: number;
  },
  request: SalesTaxRequest,
  extra: {
    source: string;
    confidence: number;
    isApproximation: boolean;
    city: string | null;
    effectiveDate: string | null;
    taxability: SalesTaxEstimateData['taxability'];
    threshold: number | null;
  },
): SalesTaxEstimateData {
  const combined =
    parts.statePercent + parts.countyPercent + parts.cityPercent + parts.specialPercent;
  return {
    stateCode,
    zipCode: request.zipCode ?? null,
    city: extra.city,
    stateRateNano: rateFromPercent(parts.statePercent),
    countyRateNano: rateFromPercent(parts.countyPercent),
    cityRateNano: rateFromPercent(parts.cityPercent),
    specialRateNano: rateFromPercent(parts.specialPercent),
    combinedRateNano: rateFromPercent(combined),
    taxability: extra.taxability,
    exemptionThresholdMinor: extra.threshold,
    source: extra.source,
    confidence: extra.confidence,
    effectiveDate: extra.effectiveDate,
    isStateLevelApproximation: extra.isApproximation,
  };
}

/* ------------------------------------------------------------------ */
/* Table-backed provider (no credentials required)                     */
/* ------------------------------------------------------------------ */

/**
 * Resolves rates from the built-in tables.
 *
 * Returns `ok` in exactly two cases — a state with no sales tax at all, and a
 * ZIP present in the hand-verified local table. Everything else is
 * `approximate`, because a state average is a guess about the user's actual
 * checkout.
 */
/**
 * Resolves a rate from the built-in tables **synchronously**.
 *
 * The tables are local data with no I/O, so this needs no async machinery. It
 * exists because the app must be able to resolve a rate during a pure render —
 * without it, every item silently fell back to 0% U.S. sales tax, which
 * understated the U.S. cost of literally every calculation.
 */
export function resolveTableSalesTax(request: SalesTaxRequest): {
  estimate: SalesTaxEstimateData;
  isApproximate: boolean;
  warnings: readonly { code: string; params?: Record<string, string | number> }[];
} | null {
  const rule = STATE_TAX_RULES[request.stateCode];
  if (!rule) return null;

  const { taxability, threshold } = resolveTaxability(rule, request);

  /* No sales tax anywhere in the state — this is exact. */
  if (hasNoSalesTax(request.stateCode)) {
    return {
      estimate: buildEstimate(
        request.stateCode,
        { statePercent: 0, countyPercent: 0, cityPercent: 0, specialPercent: 0 },
        request,
        {
          source: 'built-in-tables',
          confidence: 1,
          isApproximation: false,
          city: request.city ?? null,
          effectiveDate: rule.effectiveDate,
          taxability: 'exempt',
          threshold: null,
        },
      ),
      isApproximate: false,
      warnings: [],
    };
  }

  /* Category exempt statewide — also exact. */
  if (taxability === 'exempt') {
    return {
      estimate: buildEstimate(
        request.stateCode,
        { statePercent: 0, countyPercent: 0, cityPercent: 0, specialPercent: 0 },
        request,
        {
          source: 'built-in-tables',
          confidence: 0.9,
          isApproximation: false,
          city: request.city ?? null,
          effectiveDate: rule.effectiveDate,
          taxability: 'exempt',
          threshold: null,
        },
      ),
      isApproximate: false,
      warnings: [],
    };
  }

  /* Hand-verified local jurisdiction. */
  const local = findLocalRule(request.stateCode, request.zipCode);
  if (local) {
    return {
      estimate: buildEstimate(
        request.stateCode,
        {
          statePercent: local.stateRatePercent,
          countyPercent: local.countyRatePercent,
          cityPercent: local.cityRatePercent,
          specialPercent: local.specialRatePercent,
        },
        request,
        {
          source: 'built-in-tables:local',
          confidence: 0.9,
          isApproximation: false,
          city: local.city,
          effectiveDate: local.effectiveDate,
          taxability,
          threshold,
        },
      ),
      isApproximate: false,
      warnings: [],
    };
  }

  /* Fall back to the state-level typical rate — always approximate. */
  return {
    estimate: buildEstimate(
      request.stateCode,
      {
        statePercent: rule.stateRatePercent,
        countyPercent: Math.max(0, rule.typicalCombinedPercent - rule.stateRatePercent),
        cityPercent: 0,
        specialPercent: 0,
      },
      request,
      {
        source: 'built-in-tables:state-average',
        confidence: 0.55,
        isApproximation: true,
        city: request.city ?? null,
        effectiveDate: rule.effectiveDate,
        taxability,
        threshold,
      },
    ),
    isApproximate: true,
    warnings: [
      {
        code: 'tax.warning.stateAverage',
        params: {
          state: request.stateCode,
          typical: rule.typicalCombinedPercent,
          max: rule.maxCombinedPercent,
        },
      },
    ],
  };
}

/**
 * Resolves rates from the built-in tables.
 *
 * Returns `ok` in exactly two cases — a state with no sales tax at all, and a
 * ZIP present in the hand-verified local table. Everything else is
 * `approximate`, because a state average is a guess about the user's actual
 * checkout.
 */
export function createTableSalesTaxProvider(): USSalesTaxProvider {
  return {
    id: 'built-in-tables',

    async getRate(request: SalesTaxRequest): Promise<ProviderResult<SalesTaxEstimateData>> {
      const resolved = resolveTableSalesTax(request);
      if (!resolved) {
        return unsupported(
          { code: 'tax.error.unknownState', params: { state: request.stateCode } },
          meta('built-in-tables'),
        );
      }

      return resolved.isApproximate
        ? approximate(
            resolved.estimate,
            resolved.estimate.confidence,
            resolved.warnings,
            meta('built-in-tables'),
          )
        : ok(resolved.estimate, resolved.estimate.confidence, meta('built-in-tables'));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Manual                                                              */
/* ------------------------------------------------------------------ */

export interface ManualSalesTaxOptions {
  /** Reads a user-entered combined rate for this request, if any. */
  readonly readOverride: (stateCode: UsStateCode, zipCode: string | null) => number | null;
}

/**
 * Uses a rate the user typed in — for example, one they read off a receipt from
 * the same store an hour earlier. This is the most accurate source available
 * offline, so it is returned as `ok`, not `approximate`.
 */
export function createManualSalesTaxProvider(
  options: ManualSalesTaxOptions,
): USSalesTaxProvider {
  return {
    id: 'manual',

    async getRate(request) {
      const override = options.readOverride(request.stateCode, request.zipCode ?? null);
      if (override === null) {
        return manualRequired({ code: 'tax.manual.required' }, meta('manual'));
      }
      if (!Number.isFinite(override) || override < 0 || override > 25) {
        return manualRequired(
          { code: 'tax.manual.invalidRate', params: { rate: override } },
          meta('manual'),
        );
      }
      return ok(
        buildEstimate(
          request.stateCode,
          { statePercent: override, countyPercent: 0, cityPercent: 0, specialPercent: 0 },
          request,
          {
            source: 'manual',
            confidence: 0.95,
            isApproximation: false,
            city: request.city ?? null,
            effectiveDate: null,
            taxability: 'taxable',
            threshold: null,
          },
        ),
        0.95,
        meta('manual'),
      );
    },
  };
}

/* ------------------------------------------------------------------ */
/* Mock / demo                                                         */
/* ------------------------------------------------------------------ */

export function createMockSalesTaxProvider(): USSalesTaxProvider {
  const table = createTableSalesTaxProvider();
  return {
    id: 'mock',
    async getRate(request) {
      const result = await table.getRate(request);
      // Same numbers, but flagged as demo data so the UI badges it.
      return {
        ...result,
        meta: { ...result.meta, source: 'mock', isDemoData: true },
      } as typeof result;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Commercial API adapter (TaxJar / Avalara)                           */
/* ------------------------------------------------------------------ */

export interface TaxApiOptions {
  /**
   * URL of the SERVER-SIDE proxy that holds the API key. The mobile client must
   * never talk to TaxJar or Avalara directly — see supabase/functions/us-tax.
   */
  readonly endpoint: string;
  readonly fetchImpl?: typeof fetch;
  readonly vendor: 'taxjar' | 'avalara';
  readonly getAuthHeader?: () => Promise<Record<string, string>>;
}

/**
 * Adapter for a commercial sales-tax API, enabled only when
 * `US_TAX_PROVIDER` is configured. It calls our own edge function, which in
 * turn calls the vendor with a server-held key.
 *
 * Falls through to `retryable` on any failure so the caller can drop back to
 * the table provider or ask the user for a manual rate — it never fabricates.
 */
export function createTaxApiProvider(options: TaxApiOptions): USSalesTaxProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return {
    id: `tax-api:${options.vendor}`,

    async getRate(request) {
      if (typeof fetchImpl !== 'function') {
        return retryable(
          { code: 'tax.error.noNetworkLayer' },
          meta(`tax-api:${options.vendor}`),
        );
      }
      try {
        const headers: Record<string, string> = {
          'content-type': 'application/json',
          ...(options.getAuthHeader ? await options.getAuthHeader() : {}),
        };
        const response = await fetchImpl(options.endpoint, {
          method: 'POST',
          headers,
          signal: request.signal,
          body: JSON.stringify({
            stateCode: request.stateCode,
            zipCode: request.zipCode ?? null,
            city: request.city ?? null,
            category: request.category,
            unitPriceUsdMinor: request.unitPriceUsdMinor,
          }),
        });

        if (!response.ok) {
          return retryable(
            { code: 'tax.error.httpStatus', params: { status: response.status } },
            meta(`tax-api:${options.vendor}`),
            response.status === 429 ? 60_000 : 5_000,
          );
        }

        const payload = (await response.json()) as { estimate?: SalesTaxEstimateData };
        if (!payload.estimate) {
          return retryable(
            { code: 'tax.error.malformedResponse' },
            meta(`tax-api:${options.vendor}`),
          );
        }
        return ok(payload.estimate, 0.95, meta(`tax-api:${options.vendor}`));
      } catch (error) {
        return retryable(
          {
            code: 'tax.error.network',
            params: { message: error instanceof Error ? error.message : 'unknown' },
          },
          meta(`tax-api:${options.vendor}`),
          5_000,
        );
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Composition                                                         */
/* ------------------------------------------------------------------ */

/**
 * Tries providers in order and returns the first usable result, preserving the
 * last failure if none succeed.
 *
 * Order matters: a manual override always beats a lookup, because the user
 * standing at the till knows more than any table.
 */
export function chainSalesTaxProviders(
  providers: readonly USSalesTaxProvider[],
): USSalesTaxProvider {
  return {
    id: providers.map((p) => p.id).join('>'),
    async getRate(request) {
      let last: ProviderResult<SalesTaxEstimateData> | null = null;
      for (const provider of providers) {
        const result = await provider.getRate(request);
        if (result.status === 'ok' || result.status === 'approximate') return result;
        last = result;
      }
      return last ?? manualRequired({ code: 'tax.manual.required' }, meta('chain'));
    },
  };
}

/**
 * U.S. sales-tax rate proxy for a commercial tax API (TaxJar / Avalara).
 *
 * Returns 501 `not_configured` by default, which makes the client fall back to
 * its built-in state tables — correctly labelled as approximate — or to a
 * manual rate the user reads off a receipt.
 *
 * The vendor key never leaves this function.
 */

import { errorResponse, guardRequest, jsonResponse, logEdgeEvent } from '../_shared/http.ts';

const NANO = 1_000_000_000;

function toNano(percent: number): number {
  return Math.round((percent * NANO) / 100);
}

Deno.serve(async (request: Request) => {
  const guard = await guardRequest(request, {
    rateLimitKey: 'us-tax',
    maxRequestsPerHour: 120,
    maxBodyBytes: 4096,
  });
  if (!guard.ok) return guard.response;

  const body = guard.body as {
    stateCode?: string;
    zipCode?: string | null;
    city?: string | null;
    category?: string;
  };

  if (typeof body.stateCode !== 'string' || !/^[A-Z]{2}$/.test(body.stateCode)) {
    return errorResponse('bad_request', 'stateCode must be a two-letter code.', 400);
  }

  const vendor = Deno.env.get('US_TAX_PROVIDER');
  const apiKey = Deno.env.get('US_TAX_PROVIDER_API_KEY');
  if (!vendor || !apiKey) {
    logEdgeEvent('info', 'usTax.not_configured');
    return errorResponse(
      'not_configured',
      'A commercial sales-tax provider is not configured. The app will use approximate state rates.',
      501,
    );
  }

  const startedAt = Date.now();
  try {
    const url = new URL(
      vendor === 'avalara'
        ? 'https://rest.avatax.com/api/v2/taxrates/byaddress'
        : 'https://api.taxjar.com/v2/rates/' + encodeURIComponent(body.zipCode ?? ''),
    );
    if (vendor === 'avalara') {
      url.searchParams.set('region', body.stateCode);
      if (body.zipCode) url.searchParams.set('postalCode', body.zipCode);
      url.searchParams.set('country', 'US');
    } else if (body.city) {
      url.searchParams.set('city', body.city);
      url.searchParams.set('state', body.stateCode);
    }

    const response = await fetch(url, {
      headers: {
        accept: 'application/json',
        authorization: vendor === 'avalara' ? `Basic ${apiKey}` : `Bearer ${apiKey}`,
      },
    });

    const latencyMs = Date.now() - startedAt;

    if (response.status === 429) {
      return errorResponse('rate_limited', 'The tax service is busy.', 429);
    }
    if (!response.ok) {
      logEdgeEvent('error', 'usTax.upstream_error', { status: response.status, latencyMs });
      return errorResponse('upstream_error', 'Sales-tax lookup failed.', 502);
    }

    const payload = await response.json();
    const estimate =
      vendor === 'avalara' ? mapAvalara(payload, body) : mapTaxJar(payload, body);

    if (!estimate) {
      return errorResponse('upstream_error', 'Sales-tax response was malformed.', 502);
    }

    logEdgeEvent('info', 'usTax.success', { latencyMs, vendor, state: body.stateCode });
    return jsonResponse({ estimate, source: vendor, latencyMs });
  } catch (error) {
    logEdgeEvent('error', 'usTax.exception', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return errorResponse('upstream_error', 'Sales-tax lookup failed.', 502);
  }
});

interface RequestShape {
  stateCode?: string;
  zipCode?: string | null;
  city?: string | null;
}

function mapTaxJar(payload: unknown, body: RequestShape): unknown | null {
  const rate = (payload as { rate?: Record<string, unknown> })?.rate;
  if (!rate) return null;
  const statePercent = Number(rate.state_rate ?? 0) * 100;
  const countyPercent = Number(rate.county_rate ?? 0) * 100;
  const cityPercent = Number(rate.city_rate ?? 0) * 100;
  const specialPercent = Number(rate.combined_district_rate ?? 0) * 100;
  const combinedPercent = Number(rate.combined_rate ?? 0) * 100;

  return {
    stateCode: body.stateCode,
    zipCode: body.zipCode ?? null,
    city: body.city ?? null,
    stateRateNano: toNano(statePercent),
    countyRateNano: toNano(countyPercent),
    cityRateNano: toNano(cityPercent),
    specialRateNano: toNano(specialPercent),
    combinedRateNano: toNano(combinedPercent),
    taxability: 'taxable',
    exemptionThresholdMinor: null,
    source: 'taxjar',
    confidence: 0.95,
    effectiveDate: null,
    // A vendor-resolved rate is jurisdiction-specific, so this is NOT an
    // approximation — unlike the client's built-in state tables.
    isStateLevelApproximation: false,
  };
}

function mapAvalara(payload: unknown, body: RequestShape): unknown | null {
  const data = payload as { totalRate?: number; rates?: Array<Record<string, unknown>> };
  if (typeof data?.totalRate !== 'number') return null;

  let statePercent = 0;
  let countyPercent = 0;
  let cityPercent = 0;
  let specialPercent = 0;
  for (const entry of data.rates ?? []) {
    const percent = Number(entry.rate ?? 0) * 100;
    switch (String(entry.type ?? '').toLowerCase()) {
      case 'state':
        statePercent += percent;
        break;
      case 'county':
        countyPercent += percent;
        break;
      case 'city':
        cityPercent += percent;
        break;
      default:
        specialPercent += percent;
        break;
    }
  }

  return {
    stateCode: body.stateCode,
    zipCode: body.zipCode ?? null,
    city: body.city ?? null,
    stateRateNano: toNano(statePercent),
    countyRateNano: toNano(countyPercent),
    cityRateNano: toNano(cityPercent),
    specialRateNano: toNano(specialPercent),
    combinedRateNano: toNano(data.totalRate * 100),
    taxability: 'taxable',
    exemptionThresholdMinor: null,
    source: 'avalara',
    confidence: 0.95,
    effectiveDate: null,
    isStateLevelApproximation: false,
  };
}

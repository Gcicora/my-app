/**
 * Bank of Canada exchange-rate proxy with a shared cache.
 *
 * The client can call the Bank of Canada Valet service directly — it needs no
 * key — so this function is an optimisation rather than a security boundary:
 * one cached fetch serves every user for the day instead of each device
 * fetching independently.
 *
 * It requires no credentials and works on any deployment.
 */

import { errorResponse, guardRequest, jsonResponse, logEdgeEvent } from '../_shared/http.ts';

const VALET_URL = 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=7';
const CACHE_KEY = 'fx:FXUSDCAD';
const CACHE_TTL_HOURS = 6;
const NANO = 1_000_000_000;

Deno.serve(async (request: Request) => {
  const guard = await guardRequest(request, {
    rateLimitKey: 'exchange-rate',
    maxRequestsPerHour: 240,
    maxBodyBytes: 2048,
  });
  if (!guard.ok) return guard.response;

  const body = guard.body as { forDate?: string };
  const requestedDate =
    typeof body.forDate === 'string' ? body.forDate : new Date().toISOString().slice(0, 10);

  const cached = await readCache();
  if (cached) {
    return jsonResponse({ snapshot: withFallbackFlag(cached, requestedDate), fromCache: true });
  }

  try {
    const response = await fetch(VALET_URL, { headers: { accept: 'application/json' } });
    if (!response.ok) {
      logEdgeEvent('error', 'fx.upstream_error', { status: response.status });
      return errorResponse('upstream_error', 'Exchange-rate lookup failed.', 502);
    }
    const payload = await response.json();
    const observation = latestObservation(payload);
    if (!observation) {
      return errorResponse('upstream_error', 'No exchange-rate observation available.', 502);
    }

    const snapshot = {
      baseUsdCadRateNano: Math.round(observation.rate * NANO),
      observationDate: observation.date,
      retrievedAt: new Date().toISOString(),
      provider: 'bank-of-canada',
      isFallbackObservation: false,
      kind: 'official_reference' as const,
    };

    await writeCache(snapshot);
    logEdgeEvent('info', 'fx.success', { observationDate: observation.date });
    return jsonResponse({
      snapshot: withFallbackFlag(snapshot, requestedDate),
      fromCache: false,
    });
  } catch (error) {
    logEdgeEvent('error', 'fx.exception', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return errorResponse('upstream_error', 'Exchange-rate lookup failed.', 502);
  }
});

interface Snapshot {
  baseUsdCadRateNano: number;
  observationDate: string;
  retrievedAt: string;
  provider: string;
  isFallbackObservation: boolean;
  kind: 'official_reference';
}

/**
 * Marks the snapshot as a fallback when its observation predates the requested
 * date — the weekend/holiday case, where the client must show which business
 * day the rate is from rather than implying it is today's.
 */
function withFallbackFlag(snapshot: Snapshot, requestedDate: string): Snapshot {
  return { ...snapshot, isFallbackObservation: snapshot.observationDate < requestedDate };
}

function latestObservation(payload: unknown): { date: string; rate: number } | null {
  const observations = (payload as { observations?: Array<Record<string, unknown>> })
    ?.observations;
  if (!Array.isArray(observations)) return null;
  let best: { date: string; rate: number } | null = null;
  for (const entry of observations) {
    const date = entry?.d;
    const raw = (entry?.FXUSDCAD as { v?: string } | undefined)?.v;
    if (typeof date !== 'string' || typeof raw !== 'string') continue;
    const rate = Number(raw);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    if (!best || date > best.date) best = { date, rate };
  }
  return best;
}

function supabaseHeaders(): Record<string, string> | null {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) return null;
  return { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` };
}

async function readCache(): Promise<Snapshot | null> {
  const url = Deno.env.get('SUPABASE_URL');
  const headers = supabaseHeaders();
  if (!url || !headers) return null;
  try {
    const response = await fetch(
      `${url}/rest/v1/provider_cache?cache_key=eq.${encodeURIComponent(CACHE_KEY)}` +
        `&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=payload`,
      { headers },
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{ payload: Snapshot }>;
    return rows.length > 0 ? rows[0].payload : null;
  } catch {
    return null;
  }
}

async function writeCache(snapshot: Snapshot): Promise<void> {
  const url = Deno.env.get('SUPABASE_URL');
  const headers = supabaseHeaders();
  if (!url || !headers) return;
  try {
    await fetch(`${url}/rest/v1/provider_cache`, {
      method: 'POST',
      headers: { ...headers, prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({
        cache_key: CACHE_KEY,
        provider: 'bank-of-canada',
        payload: snapshot,
        expires_at: new Date(Date.now() + CACHE_TTL_HOURS * 3_600_000).toISOString(),
        stored_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Best-effort.
  }
}

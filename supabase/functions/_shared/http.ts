/**
 * Shared HTTP utilities for BorderWorth edge functions (Deno runtime).
 *
 * Every endpoint that touches a paid API or an upstream service goes through
 * `guardRequest`, which enforces, in order:
 *   1. CORS preflight handling
 *   2. Method allow-listing
 *   3. Content-type and body-size limits
 *   4. Rate limiting
 *
 * Failing any of these returns a structured error the client maps to a specific
 * message — never a generic 500 and never a silent success.
 */

// deno-lint-ignore-file no-explicit-any

export const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
};

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS, ...extraHeaders },
  });
}

export function errorResponse(
  code: string,
  message: string,
  status: number,
  extra: Record<string, unknown> = {},
): Response {
  return jsonResponse({ error: { code, message, ...extra } }, status);
}

/** Maximum accepted request body, in bytes. Mirrors LIMITS.maxImageBytes ×4/3 for base64. */
export const MAX_BODY_BYTES = 6 * 1024 * 1024;

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface GuardOptions {
  readonly rateLimitKey: string;
  readonly maxRequestsPerHour: number;
  readonly maxBodyBytes?: number;
}

export interface GuardSuccess {
  readonly ok: true;
  readonly body: any;
  /** Stable, non-reversible identifier for the caller, used for rate limiting. */
  readonly callerHash: string;
}

export interface GuardFailure {
  readonly ok: false;
  readonly response: Response;
}

export async function guardRequest(
  request: Request,
  options: GuardOptions,
): Promise<GuardSuccess | GuardFailure> {
  if (request.method === 'OPTIONS') {
    return { ok: false, response: new Response('ok', { headers: CORS_HEADERS }) };
  }
  if (request.method !== 'POST') {
    return {
      ok: false,
      response: errorResponse('method_not_allowed', 'Only POST is supported.', 405),
    };
  }

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return {
      ok: false,
      response: errorResponse('unsupported_media_type', 'Expected application/json.', 415),
    };
  }

  const maxBytes = options.maxBodyBytes ?? MAX_BODY_BYTES;
  const declaredLength = Number(request.headers.get('content-length') ?? '0');
  if (declaredLength > maxBytes) {
    return {
      ok: false,
      response: errorResponse(
        'payload_too_large',
        `Request body exceeds ${maxBytes} bytes.`,
        413,
      ),
    };
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return { ok: false, response: errorResponse('bad_request', 'Could not read body.', 400) };
  }
  // Re-check after reading: content-length can be absent or wrong.
  if (raw.length > maxBytes) {
    return {
      ok: false,
      response: errorResponse(
        'payload_too_large',
        `Request body exceeds ${maxBytes} bytes.`,
        413,
      ),
    };
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return {
      ok: false,
      response: errorResponse('bad_request', 'Body is not valid JSON.', 400),
    };
  }

  const callerHash = await hashCaller(request);
  const allowed = await checkRateLimit(
    `${options.rateLimitKey}:${callerHash}`,
    options.maxRequestsPerHour,
  );
  if (!allowed) {
    return {
      ok: false,
      response: errorResponse('rate_limited', 'Too many requests. Try again later.', 429, {
        retryAfterSeconds: 3600,
      }),
    };
  }

  return { ok: true, body, callerHash };
}

/**
 * Derives a stable pseudonymous caller id.
 *
 * Hashes the authorization token and forwarded IP with SHA-256 so the rate
 * limiter can count per caller without ever storing a raw token or IP address.
 */
async function hashCaller(request: Request): Promise<string> {
  const material = [
    request.headers.get('authorization') ?? '',
    request.headers.get('x-forwarded-for') ?? '',
    request.headers.get('x-client-info') ?? '',
  ].join('|');
  const bytes = new TextEncoder().encode(material);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/* ------------------------------------------------------------------ */
/* Rate limiting                                                       */
/* ------------------------------------------------------------------ */

/**
 * Fixed-window rate limiter backed by Postgres.
 *
 * Falls back to an in-memory window when the database is unreachable, so a
 * database blip cannot remove rate limiting entirely — it degrades to
 * per-instance limiting rather than none.
 */
const memoryWindows = new Map<string, { windowStart: number; count: number }>();
const WINDOW_MS = 3_600_000;

export async function checkRateLimit(bucketKey: string, maxRequests: number): Promise<boolean> {
  const windowStart = Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS;

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (supabaseUrl && serviceKey) {
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/increment_rate_limit`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          p_bucket_key: bucketKey,
          p_window_start: new Date(windowStart).toISOString(),
        }),
      });
      if (response.ok) {
        const count = Number(await response.json());
        return Number.isFinite(count) ? count <= maxRequests : true;
      }
    } catch {
      // Fall through to the in-memory limiter below.
    }
  }

  const entry = memoryWindows.get(bucketKey);
  if (!entry || entry.windowStart !== windowStart) {
    memoryWindows.set(bucketKey, { windowStart, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxRequests;
}

/* ------------------------------------------------------------------ */
/* Logging                                                             */
/* ------------------------------------------------------------------ */

const SENSITIVE_PATTERNS = [
  'apikey',
  'authorization',
  'token',
  'secret',
  'password',
  'image',
  'bearer',
  'servicerole',
  'credential',
];

/** Structured log that can never emit a key or an image payload. */
export function logEdgeEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    const normalized = key.toLowerCase().replace(/[-_]/g, '');
    safe[key] = SENSITIVE_PATTERNS.some((p) => normalized.includes(p))
      ? '[redacted]'
      : typeof value === 'string' && value.length > 256
        ? `${value.slice(0, 256)}…`
        : value;
  }
  console.log(JSON.stringify({ level, event, at: new Date().toISOString(), ...safe }));
}

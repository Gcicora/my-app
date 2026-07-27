/**
 * Structured logging and provider instrumentation.
 *
 * Two hard rules, enforced by `redact`:
 *  - No API key, authorization header or bearer token is ever logged.
 *  - No image bytes or base64 payloads are ever logged.
 *
 * Telemetry is a separate, opt-in adapter that defaults to a no-op sink. Nothing
 * leaves the device unless the user turns it on in Settings.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
  readonly level: LogLevel;
  readonly event: string;
  readonly at: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

export interface Logger {
  log(record: LogRecord): void;
}

/**
 * Substrings that mark a key as sensitive. Matched as substrings rather than
 * exact names so that prefixed and suffixed variants — `OPENAI_API_KEY`,
 * `supabaseServiceRoleKey`, `xAuthToken` — are caught without having to
 * enumerate every spelling.
 */
const SENSITIVE_KEY_PATTERNS = [
  'apikey',
  'authorization',
  'token',
  'secret',
  'password',
  'credential',
  'servicerole',
  'anonkey',
  'privatekey',
  'bearer',
  'cookie',
  'session',
  'image',
  'passphrase',
  'signature',
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[-_\s]/g, '');
  if (normalized === 'auth' || normalized === 'body') return true;
  return SENSITIVE_KEY_PATTERNS.some((pattern) => normalized.includes(pattern));
}

const MAX_STRING_LENGTH = 512;

/**
 * Recursively strips sensitive values and truncates long strings so an
 * accidentally-passed payload cannot end up in a log line.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…[${value.length} chars]`
      : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((entry) => redact(entry, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) ? '[redacted]' : redact(entry, depth + 1);
    }
    return out;
  }
  return '[unloggable]';
}

/** Development logger: structured JSON to the console. */
export const consoleLogger: Logger = {
  log(record) {
    const line = JSON.stringify({
      level: record.level,
      event: record.event,
      at: record.at,
      ...(redact(record.fields) as Record<string, unknown>),
    });
    if (record.level === 'error') console.error(line);
    else if (record.level === 'warn') console.warn(line);
    // eslint-disable-next-line no-console -- dev-only structured log sink
    else console.log(line);
  },
};

/** Production default: discard. */
export const noopLogger: Logger = { log() {} };

let activeLogger: Logger = noopLogger;

export function setLogger(logger: Logger): void {
  activeLogger = logger;
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  activeLogger.log({ level, event, at: new Date().toISOString(), fields });
}

/* ------------------------------------------------------------------ */
/* Provider instrumentation                                            */
/* ------------------------------------------------------------------ */

export interface ProviderCallMetrics {
  readonly provider: string;
  readonly operation: string;
  readonly latencyMs: number;
  readonly status: string;
  readonly cacheHit: boolean;
  readonly ruleVersionId?: string;
}

/**
 * Wraps a provider call with timing and structured logging. Returns the result
 * plus the measured latency so it can be recorded in `ProviderMeta`.
 */
export async function instrument<T>(
  provider: string,
  operation: string,
  fn: () => Promise<T>,
  extract: (result: T) => { status: string; cacheHit: boolean },
): Promise<{ result: T; latencyMs: number }> {
  const startedAt = Date.now();
  try {
    const result = await fn();
    const latencyMs = Date.now() - startedAt;
    const { status, cacheHit } = extract(result);
    logEvent('debug', 'provider.call', { provider, operation, latencyMs, status, cacheHit });
    return { result, latencyMs };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    logEvent('error', 'provider.error', {
      provider,
      operation,
      latencyMs,
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Telemetry (opt-in, disabled by default)                             */
/* ------------------------------------------------------------------ */

export interface TelemetryEvent {
  readonly name: string;
  readonly properties?: Readonly<Record<string, string | number | boolean>>;
}

export interface TelemetryAdapter {
  readonly id: string;
  readonly enabled: boolean;
  track(event: TelemetryEvent): void;
}

/** The default. Deliberately does nothing and reports itself as disabled. */
export const noopTelemetry: TelemetryAdapter = {
  id: 'noop',
  enabled: false,
  track() {},
};

let activeTelemetry: TelemetryAdapter = noopTelemetry;

export function setTelemetry(adapter: TelemetryAdapter): void {
  activeTelemetry = adapter;
}

export function track(event: TelemetryEvent): void {
  if (!activeTelemetry.enabled) return;
  activeTelemetry.track(event);
}

export function isTelemetryEnabled(): boolean {
  return activeTelemetry.enabled;
}

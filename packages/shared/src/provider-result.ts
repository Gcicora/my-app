/**
 * The provider result contract.
 *
 * Every provider in the system returns exactly one of five outcomes. There is
 * no `T | null` and no silent fallback: a caller cannot accidentally treat an
 * approximation as an exact value, or a failure as an empty result, because the
 * variants are structurally different and the discriminant must be handled.
 *
 * This is the single most important piece of the error-handling design. The UI
 * maps each variant to a specific, actionable message.
 */

import type { Confidence } from './domain';

/** Machine-readable warning attached to an approximate result. */
export interface ProviderWarning {
  /** i18n key, e.g. `warnings.approximateStateRate`. Never a pre-rendered string. */
  readonly code: string;
  /** Interpolation values for the i18n message. */
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface ProviderMeta {
  /** Stable identifier of the implementation that produced this, e.g. `bank-of-canada`. */
  readonly source: string;
  /** ISO-8601 instant the value was retrieved. */
  readonly retrievedAt: string;
  /** Whether this came from a local cache rather than a live call. */
  readonly fromCache: boolean;
  /** Round-trip latency in ms, for the dev observability panel. */
  readonly latencyMs?: number;
  /** True when the value is demo/sample data and must be labelled as such in the UI. */
  readonly isDemoData: boolean;
}

/** The provider returned a value it considers exact. */
export interface ProviderOk<T> {
  readonly status: 'ok';
  readonly value: T;
  readonly confidence: Confidence;
  readonly meta: ProviderMeta;
}

/** The provider returned a usable value, but with caveats the user must see. */
export interface ProviderApproximate<T> {
  readonly status: 'approximate';
  readonly value: T;
  readonly confidence: Confidence;
  readonly warnings: readonly ProviderWarning[];
  readonly meta: ProviderMeta;
}

/**
 * The provider cannot answer, and the user can resolve it by typing the value.
 * The UI must present an input, not an error toast.
 */
export interface ProviderManualRequired {
  readonly status: 'manual_required';
  readonly reason: ProviderWarning;
  readonly meta: ProviderMeta;
}

/** A transient failure. The UI should offer retry and may queue for later. */
export interface ProviderRetryable {
  readonly status: 'retryable_error';
  readonly reason: ProviderWarning;
  /** Suggested delay before retrying, in ms. */
  readonly retryAfterMs?: number;
  readonly meta: ProviderMeta;
}

/** A permanent, structural refusal — retrying will not help. */
export interface ProviderUnsupported {
  readonly status: 'unsupported';
  readonly reason: ProviderWarning;
  readonly meta: ProviderMeta;
}

export type ProviderResult<T> =
  | ProviderOk<T>
  | ProviderApproximate<T>
  | ProviderManualRequired
  | ProviderRetryable
  | ProviderUnsupported;

/* ------------------------------------------------------------------ */
/* Constructors                                                        */
/* ------------------------------------------------------------------ */

export function ok<T>(value: T, confidence: Confidence, meta: ProviderMeta): ProviderOk<T> {
  return { status: 'ok', value, confidence, meta };
}

export function approximate<T>(
  value: T,
  confidence: Confidence,
  warnings: readonly ProviderWarning[],
  meta: ProviderMeta,
): ProviderApproximate<T> {
  return { status: 'approximate', value, confidence, warnings, meta };
}

export function manualRequired(
  reason: ProviderWarning,
  meta: ProviderMeta,
): ProviderManualRequired {
  return { status: 'manual_required', reason, meta };
}

export function retryable(
  reason: ProviderWarning,
  meta: ProviderMeta,
  retryAfterMs?: number,
): ProviderRetryable {
  return { status: 'retryable_error', reason, meta, retryAfterMs };
}

export function unsupported(reason: ProviderWarning, meta: ProviderMeta): ProviderUnsupported {
  return { status: 'unsupported', reason, meta };
}

/* ------------------------------------------------------------------ */
/* Narrowing helpers                                                   */
/* ------------------------------------------------------------------ */

/** True for the two variants that carry a usable value. */
export function hasValue<T>(
  result: ProviderResult<T>,
): result is ProviderOk<T> | ProviderApproximate<T> {
  return result.status === 'ok' || result.status === 'approximate';
}

/** Extracts the value, or `null` for the three value-less variants. */
export function valueOrNull<T>(result: ProviderResult<T>): T | null {
  return hasValue(result) ? result.value : null;
}

/** Warnings carried by a result. Non-approximate variants contribute their reason. */
export function warningsOf<T>(result: ProviderResult<T>): readonly ProviderWarning[] {
  switch (result.status) {
    case 'ok':
      return [];
    case 'approximate':
      return result.warnings;
    default:
      return [result.reason];
  }
}

export function confidenceOf<T>(result: ProviderResult<T>): Confidence {
  return hasValue(result) ? result.confidence : 0;
}

/** Builds a meta record with `retrievedAt` defaulted to now. */
export function meta(
  source: string,
  options: {
    fromCache?: boolean;
    isDemoData?: boolean;
    latencyMs?: number;
    retrievedAt?: string;
  } = {},
): ProviderMeta {
  return {
    source,
    retrievedAt: options.retrievedAt ?? new Date().toISOString(),
    fromCache: options.fromCache ?? false,
    isDemoData: options.isDemoData ?? false,
    latencyMs: options.latencyMs,
  };
}

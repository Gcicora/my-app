/**
 * Trip-duration arithmetic.
 *
 * The personal exemption depends on the exact elapsed time outside Canada, not
 * on how many calendar days the trip touched. Leaving Friday 19:00 and returning
 * Saturday 09:00 spans two calendar dates but is 14 hours — no exemption.
 * Everything here works in milliseconds and never truncates to days.
 */

export interface TripDuration {
  readonly departureAt: Date;
  readonly returnAt: Date;
  readonly totalMilliseconds: number;
  /** Exact elapsed hours, fractional. Do not round before comparing thresholds. */
  readonly totalHours: number;
  readonly wholeDays: number;
  readonly remainderHours: number;
  readonly remainderMinutes: number;
}

export class TimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeError';
  }
}

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

export function parseInstant(value: string | Date): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TimeError(`Invalid date-time: ${String(value)}`);
  }
  return date;
}

/**
 * Computes elapsed time between departure and return.
 * Throws when the return precedes departure — a negative trip is a data error,
 * not something to silently clamp to zero.
 */
export function computeTripDuration(
  departureAt: string | Date,
  returnAt: string | Date,
): TripDuration {
  const departure = parseInstant(departureAt);
  const ret = parseInstant(returnAt);
  const totalMilliseconds = ret.getTime() - departure.getTime();
  if (totalMilliseconds < 0) {
    throw new TimeError('Return time cannot be before departure time');
  }
  const totalHours = totalMilliseconds / HOUR_MS;
  const wholeDays = Math.floor(totalMilliseconds / DAY_MS);
  const remainderMs = totalMilliseconds - wholeDays * DAY_MS;
  const remainderHours = Math.floor(remainderMs / HOUR_MS);
  const remainderMinutes = Math.floor((remainderMs - remainderHours * HOUR_MS) / 60_000);
  return {
    departureAt: departure,
    returnAt: ret,
    totalMilliseconds,
    totalHours,
    wholeDays,
    remainderHours,
    remainderMinutes,
  };
}

/** Hours elapsed between two instants, fractional and exact. */
export function hoursBetween(from: string | Date, to: string | Date): number {
  return (parseInstant(to).getTime() - parseInstant(from).getTime()) / HOUR_MS;
}

/** Age of a timestamp in hours, relative to `now`. */
export function ageInHours(timestamp: string | Date, now: Date = new Date()): number {
  return (now.getTime() - parseInstant(timestamp).getTime()) / HOUR_MS;
}

/** Calendar date portion in UTC, as YYYY-MM-DD. Used for FX observation dates. */
export function toIsoDate(value: string | Date): string {
  return parseInstant(value).toISOString().slice(0, 10);
}

/** Weekend check on a YYYY-MM-DD string, used by the FX fallback logic. */
export function isWeekend(isoDate: string): boolean {
  const day = new Date(`${isoDate}T12:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

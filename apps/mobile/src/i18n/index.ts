/**
 * Localization.
 *
 * English and French, defaulting to the device language with an in-app
 * override. Canadian formats throughout: `en-CA` / `fr-CA` for dates and
 * numbers, and explicit `C$` / `US$` prefixes wherever both currencies appear
 * on the same screen — which is most of them, and is exactly where an
 * unqualified `$` would be dangerous.
 */

import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { getLocales } from 'expo-localization';
import en from './locales/en.json';
import fr from './locales/fr.json';

export type SupportedLanguage = 'en' | 'fr';
export type LanguagePreference = SupportedLanguage | 'system';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = ['en', 'fr'];

/** Resolves the device language, falling back to English. */
export function detectDeviceLanguage(): SupportedLanguage {
  try {
    const locales = getLocales();
    for (const locale of locales) {
      const code = locale.languageCode?.toLowerCase();
      if (code === 'fr') return 'fr';
      if (code === 'en') return 'en';
    }
  } catch {
    // getLocales can throw in a bare test environment.
  }
  return 'en';
}

export function resolveLanguage(preference: LanguagePreference): SupportedLanguage {
  return preference === 'system' ? detectDeviceLanguage() : preference;
}

let initialized = false;

export function initI18n(preference: LanguagePreference = 'system'): I18nInstance {
  if (!initialized) {
    void i18next.use(initReactI18next).init({
      resources: {
        en: { translation: en },
        fr: { translation: fr },
      },
      lng: resolveLanguage(preference),
      fallbackLng: 'en',
      // React already escapes; double-escaping would render entities literally.
      interpolation: { escapeValue: false },
      returnNull: false,
      compatibilityJSON: 'v4',
    });
    initialized = true;
  }
  return i18next;
}

export function changeLanguage(preference: LanguagePreference): void {
  void i18next.changeLanguage(resolveLanguage(preference));
}

/* ------------------------------------------------------------------ */
/* Canadian formatting                                                 */
/* ------------------------------------------------------------------ */

export function localeTag(language: SupportedLanguage): 'en-CA' | 'fr-CA' {
  return language === 'fr' ? 'fr-CA' : 'en-CA';
}

/**
 * Formats money with an unambiguous currency prefix.
 *
 * `C$` and `US$` rather than a bare `$`: BorderWorth shows both currencies side
 * by side constantly, and a shopper misreading US$79.99 as C$79.99 would draw
 * exactly the wrong conclusion.
 */
export function formatMoney(
  minor: number,
  currency: 'CAD' | 'USD',
  language: SupportedLanguage,
  options: { showSign?: boolean } = {},
): string {
  const locale = localeTag(language);
  const magnitude = Math.abs(minor) / 100;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(magnitude);

  const symbol = currency === 'CAD' ? 'C$' : 'US$';
  const sign = minor < 0 ? '−' : options.showSign && minor > 0 ? '+' : '';

  // fr-CA convention places the symbol after the amount, with a space.
  return language === 'fr' ? `${sign}${formatted} ${symbol}` : `${sign}${symbol}${formatted}`;
}

export function formatPercent(
  value: number | null,
  language: SupportedLanguage,
  fractionDigits = 1,
): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const formatted = new Intl.NumberFormat(localeTag(language), {
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  }).format(value);
  return language === 'fr' ? `${formatted} %` : `${formatted}%`;
}

export function formatRate(rate: number, language: SupportedLanguage): string {
  return new Intl.NumberFormat(localeTag(language), {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(rate);
}

export function formatDate(
  value: string | Date,
  language: SupportedLanguage,
  style: 'short' | 'medium' | 'long' = 'medium',
): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(localeTag(language), {
    dateStyle: style,
  }).format(date);
}

export function formatDateTime(
  value: string | Date,
  language: SupportedLanguage,
  timeFormat: '12h' | '24h' | 'system' = 'system',
): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(localeTag(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
    // fr-CA defaults to 24-hour, en-CA to 12-hour; an explicit user preference
    // overrides both.
    hour12: timeFormat === 'system' ? undefined : timeFormat === '12h',
  }).format(date);
}

/** Compact duration, e.g. "1 d 6 h 30 min". */
export function formatDuration(
  days: number,
  hours: number,
  minutes: number,
  language: SupportedLanguage,
): string {
  const parts: string[] = [];
  if (days > 0) parts.push(language === 'fr' ? `${days} j` : `${days}d`);
  if (hours > 0 || days > 0) parts.push(language === 'fr' ? `${hours} h` : `${hours}h`);
  parts.push(language === 'fr' ? `${minutes} min` : `${minutes}m`);
  return parts.join(' ');
}

export { i18next };

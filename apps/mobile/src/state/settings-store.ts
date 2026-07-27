/**
 * Settings store.
 *
 * Hydrates from AsyncStorage on launch. Until hydration completes the store
 * serves defaults, so the first render is never blocked — important because the
 * Scan screen is the launch screen and must be usable immediately.
 */

import { create } from 'zustand';
import {
  DEFAULT_FEATURES,
  DEFAULT_FX,
  DEFAULT_TRIP,
  DEFAULT_VERDICT_THRESHOLDS,
} from '@borderworth/config';
import { type AppSettingsData, appSettingsSchema, safeParse } from '@borderworth/shared';
import {
  SECURE_KEYS,
  STORAGE_KEYS,
  deleteAllLocalData,
  readJson,
  readSecure,
  writeJson,
  writeSecure,
  deleteSecure,
} from './persistence';
import { changeLanguage, resolveLanguage, type SupportedLanguage } from '@/i18n';

export const DEFAULT_SETTINGS: AppSettingsData = {
  language: 'system',
  themePreference: 'system',
  timeFormat: 'system',
  provinceCode: DEFAULT_TRIP.provinceCode,
  defaultUsStateCode: DEFAULT_TRIP.defaultUsStateCode,
  cardMarkupPercent: DEFAULT_FX.cardMarkupPercent,
  minSavingsCadMinor: DEFAULT_VERDICT_THRESHOLDS.minSavingsCadMinor,
  minSavingsPercent: DEFAULT_VERDICT_THRESHOLDS.minSavingsPercent,
  demoMode: DEFAULT_FEATURES.demoMode,
  analyticsEnabled: DEFAULT_FEATURES.analyticsEnabled,
  manualExchangeRateNano: null,
  reducedMotion: false,
};

interface SettingsState {
  settings: AppSettingsData;
  hydrated: boolean;
  /** Effective language after resolving `system`. */
  language: SupportedLanguage;
  hydrate: () => Promise<void>;
  update: (patch: Partial<AppSettingsData>) => void;
  setManualExchangeRate: (rateNano: number | null) => Promise<void>;
  resetAll: () => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  hydrated: false,
  language: resolveLanguage(DEFAULT_SETTINGS.language),

  async hydrate() {
    const stored = await readJson<unknown>(STORAGE_KEYS.settings);
    let settings = DEFAULT_SETTINGS;

    if (stored) {
      // Merge over defaults before validating, so a settings file written by an
      // older version that lacks newer fields still parses instead of being
      // discarded wholesale.
      const parsed = safeParse(appSettingsSchema, {
        ...DEFAULT_SETTINGS,
        ...(stored as object),
      });
      if (parsed.ok) settings = parsed.value;
    }

    // The manual FX rate lives in SecureStore, separately from the rest.
    const secureRate = await readSecure(SECURE_KEYS.manualFxRate);
    if (secureRate) {
      const rateNano = Number(secureRate);
      if (Number.isFinite(rateNano) && rateNano > 0) {
        settings = { ...settings, manualExchangeRateNano: rateNano };
      }
    }

    const language = resolveLanguage(settings.language);
    changeLanguage(settings.language);
    set({ settings, hydrated: true, language });
  },

  update(patch) {
    const next = { ...get().settings, ...patch };
    const language = resolveLanguage(next.language);
    if (patch.language !== undefined) changeLanguage(next.language);
    set({ settings: next, language });
    // The manual rate is persisted only through setManualExchangeRate, so it is
    // stripped from the AsyncStorage copy to keep it in SecureStore alone.
    void writeJson(STORAGE_KEYS.settings, { ...next, manualExchangeRateNano: null });
  },

  async setManualExchangeRate(rateNano) {
    set((state) => ({
      settings: { ...state.settings, manualExchangeRateNano: rateNano },
    }));
    if (rateNano === null) {
      await deleteSecure(SECURE_KEYS.manualFxRate);
    } else {
      await writeSecure(SECURE_KEYS.manualFxRate, String(rateNano));
    }
  },

  async resetAll() {
    await deleteAllLocalData();
    changeLanguage(DEFAULT_SETTINGS.language);
    set({
      settings: DEFAULT_SETTINGS,
      language: resolveLanguage(DEFAULT_SETTINGS.language),
      hydrated: true,
    });
  },
}));

/** Verdict thresholds derived from the user's settings. */
export function useVerdictThresholds() {
  const settings = useSettingsStore((state) => state.settings);
  return {
    minSavingsCadMinor: settings.minSavingsCadMinor,
    minSavingsPercent: settings.minSavingsPercent,
    minConfidenceForBuy: DEFAULT_VERDICT_THRESHOLDS.minConfidenceForBuy,
    uncertaintyBandFraction: DEFAULT_VERDICT_THRESHOLDS.uncertaintyBandFraction,
  };
}

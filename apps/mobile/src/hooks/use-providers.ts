/**
 * Provider registry wiring.
 *
 * Builds the registry from live app state — demo mode, connectivity, the user's
 * manual overrides — and memoises it. This is the only place the app decides
 * which implementation of anything it is talking to.
 */

import { useMemo } from 'react';
import Constants from 'expo-constants';
import { createProviderRegistry, type ProviderRegistry } from '@borderworth/providers';
import type { UsStateCode } from '@borderworth/shared';
import { useSettingsStore } from '@/state/settings-store';
import { useTripStore } from '@/state/trip-store';
import { useConnectivity } from './use-connectivity';

/** Reads the public Supabase config. These are publishable values, not secrets. */
function readSupabaseConfig(): { url: string | null; anonKey: string | null } {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const url =
    process.env.EXPO_PUBLIC_SUPABASE_URL ??
    (typeof extra?.supabaseUrl === 'string' ? extra.supabaseUrl : null);
  const anonKey =
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
    (typeof extra?.supabaseAnonKey === 'string' ? extra.supabaseAnonKey : null);
  return { url: url ?? null, anonKey: anonKey ?? null };
}

export function useProviders(): ProviderRegistry {
  const settings = useSettingsStore((state) => state.settings);
  const fxSnapshot = useTripStore((state) => state.fxSnapshot);
  const setFxSnapshot = useTripStore((state) => state.setFxSnapshot);
  const { isOnline } = useConnectivity();

  return useMemo(() => {
    const { url, anonKey } = readSupabaseConfig();
    const functionsBaseUrl = url ? `${url}/functions/v1` : null;

    return createProviderRegistry({
      demoMode: settings.demoMode,
      isOnline,
      functionsBaseUrl,
      getAuthHeader: anonKey
        ? async () => ({ authorization: `Bearer ${anonKey}`, apikey: anonKey })
        : undefined,

      // A manual rate the user typed always wins over any lookup.
      readManualExchangeRate: () =>
        settings.manualExchangeRateNano === null
          ? null
          : {
              usdCadRate: settings.manualExchangeRateNano / 1_000_000_000,
              enteredAt: new Date().toISOString(),
            },

      readCachedExchangeRate: () => fxSnapshot,
      writeExchangeRateCache: setFxSnapshot,

      // Per-item tax overrides are applied at the call site rather than here,
      // because they belong to a specific basket item, not to global settings.
      readManualTaxRate: (_state: UsStateCode, _zip: string | null) => null,

      // Likewise: the manual Canadian price lives on the basket item.
      readManualCanadianPrice: () => null,
    });
  }, [settings.demoMode, settings.manualExchangeRateNano, isOnline, fxSnapshot, setFxSnapshot]);
}

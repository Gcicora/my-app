/**
 * Connectivity state.
 *
 * Used to pick providers (offline → skip network lookups entirely) and to show
 * the offline banner. Deliberately optimistic on error: if we cannot determine
 * connectivity we assume online, because a wrong "offline" would needlessly
 * disable working features, whereas a wrong "online" just produces a normal
 * retryable provider failure.
 */

import { useEffect, useState } from 'react';
import * as Network from 'expo-network';

export interface Connectivity {
  readonly isOnline: boolean;
  readonly isChecking: boolean;
}

export function useConnectivity(): Connectivity {
  const [isOnline, setIsOnline] = useState(true);
  const [isChecking, setIsChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function check(): Promise<void> {
      try {
        const state = await Network.getNetworkStateAsync();
        if (cancelled) return;
        // `isInternetReachable` is undefined on some platforms; fall back to
        // `isConnected`, and to optimistic true if neither is reported.
        const reachable = state.isInternetReachable ?? state.isConnected ?? true;
        setIsOnline(reachable);
      } catch {
        if (!cancelled) setIsOnline(true);
      } finally {
        if (!cancelled) setIsChecking(false);
      }
    }

    void check();

    const subscription = Network.addNetworkStateListener((state) => {
      if (cancelled) return;
      setIsOnline(state.isInternetReachable ?? state.isConnected ?? true);
    });

    return () => {
      cancelled = true;
      subscription?.remove?.();
    };
  }, []);

  return { isOnline, isChecking };
}

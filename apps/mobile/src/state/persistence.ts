/**
 * Local persistence.
 *
 * Two stores with different security properties:
 *  - AsyncStorage for trips, scans and settings. Not secret, potentially large.
 *  - SecureStore for anything sensitive. Today that is only the manual exchange
 *    rate and the analytics opt-in — BorderWorth deliberately has no credentials
 *    to store, because it needs no account.
 *
 * Everything is namespaced under `BRAND.storageNamespace` so `deleteAllLocalData`
 * can remove every trace with one call, which is what Settings → "Delete all
 * local data" invokes.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { BRAND } from '@borderworth/config';

const PREFIX = BRAND.storageNamespace;

export const STORAGE_KEYS = {
  settings: `${PREFIX}.settings`,
  trips: `${PREFIX}.trips`,
  activeTripId: `${PREFIX}.activeTripId`,
  history: `${PREFIX}.history`,
  fxSnapshot: `${PREFIX}.fxSnapshot`,
  barcodeCache: `${PREFIX}.barcodeCache`,
  pendingQueue: `${PREFIX}.pendingQueue`,
} as const;

export const SECURE_KEYS = {
  manualFxRate: `${PREFIX.replace(/\./g, '_')}_manualFxRate`,
} as const;

/* ------------------------------------------------------------------ */
/* AsyncStorage                                                        */
/* ------------------------------------------------------------------ */

export async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    // Corrupt or unreadable state must not crash the app on launch. The caller
    // falls back to defaults, which is always a usable state.
    return null;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A failed write is not worth interrupting the user mid-aisle. The in-memory
    // store still holds the value for this session.
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

/* ------------------------------------------------------------------ */
/* SecureStore                                                         */
/* ------------------------------------------------------------------ */

/** SecureStore has no web implementation; fall back to AsyncStorage there. */
const secureAvailable = Platform.OS !== 'web';

export async function readSecure(key: string): Promise<string | null> {
  try {
    return secureAvailable
      ? await SecureStore.getItemAsync(key)
      : await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

export async function writeSecure(key: string, value: string): Promise<void> {
  try {
    if (secureAvailable) await SecureStore.setItemAsync(key, value);
    else await AsyncStorage.setItem(key, value);
  } catch {
    // Ignore.
  }
}

export async function deleteSecure(key: string): Promise<void> {
  try {
    if (secureAvailable) await SecureStore.deleteItemAsync(key);
    else await AsyncStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

/* ------------------------------------------------------------------ */
/* Erasure                                                             */
/* ------------------------------------------------------------------ */

/**
 * Removes every piece of BorderWorth data on the device.
 *
 * Enumerates the namespace prefix rather than the known-keys list, so data
 * written by an older version is removed too. This is what makes the privacy
 * promise in Settings actually true.
 */
export async function deleteAllLocalData(): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const ours = allKeys.filter((key) => key.startsWith(PREFIX));
    await Promise.all(ours.map((key) => AsyncStorage.removeItem(key)));
  } catch {
    // Fall back to removing the keys we know about.
    await Promise.all(Object.values(STORAGE_KEYS).map(removeKey));
  }
  await Promise.all(Object.values(SECURE_KEYS).map(deleteSecure));
}

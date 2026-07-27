/**
 * Trip and basket store.
 *
 * The single source of truth for the trip basket. Every mutation persists
 * immediately and triggers a full recalculation on the next render — the
 * exemption is recomputed from the entire basket after every change, never
 * incrementally patched, because the C$200 cliff makes incremental updates
 * wrong in exactly the case that matters most.
 */

import { create } from 'zustand';
import {
  type BasketItemData,
  type ExchangeRateSnapshotData,
  type ProvinceCode,
  type ScanRecordData,
  type TripData,
  newId,
} from '@borderworth/shared';
import { CURRENT_RULE_VERSION_ID } from '@borderworth/calculation-engine';
import { DEFAULT_FX } from '@borderworth/config';
import { STORAGE_KEYS, readJson, writeJson } from './persistence';

interface TripState {
  trips: TripData[];
  items: BasketItemData[];
  history: ScanRecordData[];
  activeTripId: string | null;
  fxSnapshot: ExchangeRateSnapshotData | null;
  hydrated: boolean;

  hydrate: () => Promise<void>;

  createTrip: (input: {
    name: string;
    departureAt: string;
    returnAt: string | null;
    provinceCode: ProvinceCode;
    usStateCodes: string[];
    travellerNames: string[];
    cardMarkupPercent: number;
  }) => string;
  updateTrip: (tripId: string, patch: Partial<TripData>) => void;
  deleteTrip: (tripId: string) => void;
  setActiveTrip: (tripId: string | null) => void;

  addTraveller: (tripId: string, displayName: string, kind: 'adult' | 'dependent') => void;
  removeTraveller: (tripId: string, travellerId: string) => void;

  addItem: (
    item: Omit<BasketItemData, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>,
  ) => string;
  updateItem: (itemId: string, patch: Partial<BasketItemData>) => void;
  removeItem: (itemId: string) => void;

  addHistoryEntry: (entry: Omit<ScanRecordData, 'id' | 'createdAt'>) => void;
  clearHistory: () => void;

  setFxSnapshot: (snapshot: ExchangeRateSnapshotData) => void;
  reset: () => void;
}

const MAX_HISTORY_ENTRIES = 100;

function nowIso(): string {
  return new Date().toISOString();
}

export const useTripStore = create<TripState>((set, get) => ({
  trips: [],
  items: [],
  history: [],
  activeTripId: null,
  fxSnapshot: null,
  hydrated: false,

  async hydrate() {
    const [trips, items, history, activeTripId, fxSnapshot] = await Promise.all([
      readJson<TripData[]>(STORAGE_KEYS.trips),
      readJson<BasketItemData[]>(`${STORAGE_KEYS.trips}.items`),
      readJson<ScanRecordData[]>(STORAGE_KEYS.history),
      readJson<string | null>(STORAGE_KEYS.activeTripId),
      readJson<ExchangeRateSnapshotData>(STORAGE_KEYS.fxSnapshot),
    ]);

    set({
      trips: trips ?? [],
      items: items ?? [],
      history: history ?? [],
      activeTripId: activeTripId ?? null,
      fxSnapshot: fxSnapshot ?? null,
      hydrated: true,
    });
  },

  createTrip(input) {
    const id = newId();
    const timestamp = nowIso();
    const trip: TripData = {
      id,
      name: input.name,
      departureAt: input.departureAt,
      returnAt: input.returnAt,
      provinceCode: input.provinceCode,
      usStateCodes: input.usStateCodes as TripData['usStateCodes'],
      travellers: input.travellerNames.map((displayName) => ({
        id: newId(),
        displayName,
        kind: 'adult' as const,
      })),
      cardMarkupPercent: input.cardMarkupPercent || DEFAULT_FX.cardMarkupPercent,
      exchangeRateSnapshot: get().fxSnapshot,
      ruleVersionId: CURRENT_RULE_VERSION_ID,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };
    const trips = [...get().trips, trip];
    set({ trips, activeTripId: id });
    void writeJson(STORAGE_KEYS.trips, trips);
    void writeJson(STORAGE_KEYS.activeTripId, id);
    return id;
  },

  updateTrip(tripId, patch) {
    const trips = get().trips.map((trip) =>
      trip.id === tripId ? { ...trip, ...patch, updatedAt: nowIso() } : trip,
    );
    set({ trips });
    void writeJson(STORAGE_KEYS.trips, trips);
  },

  deleteTrip(tripId) {
    // Hard delete on device: the user asked for it gone, and there is no server
    // copy to reconcile with. `deletedAt` exists in the schema for the future
    // sync case, not for this path.
    const trips = get().trips.filter((trip) => trip.id !== tripId);
    const items = get().items.filter((item) => item.tripId !== tripId);
    const activeTripId = get().activeTripId === tripId ? null : get().activeTripId;
    set({ trips, items, activeTripId });
    void writeJson(STORAGE_KEYS.trips, trips);
    void writeJson(`${STORAGE_KEYS.trips}.items`, items);
    void writeJson(STORAGE_KEYS.activeTripId, activeTripId);
  },

  setActiveTrip(tripId) {
    set({ activeTripId: tripId });
    void writeJson(STORAGE_KEYS.activeTripId, tripId);
  },

  addTraveller(tripId, displayName, kind) {
    const trips = get().trips.map((trip) =>
      trip.id === tripId
        ? {
            ...trip,
            travellers: [...trip.travellers, { id: newId(), displayName, kind }],
            updatedAt: nowIso(),
          }
        : trip,
    );
    set({ trips });
    void writeJson(STORAGE_KEYS.trips, trips);
  },

  removeTraveller(tripId, travellerId) {
    const trip = get().trips.find((t) => t.id === tripId);
    // A trip must always keep at least one traveller, and items assigned to the
    // removed traveller would otherwise be orphaned.
    if (!trip || trip.travellers.length <= 1) return;

    const remaining = trip.travellers.filter((t) => t.id !== travellerId);
    const fallbackId = remaining[0].id;

    const trips = get().trips.map((t) =>
      t.id === tripId ? { ...t, travellers: remaining, updatedAt: nowIso() } : t,
    );
    // Reassign rather than delete: losing a purchase because a traveller was
    // removed would silently change the trip total.
    const items = get().items.map((item) =>
      item.travellerId === travellerId
        ? { ...item, travellerId: fallbackId, updatedAt: nowIso() }
        : item,
    );

    set({ trips, items });
    void writeJson(STORAGE_KEYS.trips, trips);
    void writeJson(`${STORAGE_KEYS.trips}.items`, items);
  },

  addItem(input) {
    const id = newId();
    const timestamp = nowIso();
    const item: BasketItemData = {
      ...input,
      id,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };
    const items = [...get().items, item];
    set({ items });
    void writeJson(`${STORAGE_KEYS.trips}.items`, items);
    return id;
  },

  updateItem(itemId, patch) {
    const items = get().items.map((item) =>
      item.id === itemId ? { ...item, ...patch, updatedAt: nowIso() } : item,
    );
    set({ items });
    void writeJson(`${STORAGE_KEYS.trips}.items`, items);
  },

  removeItem(itemId) {
    const items = get().items.filter((item) => item.id !== itemId);
    set({ items });
    void writeJson(`${STORAGE_KEYS.trips}.items`, items);
  },

  addHistoryEntry(entry) {
    const record: ScanRecordData = { ...entry, id: newId(), createdAt: nowIso() };
    const history = [record, ...get().history].slice(0, MAX_HISTORY_ENTRIES);
    set({ history });
    void writeJson(STORAGE_KEYS.history, history);
  },

  clearHistory() {
    set({ history: [] });
    void writeJson(STORAGE_KEYS.history, []);
  },

  setFxSnapshot(snapshot) {
    set({ fxSnapshot: snapshot });
    void writeJson(STORAGE_KEYS.fxSnapshot, snapshot);
  },

  reset() {
    set({ trips: [], items: [], history: [], activeTripId: null, fxSnapshot: null });
  },
}));

/* ------------------------------------------------------------------ */
/* Selectors                                                           */
/* ------------------------------------------------------------------ */

export function useActiveTrip(): TripData | null {
  const trips = useTripStore((state) => state.trips);
  const activeTripId = useTripStore((state) => state.activeTripId);
  return trips.find((trip) => trip.id === activeTripId && trip.deletedAt === null) ?? null;
}

export function useActiveTripItems(): BasketItemData[] {
  const items = useTripStore((state) => state.items);
  const activeTripId = useTripStore((state) => state.activeTripId);
  return items.filter((item) => item.tripId === activeTripId && item.deletedAt === null);
}

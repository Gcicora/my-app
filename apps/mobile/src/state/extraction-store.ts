/**
 * Transient store for a pending vision extraction.
 *
 * Deliberately in-memory only and never persisted: an extraction is an
 * unconfirmed proposal, and writing it to disk would risk it being treated as
 * fact later. It lives exactly as long as the trip from the photo screen to the
 * confirmation screen.
 */

import { create } from 'zustand';
import type { ReceiptExtraction, VisionExtraction } from '@borderworth/shared';

interface ExtractionState {
  extraction: VisionExtraction | null;
  receipt: ReceiptExtraction | null;
  isDemoData: boolean;
  setExtraction: (extraction: VisionExtraction, isDemoData: boolean) => void;
  setReceipt: (receipt: ReceiptExtraction, isDemoData: boolean) => void;
  clear: () => void;
}

export const useExtractionStore = create<ExtractionState>((set) => ({
  extraction: null,
  receipt: null,
  isDemoData: false,
  setExtraction: (extraction, isDemoData) => set({ extraction, isDemoData }),
  setReceipt: (receipt, isDemoData) => set({ receipt, isDemoData }),
  clear: () => set({ extraction: null, receipt: null, isDemoData: false }),
}));

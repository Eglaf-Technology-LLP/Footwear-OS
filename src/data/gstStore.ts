import type { Place } from './einvoice';
import { createModuleStore } from './moduleStore';

interface GstState {
  /** Address, town and PIN as the e-invoice needs them, by party id ("shop" for our own). */
  places: Record<string, Place>;
  savePlace: (id: string, place: Place) => void;
}

export const useGst = createModuleStore<GstState>('gst', (set) => ({
  places: {},
  savePlace: (id, place) => set((s) => ({ places: { ...s.places, [id]: place } })),
}));

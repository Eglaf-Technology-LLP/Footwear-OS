import { createContext, useContext } from 'react';
import type { PublicDesign, TrackedOrder, WebCartLine } from '../../data/online';
import type { PlaceInput } from '../../data/onlineStore';
import type { Paise } from '../../domain/money';
import { go } from '../../lib/router';

export interface Bag {
  cart: WebCartLine[];
  /** The last order of this phone. */
  last: { no: string; mobile: string } | null;
}

/** Where the catalog reads and orders: the demo in this browser, or the live shop of the link. */
export interface CatalogSource {
  /** Kept in every address of the catalog: which shop it is. */
  shop: string | null;
  name: string;
  phone: string;
  footer: string;
  config: { takingOrders: boolean; delivery: boolean; deliveryNote: string };
  designs: readonly PublicDesign[];
  bag: Bag;
  setBag: (patch: Partial<Bag>) => void;
  total: Paise;
  order: (input: PlaceInput) => Promise<{ no: string } | { cart: WebCartLine[]; problems: string[] }>;
  track: (no: string, mobile: string) => Promise<TrackedOrder | null>;
  cancel: (no: string, mobile: string) => Promise<void>;
  /** Changes when an order that is open on the screen should be read again. */
  version: unknown;
}

export const Source = createContext<CatalogSource | null>(null);
export function useSource(): CatalogSource {
  const s = useContext(Source);
  if (!s) throw new Error('The catalog has no shop');
  return s;
}

/** Opens a page of the catalog: '', 'view=bag', 'item=...'. */
export function useOpen(): (query?: string) => void {
  const { shop } = useSource();
  return (query = '') => {
    const all = [shop ? `shop=${shop}` : '', query].filter(Boolean).join('&');
    go(`catalog${all ? `?${all}` : ''}`);
  };
}

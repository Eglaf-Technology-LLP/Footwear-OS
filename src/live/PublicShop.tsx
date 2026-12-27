import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { PublicDesign, TrackedOrder, WebCartLine } from '../data/online';
import type { PlaceInput } from '../data/onlineStore';
import { CatalogView, useNow } from '../features/online/CatalogPage';
import type { Bag, CatalogSource } from '../features/online/catalogSource';
import { useRouteParam } from '../lib/router';
import { uid } from '../lib/util';
import { ServerError, supabaseApi, visitorClient, type Api } from './api';

/* The catalog a customer opens from the shop's link: no login, no PIN, and nothing of the shop's own data. */

interface Shop {
  name: string;
  phone: string | null;
  takingOrders: boolean;
  delivery: boolean;
  deliveryNote: string;
  stores: { name: string; address: string | null }[];
  designs: PublicDesign[];
}
type Kept = Bag & {
  /** An order whose answer has not come: pressing again sends it with the same id, so it is placed once. */
  trying?: { input: string; id: string };
};
const EMPTY: Kept = { cart: [], last: null };

/** One bag for each shop, only on this phone. */
const useBags = create<{ shops: Record<string, Kept> }>()(persist(() => ({ shops: {} }), { name: 'foslive-webbag', version: 1 }));
const change = (shop: string, patch: Partial<Kept>) => useBags.setState((s) => ({ shops: { ...s.shops, [shop]: { ...EMPTY, ...s.shops[shop], ...patch } } }));

let api: Api | null = null;
const visitor = (): Api => (api ??= supabaseApi(visitorClient()));

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const STALE_MS = 60_000;

function said(e: unknown, fallback: string): Error {
  if (e instanceof ServerError && e.refused) return new Error(e.message);
  return new Error(fallback);
}

export function PublicShop() {
  const shop = useRouteParam('shop') ?? '';
  return ID.test(shop) ? <OpenShop key={shop} shop={shop} /> : <Message>This link is not complete. Please ask the shop to send it again.</Message>;
}

const Message = ({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) => (
  <div className="mx-auto max-w-md p-10 text-center text-stone-600">
    <p>{children}</p>
    {onRetry ? <button type="button" onClick={onRetry} className="mt-4 rounded-xl bg-rose-900 px-4 py-2 font-medium text-white">Try again</button> : null}
  </div>
);

function OpenShop({ shop }: { shop: string }) {
  const [data, setData] = useState<Shop | null>(null);
  const [failed, setFailed] = useState('');
  const readAt = useRef(0);
  const now = useNow();
  const bag = useBags((s) => s.shops[shop]) ?? EMPTY;

  const read = useCallback(async () => {
    try {
      const answer = await visitor().call<Shop | null>('online_catalog', { p_business: shop });
      readAt.current = Date.now();
      setFailed(answer ? '' : 'This shop is not here. Please ask for the link again.');
      if (answer) setData(answer);
    } catch (e) {
      setFailed(e instanceof ServerError && e.refused ? 'The online catalog is not open yet.' : 'No internet. The catalog opens when it is back.');
    }
  }, [shop]);
  useEffect(() => {
    void read();
    const again = () => {
      if (!document.hidden && Date.now() - readAt.current > STALE_MS) void read();
    };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('online', again);
    };
  }, [read]);

  const source = useMemo((): CatalogSource | null => {
    if (!data) return null;
    const prices = new Map(data.designs.flatMap((d) => d.sizes.filter((s) => s.stores.length > 0).map((s) => [s.variantId, s.price] as const)));
    return {
      shop, name: data.name, phone: data.phone ?? '', config: data, designs: data.designs, bag, version: now,
      footer: [...data.stores.map((s) => [s.name, s.address].filter(Boolean).join(', ')), data.phone].filter(Boolean).join(' · '),
      setBag: (patch) => change(shop, patch),
      // The bill is rounded to whole rupees.
      total: Math.round(bag.cart.reduce((a, c) => a + (prices.get(c.variantId) ?? 0) * c.qty, 0) / 100) * 100,
      order: async (input: PlaceInput) => {
        const p = {
          business_id: shop, name: input.name, mobile: input.mobile, method: input.method, address: input.address, note: input.note, consent: input.consent,
          lines: input.cart.map((c) => ({ variant_id: c.variantId, qty: c.qty, seen: c.seen })),
        };
        const typed = JSON.stringify(p);
        const before = useBags.getState().shops[shop]?.trying;
        const id = before?.input === typed ? before.id : uid();
        change(shop, { trying: { input: typed, id } });
        let answer: { no: string } | { cart: { variant_id: string; qty: number; seen: number }[]; problems: string[] };
        try {
          answer = await visitor().call('place_online_order', { p: { ...p, id } });
        } catch (e) {
          throw said(e, 'The answer did not arrive. Press again when the internet is back: it is ordered only once.');
        }
        change(shop, { trying: undefined });
        void read(); // stock and prices have moved
        if ('no' in answer) return answer;
        return { problems: answer.problems, cart: answer.cart.map((c): WebCartLine => ({ variantId: c.variant_id, qty: c.qty, seen: c.seen })) };
      },
      track: async (no, mobile) => {
        try {
          const o = await visitor().call<(Omit<TrackedOrder, 'holdUntil' | 'reason'> & { holdUntil: string | null; reason: string | null }) | null>('track_online_order', { p_business: shop, p_no: no, p_mobile: mobile });
          if (!o) return null;
          const { holdUntil, reason, ...rest } = o;
          return { ...rest, ...(holdUntil ? { holdUntil } : {}), ...(reason ? { reason } : {}) };
        } catch (e) {
          throw said(e, 'No internet. Try again when it is back.');
        }
      },
      cancel: async (no, mobile) => {
        try {
          await visitor().call('cancel_own_online_order', { p_business: shop, p_no: no, p_mobile: mobile });
        } catch (e) {
          throw said(e, 'The answer did not arrive. Look at the order again before you press once more.');
        }
      },
    };
  }, [data, bag, now, shop, read]);

  if (source) return <CatalogView source={source} />;
  return failed ? <Message onRetry={() => void read()}>{failed}</Message> : <p role="status" className="p-10 text-center text-stone-600">Opening the shop…</p>;
}

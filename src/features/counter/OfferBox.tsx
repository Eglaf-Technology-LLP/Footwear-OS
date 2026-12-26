import { BadgePercent } from 'lucide-react';
import { Button } from '../../components/ui';
import { computeCart, type Lookups } from '../../data/cart';
import { useOffers } from '../../data/offerStore';
import { localDay } from '../../data/purchase';
import { useCounter } from '../../data/store';
import type { CartLine, Settings } from '../../data/types';
import { formatINR, type Paise } from '../../domain/money';
import { offerDiscount } from '../../domain/offers';

/** The best running offer for this bill, one tap to apply. */
export function OfferBox({ lines, lookups, settings, current }: { lines: CartLine[]; lookups: Lookups; settings: Settings; current: Paise }) {
  const offers = useOffers((s) => s.offers);
  const applied = useCounter((s) => s.offerName);
  const applyOffer = useCounter((s) => s.applyOffer);
  if (lines.length === 0 || offers.length === 0) return null;
  const pairs = lines.map((l) => ({
    category: lookups.designs.get(lookups.variants.get(l.variantId)?.designId ?? '')?.category ?? '',
    qty: l.qty, listPrice: l.listPrice, unitPrice: l.unitPrice,
  }));
  const best = offers
    .map((o) => ({ offer: o, off: offerDiscount(o, pairs, localDay()) }))
    .filter((x) => x.off > 0)
    .sort((a, b) => b.off - a.off)
    .map((x) => ({ ...x, tooLow: !x.offer.belowFloor && computeCart(lines, lookups, settings, x.off).linesBelowFloor.length > 0 }));
  const usable = best.find((b) => !b.tooLow);
  if (applied) return <p className="text-xs font-semibold text-emerald-700">{applied} applied: {formatINR(current)} off</p>;
  if (!usable) {
    return best[0] ? <p className="text-xs text-amber-800">{best[0].offer.name} cannot be used: a pair would go below its floor price.</p> : null;
  }
  const { offer, off } = usable;
  const list = pairs.reduce((a, p) => a + p.listPrice * p.qty, 0);
  return (
    <Button className="w-full py-1.5 text-xs" onClick={() => applyOffer(offer.name, off, Math.round((off * 10_000) / list) / 100, offer.createdBy)}>
      <BadgePercent size={15} /> {offer.name}: {formatINR(off)} off
    </Button>
  );
}

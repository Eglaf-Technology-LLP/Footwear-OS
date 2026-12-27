import { BadgePercent } from 'lucide-react';
import { Button } from '../../components/ui';
import { computeCart, type Lookups } from '../../data/cart';
import { codeOf, useCounterWork } from '../../data/counterWork';
import { useOffers } from '../../data/offerStore';
import { localDay } from '../../data/purchase';
import { useCounter } from '../../data/store';
import type { CartLine, Settings } from '../../data/types';
import { formatINR, type Paise } from '../../domain/money';
import { comboNeeds, offerDiscount } from '../../domain/offers';

/** The best running offer for this bill, one tap to apply. */
export function OfferBox({ lines, lookups, settings, current }: { lines: CartLine[]; lookups: Lookups; settings: Settings; current: Paise }) {
  const all = useOffers((s) => s.offers);
  const codes = useCounterWork((s) => s.codes);
  const typed = useCounter((s) => s.creditNoteNo).trim().toUpperCase();
  // An offer with a coupon code is given only to a customer who says it, and then it goes first.
  const coupon = typed ? all.find((o) => codeOf(o, codes) === typed) : undefined;
  const offers = coupon ? [coupon] : all.filter((o) => !codeOf(o, codes));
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
    if (coupon && !best[0]) return <p className="text-xs text-amber-800">{coupon.name} gives nothing on this bill.</p>;
    const near = offers.map((o) => ({ o, needs: comboNeeds(o, pairs, localDay()) })).find((x) => x.needs);
    if (!best[0] && near) {
      const { o, needs } = near;
      return <p className="rounded-lg bg-sky-50 p-2 text-xs font-medium text-sky-950 ring-1 ring-sky-200">{'pairs' in needs! ? `${needs.pairs} more pair(s) for the offer ${o.name}` : `For the offer ${o.name} add: ${needs!.kinds.join(', ')}`} ({formatINR(o.amount, true)})</p>;
    }
    return best[0] ? <p className="text-xs text-amber-800">{best[0].offer.name} cannot be used: a pair would go below its floor price.</p> : null;
  }
  const { offer, off } = usable;
  const list = pairs.reduce((a, p) => a + p.listPrice * p.qty, 0);
  return (
    <Button className="w-full py-1.5 text-xs" onClick={() => {
      applyOffer(offer.name, off, Math.round((off * 10_000) / list) / 100, offer.createdBy);
      if (coupon) useCounter.getState().setCreditNoteNo('');
    }}>
      <BadgePercent size={15} /> {offer.name}: {formatINR(off)} off
    </Button>
  );
}

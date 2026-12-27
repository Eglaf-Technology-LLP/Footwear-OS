import { useMemo, useState } from 'react';
import { PadInput } from '../../components/PadInput';
import { Button, Modal } from '../../components/ui';
import { formatINR, rupees } from '../../domain/money';
import { pickRate, type PriceMode, type TaxRule } from '../../domain/gst';
import { decidePrice } from '../../domain/pricing';
import { encodePriceCode } from '../../domain/priceCode';
import { policyOf } from '../../data/selectors';
import type { CartLine, Design, Staff, Variant } from '../../data/types';

/**
 * Tap the price, type the final amount; the percent, the approval needed and the GST slab are
 * worked out as you type. Staff see the floor price only as the secret code. Nothing is approved
 * here: a price that needs approval is sent to the owner's or a manager's phone.
 */
export function PriceEditor({
  line,
  design,
  variant,
  salesperson,
  showMoney,
  codeWord,
  taxRule,
  priceMode,
  onConfirm,
  onClose,
}: {
  line: CartLine;
  design: Design | undefined;
  variant: Variant | undefined;
  salesperson: Staff;
  /** The owner sees the floor price and cost in rupees; staff see the code. */
  showMoney: boolean;
  codeWord: string;
  taxRule: TaxRule;
  priceMode: PriceMode;
  onConfirm: (price: number) => string | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState(String(line.unitPrice / 100));
  const [error, setError] = useState<string | null>(null);
  const price = rupees(Number(value) || 0);

  const preview = useMemo(() => {
    const d = decidePrice(
      { listPrice: line.listPrice, mrp: line.mrp, floorPrice: line.floorPrice, finalPrice: price },
      policyOf(salesperson),
    );
    if (d.status === 'blocked') {
      return {
        tone: 'bad' as const,
        blocked: true,
        text: d.reason === 'above_mrp' ? 'Above MRP: not allowed' : 'Enter a valid price',
      };
    }
    const pct = `${d.discountPercent}% off`;
    if (d.status === 'ok') {
      return {
        tone: 'good' as const,
        blocked: false,
        text: `${pct} — within ${salesperson.name}'s limit (${salesperson.maxDiscountPercent}%)`,
      };
    }
    if (d.reason === 'below_floor') {
      return {
        tone: 'bad' as const,
        blocked: false,
        text: `${pct} — below the floor price: only the owner can approve, from the phone`,
      };
    }
    return {
      tone: 'warn' as const,
      blocked: false,
      text: `${pct} — above ${salesperson.name}'s limit (${salesperson.maxDiscountPercent}%): needs ${d.approver} approval from the phone`,
    };
  }, [price, line, salesperson]);

  const rateNow = pickRate(taxRule, line.listPrice * line.qty, line.qty, priceMode);
  const rateNew = price > 0 ? pickRate(taxRule, price * line.qty, line.qty, priceMode) : rateNow;
  const quick = [0, 5, 10, 15].map((p) => ({
    label: p === 0 ? 'List' : `−${p}%`,
    price: p === 0 ? line.listPrice : Math.round((line.listPrice * (100 - p)) / 100 / 1000) * 1000,
  }));

  const submit = () => {
    const err = onConfirm(price);
    if (err) setError(err);
  };

  const tones = {
    good: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    warn: 'bg-amber-50 text-amber-900 ring-amber-200',
    bad: 'bg-rose-50 text-rose-800 ring-rose-200',
  };

  return (
    <Modal
      title="Set the price"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" onClick={submit} disabled={preview.blocked}>
            Use this price
          </Button>
        </div>
      }
    >
      <div className="mb-3">
        <div className="font-semibold">{design?.name}</div>
        <div className="text-sm text-slate-500">
          Size {variant?.size} · {variant?.colour} · salesperson {salesperson.name}
        </div>
      </div>
      <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-xl bg-slate-50 p-2">
          <div className="text-slate-500">List</div>
          <div className="num text-sm font-semibold">{formatINR(line.listPrice, true)}</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2">
          <div className="text-slate-500">MRP</div>
          <div className="num text-sm font-semibold">{formatINR(line.mrp, true)}</div>
        </div>
        <div className="rounded-xl bg-slate-50 p-2">
          <div className="text-slate-500">Floor {showMoney ? '' : 'code'}</div>
          <div className="num text-sm font-semibold tracking-wider">
            {showMoney ? formatINR(line.floorPrice, true) : encodePriceCode(Math.round(line.floorPrice / 100), codeWord)}
          </div>
        </div>
      </div>
      <label className="text-sm font-medium text-slate-700" htmlFor="final-price">
        Final price per pair
      </label>
      <div className="mt-1 flex items-start rounded-xl px-3 ring-2 ring-brand-500">
        <span className="pt-4 text-2xl text-slate-400">₹</span>
        <PadInput
          id="final-price"
          autoFocus
          dot
          inside
          wrap="w-full"
          className="num w-full bg-transparent px-2 py-3 text-3xl font-bold outline-none"
          value={value}
          onValue={(v) => {
            setValue(v);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
        />
      </div>
      <div className="mt-2 flex gap-2">
        {quick.map((q) => (
          <button
            key={q.label}
            type="button"
            className="num flex-1 rounded-lg bg-slate-100 py-1.5 text-sm font-medium hover:bg-slate-200"
            onClick={() => setValue(String(q.price / 100))}
          >
            {q.label}
          </button>
        ))}
      </div>
      <div className={`mt-3 rounded-xl p-3 text-sm ring-1 ${tones[preview.tone]}`}>{preview.text}</div>
      {rateNew !== rateNow ? (
        <div className="mt-2 rounded-xl bg-brand-50 p-3 text-sm text-brand-900 ring-1 ring-brand-200">
          GST changes from {rateNow}% to {rateNew}% at this price (footwear slab: ₹2,500 per pair before GST).
        </div>
      ) : null}
      {showMoney ? (
        <div className="mt-2 text-xs text-slate-500">
          Batch cost {formatINR(line.landedCost, true)} · margin at this price before GST about{' '}
          {formatINR(Math.round((price * 100) / (100 + rateNew)) - line.landedCost, true)}
        </div>
      ) : null}
      {error ? <div className="mt-2 text-sm font-medium text-rose-600">{error}</div> : null}
    </Modal>
  );
}

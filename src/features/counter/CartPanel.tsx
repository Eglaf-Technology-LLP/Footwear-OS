import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Banknote, CircleAlert, Clock, Coins, CreditCard, NotebookPen, Percent, QrCode, Split, RotateCcw, ScanBarcode, Send, Smartphone, Trash2, X, type LucideIcon } from 'lucide-react';
import { PadInput } from '../../components/PadInput';
import { Button, StaffBadge } from '../../components/ui';
import { DesignImage } from '../../components/DesignImage';
import { formatINR, rupees, type Paise } from '../../domain/money';
import type { BillResult } from '../../domain/bill';
import type { Lookups } from '../../data/cart';
import type { BillApprovalState } from '../../data/store';
import { buildTender, partsTotal, type PayParts, type TenderMode } from '../../domain/tender';
import { showCustomer } from '../../data/display';
import type { CartLine, Payment, Settings } from '../../data/types';
import { CustomerBox, useCreditNote, useCustomerAccount } from './CustomerBox';
import { OfferBox } from './OfferBox';
import { ShowToo } from './ShowToo';
import { altKey } from './shortcuts';

const MODES: { id: TenderMode; label: string; icon: LucideIcon }[] = [
  { id: 'cash', label: 'Cash', icon: Banknote },
  { id: 'upi', label: 'UPI', icon: QrCode },
  { id: 'card', label: 'Card', icon: CreditCard },
  { id: 'split', label: 'Cash+UPI', icon: Split },
  { id: 'credit', label: 'Udhaar', icon: NotebookPen },
  { id: 'many', label: 'Many ways', icon: Coins },
];
const PARTS = [{ id: 'cash', label: 'Cash' }, { id: 'upi', label: 'UPI' }, { id: 'card', label: 'Card' }, { id: 'credit', label: 'Udhaar' }] as const;
const EMPTY_PARTS: Record<keyof PayParts, string> = { cash: '', upi: '', card: '', credit: '' };

export function CartPanel({
  lines,
  lookups,
  settings,
  result,
  customerMobile,
  billDiscount,
  billApproval,
  blockers,
  onCustomerMobile,
  onEditPrice,
  onRemove,
  onFewer,
  onAdd,
  onCycleSalesperson,
  onAskApproval,
  onResetPrice,
  onOpenBillDiscount,
  onAskBillApproval,
  onClear,
  onSave,
  showMargin,
  pairsByVariant,
}: {
  lines: CartLine[];
  lookups: Lookups;
  settings: Settings;
  result: BillResult | null;
  customerMobile: string;
  billDiscount: Paise;
  billApproval: BillApprovalState | null;
  blockers: string[];
  onCustomerMobile: (m: string) => void;
  onEditPrice: (line: CartLine) => void;
  onRemove: (line: CartLine) => void;
  /** One pair less, on a line of many. */
  onFewer: (line: CartLine) => void;
  /** One more pair of a size the customer bought before. */
  onAdd: (variantId: string) => void;
  onCycleSalesperson: (line: CartLine) => void;
  onAskApproval: (line: CartLine) => void;
  onResetPrice: (line: CartLine) => void;
  onOpenBillDiscount: () => void;
  onAskBillApproval: () => void;
  onClear: () => void;
  onSave: (payments: Payment[]) => void;
  /** Margin is shown only to the owner. */
  showMargin: boolean;
  pairsByVariant: ReadonlyMap<string, number>;
}) {
  const [mode, setMode] = useState<TenderMode>('cash');
  const [points, setPoints] = useState(0);
  const note = useCreditNote().usable;
  const account = useCustomerAccount(customerMobile);
  const [received, setReceived] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [parts, setParts] = useState(EMPTY_PARTS);
  const paid = useMemo((): PayParts => ({ cash: rupees(Number(parts.cash) || 0), upi: rupees(Number(parts.upi) || 0), card: rupees(Number(parts.card) || 0), credit: rupees(Number(parts.credit) || 0) }), [parts]);
  const [qr, setQr] = useState<string | null>(null);
  const total = result?.total ?? 0;

  const tender = useMemo(
    () =>
      buildTender({
        total,
        mode,
        part: rupees(Number(splitCash) || 0),
        creditNote: note ? { no: note.no, left: note.amount - note.used } : null,
        points: Math.min(points, account.points),
        parts: paid,
      }),
    [total, mode, splitCash, paid, note, points, account.points],
  );
  const due = tender.due;
  const byNote = tender.payments.find((p) => p.mode === 'credit_note')?.amount ?? 0;
  const gift = note !== undefined && note !== null && !note.returnId;
  const upiAmount = tender.payments.find((p) => p.mode === 'upi')?.amount ?? 0;
  useEffect(() => {
    if (upiAmount <= 0 || !settings.upiVpa) {
      setQr(null);
      return;
    }
    const uri = `upi://pay?pa=${encodeURIComponent(settings.upiVpa)}&pn=${encodeURIComponent(settings.businessName)}&am=${(upiAmount / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent('Footwear bill')}`;
    let cancelled = false;
    QRCode.toDataURL(uri, { margin: 1, width: 180 })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => setQr(null));
    return () => {
      cancelled = true;
    };
  }, [upiAmount, settings.upiVpa, settings.businessName]);

  const payments = useMemo((): Payment[] | null => {
    if (total <= 0 || tender.error) return null;
    return tender.payments;
  }, [total, tender]);

  // The next customer starts with plain cash.
  const empty = lines.length === 0;
  useEffect(() => {
    if (!empty) return;
    setMode('cash');
    setPoints(0);
    setSplitCash('');
    setReceived('');
    setParts(EMPTY_PARTS);
  }, [empty]);

  // The screen that faces the customer.
  useEffect(() => {
    showCustomer({
      shop: `${settings.businessName}, ${settings.storeName}`,
      lines: lines.flatMap((l) => {
        const v = lookups.variants.get(l.variantId);
        const d = v && lookups.designs.get(v.designId);
        return d ? [{
          key: l.key, name: d.name, detail: [v.size === 'Free' ? '' : `Size ${v.size}`, v.colour].filter(Boolean).join(' · '), qty: l.qty, price: l.unitPrice, list: Math.max(l.mrp, l.listPrice),
          look: { style: d.style, colourHex: d.colourHex, accentHex: d.accentHex },
        }] : [];
      }),
      total: result?.total ?? 0, saving: result ? savingOf(lines, result) : 0, ...(qr && upiAmount > 0 ? { upi: { amount: upiAmount, qr } } : {}),
    });
  }, [lines, lookups, settings.businessName, settings.storeName, result, qr, upiAmount]);

  const allBlockers = [...blockers];
  if (tender.error && total > 0) allBlockers.push(tender.error);
  if ((mode === 'credit' || (mode === 'many' && paid.credit > 0)) && due > 0 && !account.party) allBlockers.push('Udhaar needs a saved customer');
  const canSave = allBlockers.length === 0 && payments !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F9' && canSave && payments) {
        e.preventDefault();
        onSave(payments);
      }
      const m = /^Digit([1-6])$/.exec(altKey(e) ?? '');
      if (m) {
        e.preventDefault();
        setMode(MODES[Number(m[1]) - 1]!.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSave, payments, onSave]);

  const change = mode === 'cash' && received ? rupees(Number(received) || 0) - due : 0;
  const pairs = lines.reduce((a, l) => a + l.qty, 0);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div>
          <div className="text-base font-bold">Current bill</div>
          <div className="text-xs text-slate-500">{pairs === 0 ? 'Scan a tag or tap a photo' : `${pairs} item(s)`}</div>
        </div>
        {lines.length > 0 ? (
          <Button tone="ghost" onClick={onClear} className="text-xs">
            <Trash2 size={14} /> Clear
          </Button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {lines.length === 0 ? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-2 text-center text-sm text-slate-500">
            <span className="rounded-2xl bg-brand-50 p-4 text-brand-600"><ScanBarcode size={36} /></span>
            <p>Scan the tag, or tap the photo and the size.</p>
          </div>
        ) : null}
        {lines.map((line) => {
          const variant = lookups.variants.get(line.variantId);
          const design = variant ? lookups.designs.get(variant.designId) : undefined;
          const batch = lookups.batches.get(line.batchId);
          const salesperson = lookups.staff.get(line.salespersonId);
          const discount = line.listPrice - line.unitPrice;
          const approvedBy = line.approval?.approvedBy ? lookups.staff.get(line.approval.approvedBy) : undefined;
          return (
            <div
              key={line.key}
              className={`rounded-xl p-2.5 ring-1 ${
                line.state === 'ok'
                  ? 'bg-white ring-slate-200'
                  : line.state === 'rejected'
                    ? 'bg-rose-50 ring-rose-200'
                    : 'bg-amber-50 ring-amber-200'
              }`}
            >
              <div className="flex gap-2.5">
                <div className="shoe-tint flex h-12 w-16 shrink-0 items-center justify-center rounded-lg" style={{ '--shoe': design?.colourHex } as React.CSSProperties}>
                  {design ? <DesignImage design={design} className="h-10 w-16" /> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{design?.name}</div>
                      <div className="text-xs text-slate-500">
                        {variant?.size !== 'Free' ? `Size ${variant?.size}` : 'Free size'}
                        {variant?.colour ? ` · ${variant.colour}` : ''} · Lot {batch?.lotNo}
                        {line.scanned ? ' · scanned' : ' · from photo'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(line)}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                      aria-label="Remove item"
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <StaffBadge staff={salesperson} size="sm" onClick={() => onCycleSalesperson(line)} />
                    {line.qty > 1 ? <button type="button" className="rounded-lg px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50" onClick={() => onFewer(line)}>One pair less</button> : null}
                    <button
                      type="button"
                      onClick={() => onEditPrice(line)}
                      className="rounded-lg px-2 py-0.5 text-right hover:bg-brand-50"
                      title="Change price"
                    >
                      <div className="num text-base font-bold">{line.qty > 1 ? `${line.qty} × ` : ''}{formatINR(line.unitPrice)}</div>
                      {discount > 0 ? (
                        <div className="num text-[11px] text-slate-500">
                          <span className="line-through">{formatINR(line.listPrice, true)}</span> −
                          {line.approval?.discountPercent ?? Math.round((discount * 10000) / line.listPrice) / 100}%
                        </div>
                      ) : (
                        <div className="text-[11px] text-brand-600">tap to change</div>
                      )}
                    </button>
                  </div>
                  {line.state === 'ok' && approvedBy ? (
                    <div className="mt-1 text-[11px] font-medium text-emerald-700">Approved by {approvedBy.name}</div>
                  ) : null}
                  {line.state === 'needs_approval' && line.approval ? (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-amber-900">
                        <CircleAlert size={14} />
                        {line.approval.reason === 'below_floor'
                          ? 'Below the floor price: owner approval needed'
                          : `Above ${salesperson?.name}'s limit: ${line.approval.approver} approval needed`}
                      </div>
                      <Button tone="warning" className="w-full py-1.5 text-xs" onClick={() => onAskApproval(line)}>
                        <Send size={13} /> Send for approval
                      </Button>
                    </div>
                  ) : null}
                  {line.state === 'pending' ? (
                    <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-amber-900">
                      <Clock size={14} className="animate-pulse" />
                      Waiting for approval…
                      <span className="font-normal text-amber-800">
                        ({line.approval?.approver === 'owner' ? "owner's phone" : "manager's or owner's phone"})
                      </span>
                    </div>
                  ) : null}
                  {line.state === 'rejected' ? (
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-rose-700">This price was rejected.</span>
                      <Button className="py-1 text-xs" onClick={() => onResetPrice(line)}>
                        <RotateCcw size={13} /> List price
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
        <ShowToo lines={lines} pairs={pairsByVariant} onAdd={onAdd} />

        {/* A long bill scrolls under it: the number is asked for on every bill. */}
        <div className="sticky -bottom-2 z-10 flex items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-300 focus-within:ring-brand-500">
          <Smartphone size={16} className="text-slate-400" />
          <PadInput
            id="bill-mobile"
            wrap="w-full"
            maxLength={10}
            className="num w-full bg-transparent py-2 text-sm outline-none"
            placeholder="Customer mobile (for WhatsApp bill)"
            value={customerMobile}
            onValue={onCustomerMobile}
          />
        </div>
        <CustomerBox mobile={customerMobile} account={account} points={points} onPoints={setPoints} onAdd={onAdd} />
        <OfferBox lines={lines} lookups={lookups} settings={settings} current={billDiscount} />

        {result ? (
          <div className="space-y-1 text-sm">
            <SummaryRow label="List total" value={formatINR(result.listTotal)} />
            {result.lineDiscount > 0 ? <SummaryRow label="Item discounts" value={`−${formatINR(result.lineDiscount)}`} /> : null}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={onOpenBillDiscount}
                disabled={lines.length === 0}
                className="inline-flex items-center gap-1 text-brand-700 hover:underline disabled:text-slate-400"
              >
                <Percent size={13} /> Bill discount
              </button>
              <span className="num">{billDiscount > 0 ? `−${formatINR(billDiscount)}` : '—'}</span>
            </div>
            {billApproval && billApproval.state !== 'ok' ? (
              <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">
                {billApproval.state === 'pending' ? (
                  <span className="flex items-center gap-1.5">
                    <Clock size={13} className="animate-pulse" /> Bill discount waiting for approval…
                  </span>
                ) : billApproval.state === 'rejected' ? (
                  'This bill discount was rejected. Change it or remove it.'
                ) : (
                  <div className="space-y-1.5">
                    <div>
                      Bill discount needs {billApproval.approval.approver} approval
                      {billApproval.approval.reason === 'below_floor' ? ' (it takes a pair below its floor price)' : ''}.
                    </div>
                    <Button tone="warning" className="w-full py-1 text-xs" onClick={onAskBillApproval}>
                      <Send size={13} /> Send for approval
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
            {result.byRate.map((r) => (
              <SummaryRow
                key={r.rate}
                muted
                label={`GST ${r.rate}% on ${formatINR(r.taxable)}`}
                value={`${formatINR(r.cgst)} + ${formatINR(r.sgst)}`}
              />
            ))}
            {result.roundOff !== 0 ? <SummaryRow muted label="Round off" value={formatINR(result.roundOff)} /> : null}
            {showMargin && result.total > 0 ? (
              <SummaryRow
                muted
                label="Margin (owner only)"
                value={`${formatINR(result.profit)} · ${result.taxable > 0 ? Math.round((result.profit * 100) / result.taxable) : 0}%`}
              />
            ) : null}
          </div>
        ) : null}

      </div>

      {/* The total, the payment and Save stay in sight, however long the bill is. */}
      <div className="flex min-h-0 shrink-0 flex-col border-t border-slate-200 bg-slate-50 lg:max-h-[72%]">
        <div className="min-h-0 space-y-3 overflow-y-auto p-3 pb-1">
          {result ? (
            <div className="flex items-center justify-between rounded-xl bg-brand-900 px-3.5 py-2.5 text-white">
              <span className="text-sm font-semibold">Total</span>
              <span className="num text-3xl font-bold tracking-tight">{formatINR(result.total)}</span>
            </div>
          ) : null}
          {total > 0 && byNote > 0 && note ? (
            <div className="num space-y-0.5 rounded-lg bg-sky-50 p-2 text-xs text-sky-950 ring-1 ring-sky-200">
              <div className="font-semibold">{gift ? `Gift voucher ${note.no}` : `Exchange with credit note ${note.no}`}</div>
              <div className="flex justify-between"><span>New pairs</span><span>{formatINR(total)}</span></div>
              <div className="flex justify-between"><span>{gift ? 'Paid by the voucher' : 'Pairs brought back'}</span><span>−{formatINR(byNote)}</span></div>
              <div className="flex justify-between font-semibold"><span>{due > 0 ? 'Customer pays the difference' : 'Nothing to pay'}</span><span>{formatINR(due)}</span></div>
              {note.amount - note.used > byNote ? <div>{gift ? `${formatINR(note.amount - note.used - byNote)} stays on the voucher for later.` : `${formatINR(note.amount - note.used - byNote)} stays on the credit note for later.`}</div> : null}
            </div>
          ) : null}
          {total > 0 && due !== total ? (
            <div className="flex justify-between text-sm font-semibold">
              <span>Left to pay</span>
              <span className="num">{formatINR(due)}</span>
            </div>
          ) : null}
          <div className="grid grid-cols-6 gap-1.5">
            {MODES.map(({ id: m, label, icon: Icon }) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] leading-tight font-semibold ring-1 transition ${
                  mode === m ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
                }`}
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
          </div>

          {mode === 'cash' && due > 0 ? (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-slate-500">Received ₹</span>
              <PadInput
                dot
                className="num w-24 rounded-lg px-2 py-1 ring-1 ring-slate-300 outline-none focus:ring-brand-500"
                value={received}
                onValue={setReceived}
                placeholder={(due / 100).toFixed(0)}
              />
              {change > 0 ? <span className="num ml-auto font-semibold text-emerald-700">Return {formatINR(change)}</span> : null}
              {received && change < 0 ? <span className="num ml-auto font-semibold text-rose-700">Short {formatINR(-change)}</span> : null}
            </div>
          ) : null}
          {(mode === 'split' || mode === 'credit') && due > 0 ? (
            <div className="flex items-center gap-2 text-sm">
              <span className="text-slate-500">{mode === 'credit' ? 'Cash now ₹' : 'Cash ₹'}</span>
              <PadInput
                aria-label={mode === 'credit' ? 'Cash paid now' : 'Cash part'}
                dot
                className="num w-24 rounded-lg px-2 py-1 ring-1 ring-slate-300 outline-none focus:ring-brand-500"
                value={splitCash}
                onValue={setSplitCash}
              />
              <span className="num ml-auto text-slate-600">{mode === 'credit' ? 'Udhaar' : 'UPI'} {formatINR(tender.payments.find((p) => p.mode === (mode === 'credit' ? 'credit' : 'upi'))?.amount ?? 0)}</span>
            </div>
          ) : null}
          {mode === 'many' && due > 0 ? (
            <div role="group" aria-label="Paid in many ways" className="space-y-1.5 text-sm">
              <div className="grid grid-cols-2 gap-1.5">
                {PARTS.map((p) => (
                  <div key={p.id} className="flex items-center gap-1.5 rounded-lg bg-white px-2 py-1 ring-1 ring-slate-200">
                    <button type="button" className="shrink-0 text-xs font-semibold text-brand-700 hover:underline" title="Put the rest here" onClick={() => setParts({ ...parts, [p.id]: rest(due - partsTotal({ ...paid, [p.id]: 0 })) })}>{p.label} ₹</button>
                    <PadInput aria-label={`${p.label} part`} dot wrap="min-w-0 flex-1" className="num w-full bg-transparent py-0.5 text-right outline-none" value={parts[p.id]} onValue={(v) => setParts({ ...parts, [p.id]: v })} />
                  </div>
                ))}
              </div>
              <p className={`num text-xs font-semibold ${partsTotal(paid) === due ? 'text-emerald-700' : 'text-amber-800'}`}>
                {partsTotal(paid) === due ? 'All parts are in' : partsTotal(paid) < due ? `${formatINR(due - partsTotal(paid))} still to be put in. Tap a name to put the rest there.` : `${formatINR(partsTotal(paid) - due)} too much`}
              </p>
            </div>
          ) : null}
          {qr ? (
            <div className="flex items-center gap-3 rounded-xl bg-white p-2 ring-1 ring-slate-200">
              <img src={qr} alt="UPI QR code for the bill amount" className="h-24 w-24" />
              <div className="text-xs text-slate-600">
                <div className="font-semibold text-slate-900">Scan to pay {formatINR(upiAmount)}</div>
                <div>{settings.upiVpa}</div>
                <div className="mt-1 text-slate-500">
                  Check the soundbox or the bank app before saving. A payment provider can confirm it here once it is connected.
                </div>
              </div>
            </div>
          ) : null}

        </div>
        <div className="space-y-2 p-3">
          {allBlockers.length > 0 && lines.length > 0 ? (
            <div className="text-xs font-medium text-amber-800">{allBlockers.join(' · ')}</div>
          ) : null}
          <Button
            tone="accent"
            className="w-full py-3 text-base"
            disabled={!canSave}
            onClick={() => payments && onSave(payments)}
          >
            Save bill {total > 0 ? formatINR(total) : ''} <span className="text-xs opacity-75">F9</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

const rest = (n: Paise): string => (n > 0 ? String(n / 100) : '');
/** Against the printed price, which is what the customer sees on the tag. */
export const savingOf = (lines: readonly CartLine[], result: Pick<BillResult, 'total' | 'roundOff'>): Paise =>
  Math.max(0, lines.reduce((a, l) => a + Math.max(l.mrp, l.listPrice) * l.qty, 0) - (result.total - result.roundOff));

function SummaryRow({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${muted ? 'text-xs text-slate-500' : ''}`}>
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { CircleAlert, Clock, Percent, RotateCcw, ScanBarcode, Send, Smartphone, Trash2, X } from 'lucide-react';
import { Button, StaffBadge } from '../../components/ui';
import { ShoeArt } from '../../components/ShoeArt';
import { formatINR, rupees, type Paise } from '../../domain/money';
import type { BillResult } from '../../domain/bill';
import type { Lookups } from '../../data/cart';
import type { BillApprovalState } from '../../data/store';
import type { CartLine, Payment, Settings } from '../../data/types';

type PayMode = 'cash' | 'upi' | 'card' | 'split';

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
  onCycleSalesperson,
  onAskApproval,
  onResetPrice,
  onOpenBillDiscount,
  onAskBillApproval,
  onClear,
  onSave,
  showMargin,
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
  onCycleSalesperson: (line: CartLine) => void;
  onAskApproval: (line: CartLine) => void;
  onResetPrice: (line: CartLine) => void;
  onOpenBillDiscount: () => void;
  onAskBillApproval: () => void;
  onClear: () => void;
  onSave: (payments: Payment[]) => void;
  /** Margin is shown only to the owner. */
  showMargin: boolean;
}) {
  const [mode, setMode] = useState<PayMode>('cash');
  const [received, setReceived] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const total = result?.total ?? 0;

  const upiAmount = mode === 'upi' ? total : mode === 'split' ? Math.max(0, total - rupees(Number(splitCash) || 0)) : 0;
  useEffect(() => {
    if (upiAmount <= 0) {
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
    if (total <= 0) return null;
    if (mode === 'cash') return [{ mode: 'cash', amount: total }];
    if (mode === 'upi') return [{ mode: 'upi', amount: total, reference: 'UPI-QR' }];
    if (mode === 'card') return [{ mode: 'card', amount: total, reference: 'CARD' }];
    const cash = rupees(Number(splitCash) || 0);
    if (cash <= 0 || cash >= total) return null;
    return [
      { mode: 'cash', amount: cash },
      { mode: 'upi', amount: total - cash, reference: 'UPI-QR' },
    ];
  }, [mode, total, splitCash]);

  const allBlockers = mode === 'split' && !payments && total > 0 ? [...blockers, 'Enter the cash part of the split'] : blockers;
  const canSave = allBlockers.length === 0 && payments !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F9' && canSave && payments) {
        e.preventDefault();
        onSave(payments);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSave, payments, onSave]);

  const change = mode === 'cash' && received ? rupees(Number(received) || 0) - total : 0;
  const pairs = lines.reduce((a, l) => a + l.qty, 0);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div>
          <div className="text-sm font-semibold">Current bill</div>
          <div className="text-xs text-slate-500">{pairs === 0 ? 'Scan a tag or tap a photo' : `${pairs} item(s)`}</div>
        </div>
        {lines.length > 0 ? (
          <Button tone="ghost" onClick={onClear} className="text-xs">
            <Trash2 size={14} /> Clear
          </Button>
        ) : null}
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-slate-400">
            <ScanBarcode size={36} />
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
                <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded-lg bg-slate-50">
                  {design ? <ShoeArt style={design.style} color={design.colourHex} accent={design.accentHex} className="h-10 w-16" /> : null}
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
                    <button
                      type="button"
                      onClick={() => onEditPrice(line)}
                      className="rounded-lg px-2 py-0.5 text-right hover:bg-indigo-50"
                      title="Change price"
                    >
                      <div className="num text-base font-bold">{formatINR(line.unitPrice)}</div>
                      {discount > 0 ? (
                        <div className="num text-[11px] text-slate-500">
                          <span className="line-through">{formatINR(line.listPrice, true)}</span> −
                          {line.approval?.discountPercent ?? Math.round((discount * 10000) / line.listPrice) / 100}%
                        </div>
                      ) : (
                        <div className="text-[11px] text-indigo-600">tap to change</div>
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
      </div>

      <div className="space-y-3 border-t border-slate-200 bg-slate-50 p-3">
        <div className="flex items-center gap-2 rounded-xl bg-white px-3 ring-1 ring-slate-200 focus-within:ring-indigo-500">
          <Smartphone size={16} className="text-slate-400" />
          <input
            inputMode="numeric"
            maxLength={10}
            className="num w-full bg-transparent py-2 text-sm outline-none"
            placeholder="Customer mobile (for WhatsApp bill)"
            value={customerMobile}
            onChange={(e) => onCustomerMobile(e.target.value.replace(/\D/g, ''))}
          />
        </div>

        {result ? (
          <div className="space-y-1 text-sm">
            <SummaryRow label="List total" value={formatINR(result.listTotal)} />
            {result.lineDiscount > 0 ? <SummaryRow label="Item discounts" value={`−${formatINR(result.lineDiscount)}`} /> : null}
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={onOpenBillDiscount}
                disabled={lines.length === 0}
                className="inline-flex items-center gap-1 text-indigo-700 hover:underline disabled:text-slate-400"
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
            <div className="flex items-center justify-between pt-1">
              <span className="text-base font-semibold">Total</span>
              <span className="num text-2xl font-bold">{formatINR(result.total)}</span>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-4 gap-1.5">
          {(['cash', 'upi', 'card', 'split'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-lg py-2 text-xs font-semibold uppercase tracking-wide ring-1 ${
                mode === m ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
              }`}
            >
              {m === 'split' ? 'Cash+UPI' : m}
            </button>
          ))}
        </div>

        {mode === 'cash' && total > 0 ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-slate-500">Received ₹</span>
            <input
              inputMode="decimal"
              className="num w-24 rounded-lg px-2 py-1 ring-1 ring-slate-300 outline-none focus:ring-indigo-500"
              value={received}
              onChange={(e) => setReceived(e.target.value.replace(/[^\d.]/g, ''))}
              placeholder={(total / 100).toFixed(0)}
            />
            {change > 0 ? <span className="num ml-auto font-semibold text-emerald-700">Return {formatINR(change)}</span> : null}
            {received && change < 0 ? <span className="num ml-auto font-semibold text-rose-700">Short {formatINR(-change)}</span> : null}
          </div>
        ) : null}
        {mode === 'split' && total > 0 ? (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-slate-500">Cash ₹</span>
            <input
              inputMode="decimal"
              className="num w-24 rounded-lg px-2 py-1 ring-1 ring-slate-300 outline-none focus:ring-indigo-500"
              value={splitCash}
              onChange={(e) => setSplitCash(e.target.value.replace(/[^\d.]/g, ''))}
            />
            <span className="num ml-auto text-slate-600">UPI {formatINR(upiAmount)}</span>
          </div>
        ) : null}
        {qr ? (
          <div className="flex items-center gap-3 rounded-xl bg-white p-2 ring-1 ring-slate-200">
            <img src={qr} alt="UPI QR code for the bill amount" className="h-24 w-24" />
            <div className="text-xs text-slate-600">
              <div className="font-semibold text-slate-900">Scan to pay {formatINR(upiAmount)}</div>
              <div>{settings.upiVpa}</div>
              <div className="mt-1 text-slate-500">
                Demo: in the real app the payment provider confirms this automatically (soundbox / webhook).
              </div>
            </div>
          </div>
        ) : null}

        {allBlockers.length > 0 && lines.length > 0 ? (
          <div className="text-xs font-medium text-amber-800">{allBlockers.join(' · ')}</div>
        ) : null}
        <Button
          tone="primary"
          className="w-full py-3 text-base"
          disabled={!canSave}
          onClick={() => payments && onSave(payments)}
        >
          Save bill {total > 0 ? formatINR(total) : ''} <span className="text-xs opacity-75">F9</span>
        </Button>
      </div>
    </div>
  );
}

function SummaryRow({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${muted ? 'text-xs text-slate-500' : ''}`}>
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

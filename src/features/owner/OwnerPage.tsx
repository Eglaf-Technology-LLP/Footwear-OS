import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Ban, Clock, Smartphone, TriangleAlert } from 'lucide-react';
import { Button, Stat } from '../../components/ui';
import { DesignImage } from '../../components/DesignImage';
import { formatINR, rupees } from '../../domain/money';
import { pickRate, taxForLine } from '../../domain/gst';
import { canApprove } from '../../domain/pricing';
import { buildLookups, taxRuleFor, type Lookups } from '../../data/cart';
import { findOpenShift, paymentTotals, policyOf, salesByStaff } from '../../data/selectors';
import { useApprovals, useData } from '../../data/store';
import type { ApprovalRequest, Bill, Settings, Staff } from '../../data/types';
import { formatTime, isSameLocalDay } from '../../lib/util';

/**
 * The owner's (or a manager's) phone: approve, reject or counter in one tap, and see today's
 * numbers without asking anyone. Approvals come only from here, never from the counter. Open it in
 * a second tab next to the counter; in production this is the owner/manager app on Supabase
 * Realtime, signed in with the person's own login.
 */
export function OwnerPage({ signedIn }: { signedIn?: string }) {
  const settings = useData((s) => s.settings);
  const staff = useData((s) => s.staff);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const bills = useData((s) => s.bills);
  const shifts = useData((s) => s.shifts);
  const audit = useData((s) => s.audit);
  const requests = useApprovals((s) => s.requests);
  const decide = useApprovals((s) => s.decide);
  const lookups = useMemo(() => buildLookups({ designs, variants, batches, staff }), [designs, variants, batches, staff]);

  const approvers = staff.filter((s) => (signedIn ? s.id === signedIn : s.role === 'owner' || s.role === 'manager') && !s.inactive);
  const [phoneOfId, setPhoneOfId] = useState(approvers[0]?.id ?? '');
  const me = approvers.find((s) => s.id === phoneOfId) ?? approvers[0];

  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => {
      useApprovals.getState().expireOld();
      setTick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  const pending = requests.filter((r) => r.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const decided = requests.filter((r) => r.status !== 'pending').slice(0, 6);

  const today = bills.filter((b) => isSameLocalDay(b.billedAt));
  const paid = today.filter((b) => b.status === 'paid');
  const cancelled = today.filter((b) => b.status === 'cancelled');
  const totals = paymentTotals(today);
  const sales = paid.reduce((a, b) => a + b.total, 0);
  const listValue = paid.reduce((a, b) => a + b.listTotal, 0);
  const discount = paid.reduce((a, b) => a + b.lineDiscount + b.billDiscount, 0);
  const profit = paid.reduce((a, b) => a + b.profit, 0);
  const byStaff = [...salesByStaff(today).values()].sort((a, b) => b.sales - a.sales);
  const openShift = findOpenShift(shifts);
  const alerts = audit.filter((e) => ['bill_cancelled', 'shift_closed', 'line_removed'].includes(e.kind)).slice(0, 8);
  const isOwner = me?.role === 'owner';

  if (!me) return null;

  return (
    <div className="h-full overflow-y-auto bg-slate-200/60 py-6">
      <div className="mx-auto max-w-[420px] overflow-hidden rounded-[2rem] bg-slate-50 shadow-2xl ring-8 ring-slate-900">
        <div className="bg-indigo-600 px-5 pt-5 pb-4 text-white">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 opacity-80">
              <Smartphone size={14} /> {isOwner ? 'Owner' : 'Manager'} app · {settings.businessName}
            </span>
            <select
              className="rounded-md bg-indigo-500 px-1.5 py-0.5 text-xs text-white outline-none"
              value={me.id}
              onChange={(e) => setPhoneOfId(e.target.value)}
              aria-label="Whose phone this is"
            >
              {approvers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}'s phone ({s.role})
                </option>
              ))}
            </select>
          </div>
          <div className="mt-1 text-lg font-semibold">Namaste, {me.name}</div>
          <div className="num mt-3 text-3xl font-bold">{formatINR(sales, true)}</div>
          <div className="text-xs opacity-80">
            sold today · {paid.length} bills · {openShift ? 'shift open' : 'no shift open'}
          </div>
        </div>

        <div className="space-y-4 p-4">
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
              Approvals waiting
              {pending.length > 0 ? (
                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs text-white">{pending.length}</span>
              ) : null}
            </h3>
            {pending.length === 0 ? (
              <div className="rounded-xl bg-white p-4 text-center text-sm text-slate-500 ring-1 ring-slate-200">
                Nothing to approve. Discounts above a salesperson's limit and cancellations appear here.
              </div>
            ) : null}
            <div className="space-y-3">
              {pending.map((r) => (
                <ApprovalCard
                  key={r.id}
                  request={r}
                  lookups={lookups}
                  settings={settings}
                  bills={bills}
                  approver={me}
                  onApprove={() => decide(r.id, 'approved', r.reason === 'cancel_bill' ? undefined : r.asked, me.id)}
                  onReject={() => decide(r.id, 'rejected', undefined, me.id)}
                  onCounter={(amount) => decide(r.id, 'countered', amount, me.id)}
                />
              ))}
            </div>
          </section>

          <section className="grid grid-cols-2 gap-2">
            <Stat label="Cash" value={formatINR(totals.cash, true)} />
            <Stat label="UPI" value={formatINR(totals.upi, true)} />
            <Stat
              label="Discount given"
              value={formatINR(discount, true)}
              hint={listValue > 0 ? `${Math.round((discount * 1000) / listValue) / 10}% of list value` : undefined}
            />
            {isOwner ? (
              <Stat label="Margin (before GST)" value={formatINR(profit, true)} tone="good" />
            ) : (
              <Stat label="Card" value={formatINR(totals.card, true)} />
            )}
            <Stat label="Cancelled bills" value={String(cancelled.length)} tone={cancelled.length ? 'bad' : undefined} />
            {isOwner ? <Stat label="Card" value={formatINR(totals.card, true)} /> : <Stat label="Bills" value={String(paid.length)} />}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">Who sold what today</h3>
            <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Salesperson</th>
                    <th className="px-2 py-2 text-right font-medium">Pairs</th>
                    <th className="px-2 py-2 text-right font-medium">Sales</th>
                    <th className="px-3 py-2 text-right font-medium">Disc.</th>
                  </tr>
                </thead>
                <tbody>
                  {byStaff.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-3 text-center text-slate-500">
                        No sales yet today
                      </td>
                    </tr>
                  ) : null}
                  {byStaff.map((row) => {
                    const s = lookups.staff.get(row.staffId);
                    const pct = row.listValue > 0 ? Math.round((row.discount * 1000) / row.listValue) / 10 : 0;
                    return (
                      <tr key={row.staffId} className="border-t border-slate-100">
                        <td className="px-3 py-2">
                          <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: s?.color }} />
                          {s?.name}
                          {row.approvals > 0 ? <span className="ml-1 text-xs text-amber-700">({row.approvals} approved)</span> : null}
                        </td>
                        <td className="num px-2 py-2 text-right">{row.pairs}</td>
                        <td className="num px-2 py-2 text-right">{formatINR(row.sales, true)}</td>
                        <td className={`num px-3 py-2 text-right ${pct > (s?.maxDiscountPercent ?? 100) ? 'text-rose-700' : ''}`}>
                          {pct}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">Alerts</h3>
            <div className="space-y-1.5">
              {alerts.length === 0 && decided.length === 0 ? (
                <div className="rounded-xl bg-white p-3 text-sm text-slate-500 ring-1 ring-slate-200">No alerts.</div>
              ) : null}
              {decided.map((r) => (
                <div key={r.id} className="flex items-start gap-2 rounded-xl bg-white p-2.5 text-xs ring-1 ring-slate-200">
                  {r.status === 'approved' || r.status === 'countered' ? (
                    <BadgeCheck size={15} className="mt-0.5 shrink-0 text-emerald-600" />
                  ) : (
                    <Ban size={15} className="mt-0.5 shrink-0 text-rose-600" />
                  )}
                  <span className="flex-1">
                    {describeRequest(r, lookups, bills)} — <b>{r.status}</b>
                    {r.decidedBy ? ` by ${lookups.staff.get(r.decidedBy)?.name}` : ''}
                  </span>
                  <span className="text-slate-400">{formatTime(r.decidedAt ?? r.createdAt)}</span>
                </div>
              ))}
              {alerts.map((e) => (
                <div key={e.id} className="flex items-start gap-2 rounded-xl bg-white p-2.5 text-xs ring-1 ring-slate-200">
                  <TriangleAlert size={15} className={`mt-0.5 shrink-0 ${e.kind === 'bill_cancelled' ? 'text-rose-600' : 'text-amber-600'}`} />
                  <span className="flex-1">
                    {e.text}
                    {e.staffId ? ` · ${lookups.staff.get(e.staffId)?.name}` : ''}
                  </span>
                  <span className="text-slate-400">{formatTime(e.at)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function describeRequest(r: ApprovalRequest, lookups: Lookups, bills: readonly Bill[]): string {
  const who = lookups.staff.get(r.requestedBy)?.name ?? 'Staff';
  if (r.reason === 'cancel_bill') {
    const bill = bills.find((b) => b.id === r.billId);
    return `${who}: cancel bill ${bill?.billNo ?? ''}`;
  }
  if (r.lineKey?.startsWith('order:')) return `${who}: ${r.note ?? 'order'}, ${formatINR(r.asked, true)} off`;
  if (r.reason === 'bill_discount') return `${who}: bill discount ${formatINR(r.asked, true)}`;
  const variant = lookups.variants.get(r.variantId ?? '');
  const design = variant ? lookups.designs.get(variant.designId) : undefined;
  return `${who}: ${design?.name ?? 'item'} size ${variant?.size} at ${formatINR(r.asked, true)}`;
}

/** What this approver may do with this request (the server enforces the same in decide_approval). */
function permission(r: ApprovalRequest, approver: Staff, counterValue: number | null): { approve: boolean; counter: boolean; why?: string } {
  if (approver.role === 'owner') return { approve: true, counter: r.reason !== 'cancel_bill' && counterValue !== null };
  const limit = approver.maxDiscountPercent;
  if (r.reason === 'cancel_bill') return { approve: true, counter: false };
  if (r.reason === 'below_floor') return { approve: false, counter: false, why: 'Below the floor price: owner only' };
  if (r.reason === 'bill_discount') {
    if (r.approverRole === 'owner') return { approve: false, counter: false, why: 'Takes a pair below its floor: owner only' };
    const pctOf = (amount: number) => (r.listPrice > 0 ? (amount * 100) / r.listPrice : 100);
    const approve = pctOf(r.asked) <= limit;
    return {
      approve,
      counter: counterValue !== null && pctOf(counterValue) <= limit,
      ...(approve ? {} : { why: `Above your ${limit}% limit: owner only` }),
    };
  }
  const approve = canApprove(policyOf(approver), { reason: 'over_limit', discountPercent: r.discountPercent }) && r.asked >= r.floorPrice;
  const counterOk =
    counterValue !== null &&
    counterValue >= r.floorPrice &&
    canApprove(policyOf(approver), {
      reason: 'over_limit',
      discountPercent: r.listPrice > 0 ? ((r.listPrice - counterValue) * 100) / r.listPrice : 100,
    });
  return { approve, counter: counterOk, ...(approve ? {} : { why: `Above your ${limit}% limit: owner only` }) };
}

function ApprovalCard({
  request: r,
  lookups,
  settings,
  bills,
  approver,
  onApprove,
  onReject,
  onCounter,
}: {
  request: ApprovalRequest;
  lookups: Lookups;
  settings: Settings;
  bills: readonly Bill[];
  approver: Staff;
  onApprove: () => void;
  onReject: () => void;
  onCounter: (amount: number) => void;
}) {
  const [counter, setCounter] = useState('');
  const variant = lookups.variants.get(r.variantId ?? '');
  const design = variant ? lookups.designs.get(variant.designId) : undefined;
  const batch = lookups.batches.get(r.batchId ?? '');
  const who = lookups.staff.get(r.requestedBy);
  const secondsLeft = Math.max(0, Math.round((new Date(r.expiresAt).getTime() - Date.now()) / 1000));
  const isBill = r.reason === 'bill_discount';
  /** A wedding order is judged like a bill: so much off in all. */
  const isOrder = r.lineKey?.startsWith('order:') ?? false;
  const isCancel = r.reason === 'cancel_bill';
  const bill = isCancel ? bills.find((b) => b.id === r.billId) : undefined;
  const isOwner = approver.role === 'owner';
  const counterValue = counter ? rupees(Number(counter)) : null;
  const can = permission(r, approver, counterValue);

  let margin: number | null = null;
  if (!isBill && !isCancel && design) {
    const rule = taxRuleFor(design, settings);
    const rate = pickRate(rule, r.asked * r.qty, r.qty, settings.priceMode);
    margin = taxForLine(r.asked, rate, settings.priceMode).taxable - r.landedCost;
  }

  const label = isCancel ? 'Cancel bill' : r.reason === 'below_floor' ? 'Below floor' : isOrder ? 'Order price' : isBill ? 'Bill discount' : 'Over limit';

  return (
    <div className={`rounded-2xl bg-white p-3 shadow-sm ring-1 ${isCancel ? 'ring-rose-300' : 'ring-amber-300'}`}>
      <div className="flex gap-3">
        {design ? (
          <div className="flex h-14 w-20 shrink-0 items-center justify-center rounded-xl bg-slate-50">
            <DesignImage design={design} className="h-12 w-20" />
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                r.reason === 'below_floor' || isCancel ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'
              }`}
            >
              {label}
            </span>
            <span className="num flex items-center gap-1 text-xs text-slate-500">
              <Clock size={12} /> {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
            </span>
          </div>
          <div className="mt-1 truncate text-sm font-semibold">
            {isCancel ? `Bill ${bill?.billNo ?? ''}` : isOrder ? `${r.note ?? 'Order'} of ${formatINR(r.listPrice, true)}` : isBill ? `Bill of ${formatINR(r.listPrice, true)}` : design?.name}
          </div>
          {!isBill && !isCancel ? (
            <div className="text-xs text-slate-500">
              Size {variant?.size} · {variant?.colour} · Lot {batch?.lotNo}
              {r.qty > 1 ? ` · ${r.qty} pairs` : ''}
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-2 text-sm">
        {isCancel ? (
          <>
            <b>{who?.name}</b> wants to cancel <b className="num">{formatINR(bill?.total ?? 0)}</b>
            <div className="text-xs text-slate-600">Reason: {r.note}</div>
          </>
        ) : (
          <>
            <b>{who?.name}</b> asks{' '}
            <b className="num">{isBill ? `${formatINR(r.asked, true)} off` : formatINR(r.asked, true)}</b>{' '}
            <span className="text-slate-500">
              ({isBill ? '' : `list ${formatINR(r.listPrice, true)}, `}
              {r.discountPercent}% off)
            </span>
          </>
        )}
      </div>
      {!isBill && !isCancel && isOwner ? (
        <div className="num mt-1 grid grid-cols-3 gap-1 text-center text-[11px]">
          <div className="rounded-lg bg-slate-50 p-1">
            <div className="text-slate-500">Floor</div>
            <div className="font-semibold">{formatINR(r.floorPrice, true)}</div>
          </div>
          <div className="rounded-lg bg-slate-50 p-1">
            <div className="text-slate-500">Cost</div>
            <div className="font-semibold">{formatINR(r.landedCost, true)}</div>
          </div>
          <div className="rounded-lg bg-slate-50 p-1">
            <div className="text-slate-500">Margin</div>
            <div className={`font-semibold ${margin !== null && margin < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {margin !== null ? formatINR(margin, true) : '—'}
            </div>
          </div>
        </div>
      ) : null}
      {can.why ? <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">{can.why}</div> : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button tone="success" onClick={onApprove} disabled={!can.approve}>
          Approve
        </Button>
        <Button tone="danger" onClick={onReject}>
          Reject
        </Button>
      </div>
      {!isCancel ? (
        <div className="mt-2 flex gap-2">
          <div className="flex flex-1 items-center rounded-xl px-2 ring-1 ring-slate-300">
            <span className="text-slate-400">₹</span>
            <input
              inputMode="decimal"
              className="num w-full bg-transparent px-1 py-1.5 text-sm outline-none"
              placeholder={isBill ? 'Allow this much off' : 'Counter price'}
              value={counter}
              onChange={(e) => setCounter(e.target.value.replace(/[^\d.]/g, ''))}
            />
          </div>
          <Button disabled={!can.counter} onClick={() => counterValue !== null && onCounter(counterValue)}>
            Counter
          </Button>
        </div>
      ) : null}
    </div>
  );
}

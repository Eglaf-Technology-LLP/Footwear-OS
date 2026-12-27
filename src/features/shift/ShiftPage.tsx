import { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, EyeOff, History, Wallet } from 'lucide-react';
import { Button, Stat } from '../../components/ui';
import { NoteCounter } from '../../components/NoteCounter';
import { countCash, expectedCash, type NoteCounts, type ShiftCloseResult } from '../../domain/shift';
import { formatINR, rupees } from '../../domain/money';
import { findOpenShift, paymentTotals, salesByStaff, shiftFigures } from '../../data/selectors';
import { useCounter, useData } from '../../data/store';
import { formatDateTime, formatTime } from '../../lib/util';

type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;

const OUT_REASONS = ['Tea and snacks', 'Transport', 'Owner pickup', 'Vendor payment', 'Other'];
const IN_REASONS = ['Change from bank', 'Owner added cash', 'Other'];

/**
 * Opening float, cash in/out with a reason, and a blind close: staff count the notes without
 * seeing what the system expects, so the count cannot be adjusted to match.
 */
export function ShiftPage({ notify }: { notify: Notify }) {
  const staff = useData((s) => s.staff);
  const shifts = useData((s) => s.shifts);
  const bills = useData((s) => s.bills);
  const cash = useData((s) => s.cashMovements);
  const returns = useData((s) => s.salesReturns);
  const openShiftAction = useData((s) => s.openShift);
  const closeShiftAction = useData((s) => s.closeShift);
  const addCash = useData((s) => s.addCashMovement);
  const activeId = useCounter((s) => s.activeStaffId);
  const active = staff.find((s) => s.id === activeId);
  const open = findOpenShift(shifts);
  const name = (id?: string) => staff.find((s) => s.id === id)?.name ?? '—';

  const [floatCounts, setFloatCounts] = useState<NoteCounts>({});
  const [floatCoins, setFloatCoins] = useState('');
  const [closeCounts, setCloseCounts] = useState<NoteCounts>({});
  const [closeCoins, setCloseCoins] = useState('');
  const [moveKind, setMoveKind] = useState<'in' | 'out'>('out');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState(OUT_REASONS[0] ?? '');
  const [closing, setResult] = useState<(ShiftCloseResult & { shiftId: string }) | null>(null);

  const seesFigures = active?.role === 'owner' || active?.role === 'manager';
  const figures = open ? shiftFigures(open, bills, cash, returns) : null;
  const shiftBills = useMemo(() => (open ? bills.filter((b) => b.shiftId === open.id) : []), [open, bills]);
  const nonCash = paymentTotals(shiftBills);

  const doOpen = () => {
    if (!active) return notify('Enter your PIN first', 'warn');
    try {
      const amount = countCash(floatCounts, rupees(Number(floatCoins) || 0));
      openShiftAction(active.id, amount);
      setFloatCounts({});
      setFloatCoins('');
      setResult(null);
      notify(`Shift opened with ${formatINR(amount, true)} in the drawer`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not open the shift', 'error');
    }
  };

  const doMove = () => {
    if (!active) return notify('Enter your PIN first', 'warn');
    try {
      addCash(moveKind, rupees(Number(moveAmount) || 0), moveReason, active.id);
      setMoveAmount('');
      notify(`Cash ${moveKind === 'in' ? 'in' : 'out'} recorded`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not record', 'error');
    }
  };

  const doClose = () => {
    if (!active || !open) return;
    try {
      const r = closeShiftAction(active.id, closeCounts, rupees(Number(closeCoins) || 0));
      setResult({ ...r, shiftId: open.id });
      setCloseCounts({});
      setCloseCoins('');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not close the shift', 'error');
    }
  };

  const closedShifts = shifts.filter((s) => s.closedAt).slice(0, 8);
  const resultShift = closing ? shifts.find((s) => s.id === closing.shiftId) : undefined;
  // Money the office took from this drawer may reach the counter only after the close; the server's answer then puts it right.
  const difference = resultShift?.difference ?? closing?.difference ?? 0;
  const result = closing && {
    ...closing, difference, expected: resultShift?.expected ?? closing.expected, counted: resultShift?.counted ?? closing.counted,
    status: difference === 0 ? 'match' : difference < 0 ? 'short' : 'excess',
  };
  const resultBills = resultShift ? bills.filter((b) => b.shiftId === resultShift.id) : [];
  const resultStaff = [...salesByStaff(resultBills).values()];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-5xl gap-4 p-4 lg:grid-cols-2">
        {result ? (
          <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200 lg:col-span-2">
            <h2 className="text-lg font-semibold">Shift closed</h2>
            <div
              className={`mt-3 rounded-xl p-4 text-center ${
                result.status === 'match'
                  ? 'bg-emerald-50 text-emerald-800'
                  : result.status === 'short'
                    ? 'bg-rose-50 text-rose-800'
                    : 'bg-amber-50 text-amber-900'
              }`}
            >
              <div className="text-sm font-medium">
                {result.status === 'match' ? 'Cash matches' : result.status === 'short' ? 'Cash is short' : 'Extra cash in the drawer'}
              </div>
              <div className="num text-3xl font-bold">
                {result.status === 'match' ? 'No difference' : formatINR(Math.abs(result.difference))}
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Expected" value={formatINR(result.expected)} />
              <Stat label="Counted" value={formatINR(result.counted)} />
              <Stat label="Closed by" value={name(resultShift?.closedBy)} />
              <Stat label="Bills in shift" value={String(resultBills.filter((b) => b.status === 'paid').length)} />
            </div>
            {resultStaff.length > 0 ? (
              <div className="mt-3 text-sm text-slate-600">
                Sales by salesperson:{' '}
                {resultStaff.map((r) => `${name(r.staffId)} ${formatINR(r.sales, true)}`).join(' · ')}
              </div>
            ) : null}
            <div className="mt-4">
              <Button tone="primary" onClick={() => setResult(null)}>
                Done
              </Button>
            </div>
          </div>
        ) : null}

        {!open && !result ? (
          <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Wallet size={20} /> Open the shift
            </h2>
            <p className="mt-1 mb-4 text-sm text-slate-500">
              Count the cash you start with (the float). {active ? `${active.name} opens this shift.` : ''}
            </p>
            <NoteCounter
              counts={floatCounts}
              coins={floatCoins}
              onChange={(c, coins) => {
                setFloatCounts(c);
                setFloatCoins(coins);
              }}
            />
            <Button tone="primary" className="mt-4 w-full py-3" onClick={doOpen}>
              Open shift
            </Button>
          </div>
        ) : null}

        {open ? (
          <>
            <div className="space-y-4">
              <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200">
                <h2 className="text-lg font-semibold">Shift open</h2>
                <p className="text-sm text-slate-500">
                  Opened by {name(open.openedBy)} at {formatTime(open.openedAt)} with {formatINR(open.openingFloat, true)}
                </p>
                {seesFigures && figures ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Stat label="Cash sales" value={formatINR(figures.cashSales, true)} />
                    <Stat label="Cash in / out" value={`${formatINR(figures.cashIn, true)} / ${formatINR(figures.cashOut, true)}`} />
                    <Stat label="UPI (not in drawer)" value={formatINR(nonCash.upi, true)} />
                    <Stat label="Expected in drawer" value={formatINR(expectedCash(figures), true)} />
                  </div>
                ) : (
                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                    <EyeOff size={16} /> Blind close: the expected cash is hidden from the counter staff.
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200">
                <h3 className="font-semibold">Cash in or out of the drawer</h3>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Button
                    tone={moveKind === 'out' ? 'primary' : 'secondary'}
                    onClick={() => {
                      setMoveKind('out');
                      setMoveReason(OUT_REASONS[0] ?? '');
                    }}
                  >
                    <ArrowUpFromLine size={15} /> Cash out
                  </Button>
                  <Button
                    tone={moveKind === 'in' ? 'primary' : 'secondary'}
                    onClick={() => {
                      setMoveKind('in');
                      setMoveReason(IN_REASONS[0] ?? '');
                    }}
                  >
                    <ArrowDownToLine size={15} /> Cash in
                  </Button>
                </div>
                <div className="mt-3 flex gap-2">
                  <input
                    inputMode="decimal"
                    className="num w-28 rounded-xl px-3 py-2 ring-1 ring-slate-300 outline-none focus:ring-brand-500"
                    placeholder="₹ amount"
                    value={moveAmount}
                    onChange={(e) => setMoveAmount(e.target.value.replace(/[^\d.]/g, ''))}
                  />
                  <select
                    className="flex-1 rounded-xl px-3 py-2 ring-1 ring-slate-300 outline-none focus:ring-brand-500"
                    value={moveReason}
                    onChange={(e) => setMoveReason(e.target.value)}
                  >
                    {(moveKind === 'out' ? OUT_REASONS : IN_REASONS).map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                  <Button onClick={doMove} disabled={!moveAmount}>
                    Save
                  </Button>
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  {cash
                    .filter((c) => c.shiftId === open.id)
                    .map((c) => (
                      <li key={c.id} className="flex justify-between text-slate-600">
                        <span>
                          {formatTime(c.at)} · {c.kind === 'out' ? 'Out' : 'In'}: {c.reason} ({name(c.staffId)})
                        </span>
                        <span className={`num ${c.kind === 'out' ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {c.kind === 'out' ? '−' : '+'}
                          {formatINR(c.amount, true)}
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            </div>

            <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200">
              <h2 className="text-lg font-semibold">Close the shift</h2>
              <p className="mt-1 mb-4 text-sm text-slate-500">Count every note in the drawer. The difference shows after you close.</p>
              <NoteCounter
                counts={closeCounts}
                coins={closeCoins}
                onChange={(c, coins) => {
                  setCloseCounts(c);
                  setCloseCoins(coins);
                }}
              />
              <Button tone="primary" className="mt-4 w-full py-3" onClick={doClose}>
                Close shift
              </Button>
            </div>
          </>
        ) : null}

        <div className="rounded-2xl bg-white p-5 ring-1 ring-slate-200 lg:col-span-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <History size={18} /> Past shifts
          </h3>
          {closedShifts.length === 0 ? <p className="mt-2 text-sm text-slate-500">No closed shifts yet.</p> : null}
          <table className="mt-2 w-full text-sm">
            <tbody>
              {closedShifts.map((s) => (
                <tr key={s.id} className="border-t border-slate-100">
                  <td className="py-2">{formatDateTime(s.openedAt)}</td>
                  <td className="py-2">
                    {name(s.openedBy)} → {name(s.closedBy)}
                  </td>
                  <td className="num py-2 text-right">{formatINR(s.counted ?? 0, true)} counted</td>
                  <td
                    className={`num py-2 text-right font-semibold ${
                      (s.difference ?? 0) === 0 ? 'text-emerald-700' : (s.difference ?? 0) < 0 ? 'text-rose-700' : 'text-amber-700'
                    }`}
                  >
                    {(s.difference ?? 0) === 0 ? 'matched' : `${(s.difference ?? 0) < 0 ? 'short' : 'excess'} ${formatINR(Math.abs(s.difference ?? 0))}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

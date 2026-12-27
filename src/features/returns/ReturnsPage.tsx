import { useMemo, useState } from 'react';
import { Printer, Undo2 } from 'lucide-react';
import { CameraButton } from '../../components/CameraScan';
import { Card, Page, Table, attempt, useChange, useMe, useSenior, type ModuleProps } from '../../components/kit';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { findByTag } from '../../data/cart';
import { LIVE } from '../../data/mode';
import { useCounter, useData } from '../../data/store';
import type { Bill, CreditNote, SalesReturn } from '../../data/types';
import { formatINR } from '../../domain/money';
import { RETURN_DAYS, refundTotal, returnAmount, withinReturnDays } from '../../domain/returns';
import { go, useRouteParam } from '../../lib/router';
import { formatDate, formatDateTime, printWithPage } from '../../lib/util';
import { theEngine } from '../../live/account';
import { CounterSelect, OldDatabaseNote, useOfficeCounters } from '../../live/OfficeCounter';
import { isCounter, useLive } from '../../live/engine';
import { Field, inputClass } from '../stockin/Field';
import { inEnglish } from '../../lang/say';

const REASONS = ['Size does not fit', 'Did not like it', 'Defect', 'Wrong pair given'];
const SETTLE = { credit_note: 'Credit note (exchange)', cash: 'Cash back', upi: 'UPI back', credit: 'Reduce udhaar' } as const;

/** Pairs come back against their bill. An exchange is a credit note used on the next bill. */
export function ReturnsPage({ notify }: ModuleProps) {
  const me = useMe();
  const senior = useSenior();
  const here = useData((s) => s.bills);
  const returns = useData((s) => s.salesReturns);
  /** Live: bills of other counters and old ones, asked from the server. */
  const [found, setFound] = useState<{ query: string; bills: Bill[]; returns: SalesReturn[] } | null>(null);
  const { busy, run } = useChange(notify);
  const bills = useMemo(() => (found ? [...here, ...found.bills.filter((b) => !here.some((x) => x.id === b.id))] : here), [here, found]);
  const notes = useData((s) => s.creditNotes);
  const variants = useData((s) => s.variants);
  const batches = useData((s) => s.batches);
  const fromBills = useRouteParam('bill');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(fromBills);
  const [done, setDone] = useState<{ ret: SalesReturn; note?: CreditNote } | null>(null);
  const bill = bills.find((b) => b.id === chosen && b.status === 'paid');

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (found?.query === q) return found.bills;
    if (q.length < 3) return [];
    const tag = findByTag(q, variants, batches);
    return bills
      .filter((b) => b.status === 'paid' && (b.billNo.includes(q) || b.customerMobile === q || (tag && b.lines.some((l) => l.batchId === tag.batch.id))))
      .slice(0, 8);
  }, [query, bills, variants, batches, found]);
  const search = () =>
    void run(async () => {
      const q = query.trim().toUpperCase();
      const answer = await theEngine().findBills(q, findByTag(q, variants, batches)?.batch.id);
      setFound({ query: q, ...answer });
      return answer.bills.length === 0 ? 'No bill found on the server' : `${answer.bills.length} bill(s) found`;
    });

  return (
    <Page icon={Undo2} title="Exchange and return" hint={`Within ${RETURN_DAYS} days with the bill. After that the owner or a manager decides.`}>
      <OldDatabaseNote />
      {bill ? (
        <ReturnForm
          key={bill.id}
          bill={bill}
          earlier={[...returns, ...(found?.returns ?? []).filter((r) => !returns.some((x) => x.id === r.id))].filter((r) => r.billId === bill.id)}
          senior={senior}
          staffId={me.id}
          notify={notify}
          onClose={() => setChosen(null)}
          onDone={(r) => {
            setChosen(null);
            setQuery('');
            setFound(null);
            setDone(r);
          }}
        />
      ) : (
        <Card>
          <div className="flex items-end gap-1">
            <Field className="flex-1" label="Find the bill: bill number, customer mobile, or scan the pair's tag">
              <input className={inputClass} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} />
            </Field>
            <CameraButton once onCode={setQuery} />
          </div>
          <div className="mt-2 space-y-1.5">
            {matches.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setChosen(b.id)}
                className="num flex w-full flex-wrap justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm ring-1 ring-slate-200 hover:ring-brand-400"
              >
                <span className="font-semibold">{b.billNo}</span>
                <span>{formatDateTime(b.billedAt)}</span>
                <span>{b.lines.reduce((a, l) => a + l.qty, 0)} pair(s)</span>
                <span className="font-semibold">{formatINR(b.total)}</span>
              </button>
            ))}
            {query.trim().length >= 3 && matches.length === 0 ? <p className="text-sm text-slate-500">No bill found{LIVE && found?.query !== query.trim().toUpperCase() ? ' on this device' : ''}.</p> : null}
            {LIVE && query.trim() && found?.query !== query.trim().toUpperCase() ? (
              <Button disabled={busy} onClick={search}>{busy ? 'Searching…' : 'Search old bills and other counters'}</Button>
            ) : null}
          </div>
        </Card>
      )}

      <h2 className="text-sm font-semibold text-slate-700">Returns</h2>
      <Table
        rows={returns}
        keyOf={(r) => r.id}
        empty="No returns yet."
        columns={[
          { head: 'Number', cell: (r) => <button type="button" className="num font-medium text-brand-700 hover:underline" onClick={() => setDone({ ret: r, ...noteOf(notes, r) })}>{r.returnNo}</button> },
          { head: 'Date', cell: (r) => formatDate(r.at) },
          { head: 'Bill', cell: (r) => <span className="num">{r.billNo}</span> },
          { head: 'Reason', cell: (r) => `${r.reason}${r.lines.some((l) => l.damaged) ? ' (damaged)' : ''}` },
          { head: 'Given as', cell: (r) => SETTLE[r.settle] },
          { head: 'Amount', right: true, cell: (r) => formatINR(r.total) },
          {
            head: 'Left on note', right: true,
            cell: (r) => {
              const n = notes.find((x) => x.returnId === r.id);
              return n ? formatINR(n.amount - n.used) : '';
            },
          },
        ]}
      />
      {done ? <DoneDialog {...done} onClose={() => setDone(null)} /> : null}
    </Page>
  );
}

const noteOf = (notes: readonly CreditNote[], r: SalesReturn) => {
  const note = notes.find((n) => n.returnId === r.id);
  return note ? { note } : {};
};

function useItemName() {
  const variants = useData((s) => s.variants);
  const designs = useData((s) => s.designs);
  return (variantId: string) => {
    const v = variants.find((x) => x.id === variantId);
    return `${designs.find((d) => d.id === v?.designId)?.name ?? 'Item'}, size ${v?.size ?? '?'}${v?.colour ? ` ${v.colour}` : ''}`;
  };
}

function ReturnForm({
  bill, earlier, senior, staffId, notify, onClose, onDone,
}: {
  bill: Bill;
  /** What already came back on this bill. */
  earlier: readonly SalesReturn[];
  senior: boolean;
  staffId: string;
  notify: ModuleProps['notify'];
  onClose: () => void;
  onDone: (r: { ret: SalesReturn; note?: CreditNote }) => void;
}) {
  const saveReturn = useData((s) => s.saveReturn);
  const itemName = useItemName();
  const [qty, setQty] = useState<Record<number, number>>({});
  const [damaged, setDamaged] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState(REASONS[0]!);
  const [settle, setSettle] = useState<SalesReturn['settle']>('credit_note');

  const already = (i: number) =>
    earlier.flatMap((r) => r.lines).filter((l) => l.billLine === i).reduce((a, l) => a + l.qty, 0);
  // Live, pairs can come back at another counter while this form is open, so never more than are left.
  const chosenQty = (i: number) => Math.min(qty[i] ?? 0, bill.lines[i]!.qty - already(i));
  const picked = bill.lines.map((_, i) => ({ billLine: i, qty: chosenQty(i), damaged: damaged[i] ?? false })).filter((p) => p.qty > 0);
  const total = refundTotal(picked.reduce((a, p) => a + returnAmount(bill.lines[p.billLine]!, already(p.billLine), p.qty).gross, 0));
  const onUdhaar = bill.payments.some((p) => p.mode === 'credit');
  const late = !withinReturnDays(bill.billedAt);
  const { office, counters } = useOfficeCounters(settle === 'cash');
  const [device, setDevice] = useState('');
  const deviceId = counters.find((d) => d.id === device)?.id ?? counters[0]?.id ?? '';
  const { busy, run } = useChange(notify);
  const save = () => {
    const input = { billId: bill.id, lines: picked, reason, settle, staffId };
    if (!LIVE) return void attempt(notify, () => onDone(saveReturn(input)));
    void run(async () => {
      if (office && !deviceId) throw new Error(settle === 'cash' ? 'No counter has an open shift, so there is no drawer to pay from' : 'Set up a counter first');
      const done = await theEngine().takeReturn({ ...input, ...(office ? { deviceId } : {}) });
      onDone(done);
      return `Return ${done.ret.returnNo} saved`;
    });
  };
  const options = (Object.keys(SETTLE) as SalesReturn['settle'][]).filter((s) => (s === 'credit' ? onUdhaar : s === 'credit_note' || senior));

  return (
    <Card title={`Bill ${bill.billNo}, ${formatDateTime(bill.billedAt)}`}>
      {late ? <p className="mb-2 text-sm font-medium text-amber-800">The {RETURN_DAYS} days are over{senior ? '. You can still accept it.' : ': ask the owner or a manager.'}</p> : null}
      <div className="space-y-2">
        {bill.lines.map((l, i) => {
          const left = l.qty - already(i);
          const n = chosenQty(i);
          return (
            <div key={i} className="flex flex-wrap items-center gap-3 rounded-xl p-2 ring-1 ring-slate-200">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{itemName(l.variantId)}</div>
                <div className="num text-xs text-slate-500">
                  {l.qty} × paid {formatINR(Math.round(l.gross / l.qty))}
                  {left < l.qty ? `, ${l.qty - left} already returned` : ''}
                </div>
              </div>
              {left > 0 ? (
                <>
                  <label className="flex items-center gap-1.5 text-sm">
                    Coming back
                    <select aria-label={`Pairs of ${itemName(l.variantId)} coming back`} className={`${inputClass} w-auto`} value={n} onChange={(e) => setQty({ ...qty, [i]: Number(e.target.value) })}>
                      {Array.from({ length: left + 1 }, (_, k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={damaged[i] ?? false} onChange={(e) => setDamaged({ ...damaged, [i]: e.target.checked })} />
                    Damaged, do not sell again
                  </label>
                </>
              ) : (
                <span className="text-xs text-slate-500">All returned</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Reason">
          <input className={inputClass} list="return-reasons" value={reason} onChange={(e) => setReason(e.target.value)} />
          <datalist id="return-reasons">
            {REASONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </Field>
        <Field label="Give back as" {...(senior ? {} : { hint: LIVE ? "Money back is given from the owner's or a manager's own login" : 'Money back needs the owner or a manager' })}>
          <select className={inputClass} value={settle} onChange={(e) => setSettle(e.target.value as SalesReturn['settle'])}>
            {options.map((s) => (
              <option key={s} value={s}>
                {SETTLE[s]}
              </option>
            ))}
          </select>
        </Field>
        {office ? <CounterSelect label={settle === 'cash' ? 'Cash from the drawer of' : 'Pairs taken back at'} counters={counters} value={deviceId} onChange={setDevice} /> : null}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="num text-lg font-bold">{formatINR(total)}</span>
        <div className="flex gap-2">
          <Button onClick={onClose}>Back</Button>
          <Button
            tone="primary"
            disabled={picked.length === 0 || busy}
            onClick={save}
          >
            {busy ? 'Saving…' : 'Take back'}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function DoneDialog({ ret, note, onClose }: { ret: SalesReturn; note?: CreditNote; onClose: () => void }) {
  const settings = useData((s) => s.settings);
  const itemName = useItemName();
  const setNoteNo = useCounter((s) => s.setCreditNoteNo);
  const setMobile = useCounter((s) => s.setCustomerMobile);
  const counter = useLive(isCounter);
  const paper = inEnglish(() => (
    <div className="mx-auto w-[72mm] bg-white font-mono text-[11px] leading-snug text-black">
      <div className="text-center">
        <div className="text-[14px] font-bold">{settings.businessName}</div>
        <div>{settings.address}</div>
        {settings.composition ? null : <div>GSTIN {settings.gstin}</div>}
        <div className="mt-1 font-bold">CREDIT NOTE</div>
      </div>
      <div className="mt-1 flex justify-between"><span>{ret.returnNo}</span><span>{formatDateTime(ret.at)}</span></div>
      <div>Against bill {ret.billNo}</div>
      <div className="my-1 border-t border-dashed border-black" />
      {ret.lines.map((l, i) => (
        <div key={i} className="flex justify-between gap-2">
          <span>{l.qty} × {itemName(l.variantId)} (GST {l.rate}%)</span>
          <span className="num">{formatINR(l.gross)}</span>
        </div>
      ))}
      <div className="my-1 border-t border-dashed border-black" />
      <div className="flex justify-between"><span>Value without GST</span><span className="num">{formatINR(ret.taxable)}</span></div>
      <div className="flex justify-between"><span>GST</span><span className="num">{formatINR(ret.tax)}</span></div>
      <div className="flex justify-between text-[14px] font-bold"><span>TOTAL</span><span className="num">{formatINR(ret.total)}</span></div>
      <div>{SETTLE[ret.settle]}</div>
      {note ? <div className="mt-1 text-center">Use it before {formatDate(note.expiresAt)} by showing this number.</div> : null}
    </div>
  ));
  return (
    <Modal
      title={`Return ${ret.returnNo}`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => printWithPage('margin: 0')}>
            <Printer size={16} /> Print
          </Button>
          {note && note.amount > note.used && (!LIVE || counter) ? (
            <Button
              tone="primary"
              onClick={() => {
                setNoteNo(note.no);
                if (ret.customerMobile) setMobile(ret.customerMobile);
                go('counter');
              }}
            >
              Bill the new pair
            </Button>
          ) : null}
        </div>
      }
    >
      {paper}
      <PrintPortal>{paper}</PrintPortal>
    </Modal>
  );
}

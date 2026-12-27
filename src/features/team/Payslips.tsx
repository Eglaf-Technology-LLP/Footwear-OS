import { useState } from 'react';
import { MessageCircle, Printer } from 'lucide-react';
import { Card, attempt, useChange, useMe, waLink, type Notify } from '../../components/kit';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { useData } from '../../data/store';
import { canSeePay, monthName, payslipText, type PayRun } from '../../data/team';
import { reverseSalary, useTeam } from '../../data/teamStore';
import { formatINR } from '../../domain/money';
import { isValidMobile, printWithPage } from '../../lib/util';
import { reverseSalaryLive } from '../../live/actions/team';
import { useDrawer } from '../../live/useDrawer';
import { Field, inputClass } from '../stockin/Field';

/** Salaries already paid: one person's, or everyone's for the owner. */
export function Payslips({ staffId, notify }: { staffId?: string; notify: Notify }) {
  const me = useMe();
  const staff = useData((s) => s.staff);
  const shop = useData((s) => s.settings.businessName);
  const allRuns = useTeam((s) => s.runs);
  const runs = allRuns.filter((r) => (!staffId || r.staffId === staffId) && canSeePay(me, r.staffId));
  const [open, setOpen] = useState<PayRun | null>(null);
  const [reason, setReason] = useState('');
  const { busy, run } = useChange(notify);
  const drawer = useDrawer('Cash back into the drawer of', open?.paidBy === 'drawer' && open.net > 0);
  const undo = async (r: PayRun) => {
    const message = 'Salary undone. It can be paid again.';
    const ok = LIVE ? await run(async () => (await reverseSalaryLive(r.id, reason, drawer.deviceId), message)) : attempt(notify, () => (reverseSalary(r.id, reason, me.id), message));
    if (ok) setOpen(null);
  };
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.name ?? 'Staff';
  const mobile = staff.find((s) => s.id === open?.staffId)?.mobile;
  const text = open ? payslipText(open, { name: nameOf(open.staffId) }, shop) : '';
  return (
    <Card title="Payslips">
      {runs.length === 0 ? <p className="text-sm text-slate-500">No salary paid yet</p> : null}
      <ul className="divide-y divide-slate-100">
        {runs.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className={r.reversed ? 'text-slate-400 line-through' : ''}>
              {staffId ? '' : `${nameOf(r.staffId)}, `}{monthName(r.month)} · {r.no} · <span className="num">{formatINR(r.net)}</span>
            </span>
            {r.reversed ? <span className="text-xs text-slate-500">Undone: {r.reversed.reason}</span> : <Button onClick={() => { setOpen(r); setReason(''); }}>Payslip</Button>}
          </li>
        ))}
      </ul>
      {open ? (
        <Modal title={`Payslip ${open.no}`} size="sm" onClose={() => setOpen(null)}>
          <pre className="rounded-xl bg-slate-50 p-3 font-sans text-sm whitespace-pre-wrap">{text}</pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => printWithPage('size: A5; margin: 12mm')}><Printer size={15} /> Print</Button>
            {mobile && isValidMobile(mobile) ? (
              <a className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium text-emerald-700 ring-1 ring-emerald-300" href={waLink(mobile, text)} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>
            ) : (
              <span className="self-center text-xs text-slate-500">Add a mobile in Settings to send it on WhatsApp</span>
            )}
          </div>
          {me.role === 'owner' ? (
            <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              {drawer.choice}
              <Field label="Paid by mistake? Reason" className="flex-1"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <Button tone="danger" disabled={busy} onClick={() => void undo(open)}>Undo salary</Button>
            </div>
          ) : null}
          <PrintPortal>
            <pre className="font-sans text-base whitespace-pre-wrap">{text}</pre>
            <p className="mt-12">Signature: ____________________</p>
          </PrintPortal>
        </Modal>
      ) : null}
    </Card>
  );
}

import { useState } from 'react';
import { Gift, MessageCircle, Plus, Printer } from 'lucide-react';
import { Page, useChange, useMe, useSenior, waLink, type ModuleProps, type Notify } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal, PrintPortal } from '../../components/ui';
import { useCounterWork, voucherLeft, voucherStatus, type GiftVoucher, type VoucherInput, type VoucherStatus } from '../../data/counterWork';
import { dayOf } from '../../data/period';
import { localDay, parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { printWithPage } from '../../lib/util';
import { makeVoucher, takeVoucherBack } from '../../live/actions/counterWork';
import { settingsAt } from '../../live/actions/orderWork';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { VoucherPaper, voucherText } from './VoucherPaper';

const STATUS: Record<VoucherStatus, string> = { open: 'Not used yet', part: 'Partly used', used: 'Used', expired: 'Expired', voided: 'Taken back' };
const WAYS = { cash: 'Cash', upi: 'UPI', card: 'Card' } as const;

/** Vouchers people buy as a gift. At the counter their number pays for a bill. */
export function VouchersPage({ notify }: ModuleProps) {
  const vouchers = useCounterWork((s) => s.vouchers);
  const notes = useData((s) => s.creditNotes);
  const [selling, setSelling] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const current = vouchers.find((v) => v.id === open);
  const columns: ReportColumn<GiftVoucher>[] = [
    { head: 'Voucher', value: (v) => v.no }, { head: 'Sold', kind: 'date', value: (v) => dayOf(v.at) }, { head: 'Bought by', value: (v) => [v.buyer, v.mobile].filter(Boolean).join(', ') },
    { head: 'Amount', kind: 'money', value: (v) => v.amount, total: true }, { head: 'Left', kind: 'money', value: (v) => voucherLeft(v, notes), total: true },
    { head: 'Use it by', kind: 'date', value: (v) => dayOf(v.expiresAt) }, { head: 'Status', value: (v) => STATUS[voucherStatus(v, notes)] },
  ];
  return (
    <Page icon={Gift} title="Gift vouchers" hint="The number pays for a bill at the counter, in the box for credit note, gift voucher or coupon. It is valid for one year." actions={<Button tone="primary" onClick={() => setSelling(true)}><Plus size={16} /> Sell a voucher</Button>}>
      <ReportTable title="Gift vouchers" file={`gift-vouchers-${localDay()}`} rows={vouchers} columns={columns} keyOf={(v) => v.id} onOpen={(v) => setOpen(v.id)} empty="No voucher was sold yet." />
      {selling ? <SellDialog notify={notify} onClose={() => setSelling(false)} onSold={(v) => { setSelling(false); setOpen(v.id); }} /> : null}
      {current ? <VoucherDialog voucher={current} notify={notify} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}

function Way({ value, onChange }: { value: VoucherInput['how']; onChange: (how: VoucherInput['how']) => void }) {
  return <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as VoucherInput['how'])}>{Object.entries(WAYS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>;
}

function SellDialog({ notify, onClose, onSold }: { notify: Notify; onClose: () => void; onSold: (v: GiftVoucher) => void }) {
  const me = useMe();
  const { busy, run } = useChange(notify);
  const [amount, setAmount] = useState('');
  const [buyer, setBuyer] = useState('');
  const [mobile, setMobile] = useState('');
  const [how, setHow] = useState<VoucherInput['how']>('cash');
  const [reference, setReference] = useState('');
  const sell = () =>
    void run(async () => {
      const rupees = parseRupees(amount);
      if (rupees === null) throw new Error('Enter an amount');
      const v = await makeVoucher({ amount: rupees, buyer, mobile, how, reference }, me.id);
      onSold(v);
      return `Gift voucher ${v.no} is saved`;
    });
  return (
    <Modal title="Sell a gift voucher" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={sell}>{busy ? 'Saving…' : 'Money taken, make the voucher'}</Button></div>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount" className="col-span-2"><RupeeInput autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <div className="col-span-2 flex gap-1.5">{[500, 1000, 2000, 5000].map((n) => <Button key={n} className="num flex-1 py-1.5" onClick={() => setAmount(String(n))}>₹{n}</Button>)}</div>
        <Field label="Bought by"><input className={inputClass} maxLength={100} value={buyer} onChange={(e) => setBuyer(e.target.value)} /></Field>
        <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={mobile} onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Paid by"><Way value={how} onChange={setHow} /></Field>
        {how === 'cash' ? null : <Field label="Reference"><input className={inputClass} maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
      </div>
      <p className="mt-3 text-xs text-slate-500">This is money we owe, not a sale. GST is charged on the bill when the voucher is used. The CA should confirm this for your shop.</p>
    </Modal>
  );
}

function VoucherDialog({ voucher: v, notify, onClose }: { voucher: GiftVoucher; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const senior = useSenior();
  const notes = useData((s) => s.creditNotes);
  const { busy, run } = useChange(notify);
  const [how, setHow] = useState<VoucherInput['how']>(v.how);
  const status = voucherStatus(v, notes);
  const back = () => {
    if (!window.confirm('Give the money back and close this voucher?')) return;
    void run(async () => { await takeVoucherBack(v.id, how, me.id); return `Gift voucher ${v.no} is taken back`; }).then((ok) => ok && onClose());
  };
  return (
    <Modal
      title={v.no} onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => printWithPage('margin: 0')}><Printer size={16} /> Print</Button>
          {v.mobile && status !== 'voided' ? <a className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700" target="_blank" rel="noreferrer" href={waLink(v.mobile, voucherText(v, settingsAt(v.locationId)))}><MessageCircle size={16} /> WhatsApp</a> : null}
          <Button tone="primary" onClick={onClose}>Done</Button>
        </div>
      }
    >
      <p className="mb-3 text-sm"><b>{STATUS[status]}</b>, <span className="num">{formatINR(voucherLeft(v, notes))} left</span></p>
      <div className="rounded-xl bg-slate-50 p-3"><VoucherPaper voucher={v} /></div>
      {senior && status === 'open' ? (
        <div className="mt-4 flex items-end gap-2 border-t border-slate-100 pt-3">
          <Field label="Sold by mistake: give the money back by" className="flex-1"><Way value={how} onChange={setHow} /></Field>
          <Button tone="danger" disabled={busy} onClick={back}>Take it back</Button>
        </div>
      ) : null}
      <PrintPortal><VoucherPaper voucher={v} /></PrintPortal>
    </Modal>
  );
}

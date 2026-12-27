import { useMemo, useState } from 'react';
import { MessageCircle, Printer } from 'lucide-react';
import { Card, PartySelect, useChange, useMe, waLink, type Notify } from '../../components/kit';
import { cellClass, PrintDialog } from '../../components/PrintDialog';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { DesignSearch, GroupTitle, SizeInputs } from '../../components/SizeGrid';
import { Button, Modal } from '../../components/ui';
import { designColours, nPairs, variantLabel } from '../../data/lots';
import { LIVE } from '../../data/mode';
import { dayOf } from '../../data/period';
import { localDay } from '../../data/purchase';
import { buyText, ORDER_STATUS, orderStates, orderStatus, type BuyLine, type OrderState, type PlacedOrder } from '../../data/reorder';
import { useReorder } from '../../data/reorderStore';
import { useData } from '../../data/store';
import { formatDate, isValidMobile } from '../../lib/util';
import { closeVendorOrder } from '../../live/actions/stock';
import { saveVendorOrder } from '../../live/actions/stockPlus';
import { Loaded, type View } from '../../live/period';
import { Field, inputClass } from '../stockin/Field';
import { inEnglish } from '../../lang/say';

const day = (d: string) => formatDate(`${d}T12:00:00`);
const poNo = (o: PlacedOrder) => `PO-${o.no ?? '?'}`;

/** Orders to vendors: number, day expected, what came and what is still to come. */
export function VendorOrders({ view, start, notify }: { view: View<PlacedOrder[]>; start: readonly BuyLine[]; notify: Notify }) {
  return <Loaded view={view}>{(placed) => <Orders placed={placed} start={start} notify={notify} />}</Loaded>;
}

function Orders({ placed, start, notify }: { placed: readonly PlacedOrder[]; start: readonly BuyLine[]; notify: Notify }) {
  const { batches, purchases } = useData();
  const [show, setShow] = useState<'open' | 'late' | 'all'>('open');
  const [open, setOpen] = useState<string | null>(null);
  const states = useMemo(() => orderStates(placed, batches, purchases), [placed, batches, purchases]);
  const today = localDay();
  const late = states.filter((s) => orderStatus(s, today) === 'late').length;
  const rows = states.filter((s) => show === 'all' || (show === 'open' ? s.due > 0 : orderStatus(s, today) === 'late'));
  const sum = (s: OrderState, k: 'qty' | 'got' | 'due') => s.lines.reduce((a, l) => a + l[k], 0);
  const columns: ReportColumn<OrderState>[] = [
    { head: 'No.', value: (s) => poNo(s.order) }, { head: 'Date', kind: 'date', value: (s) => dayOf(s.order.at) }, { head: 'Vendor', value: (s) => s.order.vendor },
    { head: 'Expected', kind: 'date', value: (s) => s.order.dueOn ?? '' },
    { head: 'Ordered', kind: 'number', value: (s) => sum(s, 'qty'), total: true }, { head: 'Received', kind: 'number', value: (s) => sum(s, 'got'), total: true }, { head: 'To come', kind: 'number', value: (s) => s.due, total: true },
    { head: 'State', value: (s) => ORDER_STATUS[orderStatus(s, today)], show: (s) => <span className={orderStatus(s, today) === 'late' ? 'font-semibold text-rose-700' : ''}>{ORDER_STATUS[orderStatus(s, today)]}</span> },
    { head: 'Note', value: (s) => s.order.note ?? '' },
  ];
  const opened = states.find((s) => s.order.id === open);
  return (
    <>
      <NewOrder start={start} notify={notify} />
      <ReportTable title="Orders to vendors" file={`vendor-orders-${today}`} rows={rows} columns={columns} keyOf={(s) => s.order.id} onOpen={(s) => setOpen(s.order.id)} empty={show === 'late' ? 'No order is late.' : 'No order is open.'}>
        <select aria-label="Which orders" className={`${inputClass} !w-44`} value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
          <option value="open">Still to come</option><option value="late">Late ({late})</option><option value="all">All orders</option>
        </select>
      </ReportTable>
      <p className="text-xs text-slate-500">When a delivery of the same vendor is entered in Stock in, it is taken off the oldest order for that size.</p>
      {opened ? <OrderDialog s={opened} notify={notify} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function NewOrder({ start, notify }: { start: readonly BuyLine[]; notify: Notify }) {
  const me = useMe();
  const { designs, variants, parties } = useData();
  const named = parties.filter((p) => p.name === start[0]?.vendor && (p.kind === 'vendor' || p.kind === 'karigar'));
  const [vendorId, setVendorId] = useState(named.length === 1 ? named[0]!.id : '');
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(start.map((l) => [l.variantId, l.qty])));
  const groups = useMemo(() => designColours(designs, variants), [designs, variants]);
  const [shown, setShown] = useState<string[]>(() => groups.filter((g) => g.variants.some((v) => qty[v.id])).map((g) => g.key));
  const [dueOn, setDueOn] = useState('');
  const [note, setNote] = useState('');
  const { busy, run } = useChange(notify);
  const vendor = parties.find((p) => p.id === vendorId);
  const lines: BuyLine[] = Object.entries(qty).filter(([, n]) => n > 0).map(([variantId, n]) => ({ variantId, qty: n, vendor: vendor?.name ?? '' }));
  const pairs = lines.reduce((a, l) => a + l.qty, 0);
  const save = () => run(async () => {
    if (!vendor) throw new Error('Choose the vendor');
    if (pairs === 0) throw new Error('Enter the pairs');
    const more = { vendorId, ...(dueOn ? { dueOn } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
    const no = LIVE ? await saveVendorOrder(vendorId, lines, dueOn, note.trim()) : useReorder.getState().placeOrder(vendor.name, lines, me.id, more).no;
    setQty({});
    setShown([]);
    setDueOn('');
    setNote('');
    return `PO-${no} saved. Open it below to print it or send it by WhatsApp.`;
  });
  return (
    <Card title="New order to a vendor">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Vendor or karigar"><PartySelect label="Vendor of the order" kinds={['vendor', 'karigar']} value={vendorId} onChange={setVendorId} /></Field>
          <Field label="Expected on (optional)"><input type="date" className={inputClass} min={localDay()} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <Field label="Note to the vendor (optional)"><input className={inputClass} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <DesignSearch label="Add a design to the order" notify={notify} onPick={(g) => setShown((s) => (s.includes(g.key) ? s : [...s, g.key]))} />
        {shown.flatMap((k) => groups.filter((g) => g.key === k)).map((g) => (
          <div key={g.key} className="flex flex-wrap items-center gap-3">
            <div className="w-56"><GroupTitle group={g} /></div>
            <SizeInputs variants={g.variants} label="Order" value={(id) => qty[id] ?? 0} onChange={(id, n) => setQty((q) => ({ ...q, [id]: n }))} />
          </div>
        ))}
        <div className="flex justify-end"><Button tone="primary" disabled={busy || pairs === 0 || !vendorId} onClick={() => void save()}>{busy ? 'Saving…' : `Save order${pairs ? ` of ${nPairs(pairs)}` : ''}`}</Button></div>
      </div>
    </Card>
  );
}

function OrderDialog({ s, notify, onClose }: { s: OrderState; notify: Notify; onClose: () => void }) {
  const me = useMe();
  const { designs, variants, parties, settings } = useData();
  const [printing, setPrinting] = useState(false);
  const { busy, run } = useChange(notify);
  const o = s.order;
  const vendor = parties.find((p) => (o.vendorId ? p.id === o.vendorId : p.name === o.vendor && (p.kind === 'vendor' || p.kind === 'karigar')));
  const part = s.due > 0 && s.lines.some((l) => l.got > 0);
  // Once a part came, the message asks for the rest only.
  const wanted = s.lines.map((l) => ({ variantId: l.variantId, qty: part ? l.due : l.qty, vendor: o.vendor })).filter((l) => l.qty > 0);
  const text = [`${poNo(o)} of ${formatDate(o.at)}${part ? ', still to come' : ''}`, buyText(wanted, designs, variants, settings.businessName), ...(o.dueOn ? [`Needed by ${day(o.dueOn)}`] : []), ...(o.note ? [o.note] : [])].join('\n');
  const mobile = vendor?.mobile ?? '';
  const link = isValidMobile(mobile) ? waLink(mobile, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;
  const close = () => run(async () => {
    if (LIVE) await closeVendorOrder(o.id);
    else useReorder.getState().closePlaced(o.id, me.id);
    onClose();
    return 'Closed. The pairs are no longer expected.';
  });
  if (printing) {
    return (
      <PrintDialog title={`Order ${poNo(o)}`} onClose={() => setPrinting(false)}>{inEnglish(() => <>
        <h1 className="text-base font-bold">{settings.businessName}</h1>
        <p>{settings.address}{settings.gstin ? ` · GSTIN ${settings.gstin}` : ''}</p>
        <h2 className="mt-3 text-sm font-bold">Purchase order {poNo(o)}</h2>
        <p className="mb-2">To {o.vendor}{vendor?.address ? `, ${vendor.address}` : ''}. Date {formatDate(o.at)}.{o.dueOn ? ` Needed by ${day(o.dueOn)}.` : ''}</p>
        <table className="w-full border-collapse">
          <thead><tr>{['Design no.', 'Design', 'Colour', 'Size', 'Pairs'].map((h) => <th key={h} className={cellClass}>{h}</th>)}</tr></thead>
          <tbody>
            {s.lines.map((l) => {
              const v = variants.find((x) => x.id === l.variantId);
              const d = designs.find((x) => x.id === v?.designId);
              return <tr key={l.variantId}><td className={cellClass}>{d?.designNo}</td><td className={cellClass}>{d?.name}</td><td className={cellClass}>{v?.colour}</td><td className={cellClass}>{v?.size}</td><td className={`${cellClass} text-right`}>{l.qty}</td></tr>;
            })}
            <tr className="font-bold"><td className={cellClass} colSpan={4}>Total</td><td className={`${cellClass} text-right`}>{s.lines.reduce((a, l) => a + l.qty, 0)}</td></tr>
          </tbody>
        </table>
        {o.note ? <p className="mt-2">{o.note}</p> : null}
        <p className="mt-10">For {settings.businessName}</p>
      </>)}</PrintDialog>
    );
  }
  return (
    <Modal title={`Order ${poNo(o)} to ${o.vendor}`} size="lg" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p>{formatDate(o.at)}. {ORDER_STATUS[orderStatus(s, localDay())]}.{o.dueOn ? ` Expected ${day(o.dueOn)}.` : ''}{o.note ? ` ${o.note}` : ''}</p>
        <table className="num w-full">
          <thead className="text-xs text-slate-500"><tr>{['Item', 'Ordered', 'Received', 'To come'].map((h, i) => <th key={h} className={`py-1 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={l.variantId} className="border-t border-slate-100"><td className="py-1">{variantLabel(l.variantId, designs, variants)}</td><td className="text-right">{l.qty}</td><td className="text-right">{l.got}</td><td className="text-right font-semibold">{l.due}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setPrinting(true)}><Printer size={16} /> Print</Button>
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"><MessageCircle size={16} /> {part ? 'Ask for the rest' : 'WhatsApp'}</a>
          {s.due > 0 ? <Button disabled={busy} onClick={() => void close()}>Rest is not coming</Button> : null}
        </div>
      </div>
    </Modal>
  );
}

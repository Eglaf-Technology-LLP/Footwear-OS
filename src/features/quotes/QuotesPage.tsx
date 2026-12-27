import { useMemo, useState } from 'react';
import { Copy, FileText, Plus, Printer, ShoppingCart, X } from 'lucide-react';
import { Page, PartySelect, Tabs, useChange, useMe, type ModuleProps } from '../../components/kit';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import { Button, Modal } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { dayOf } from '../../data/period';
import { localDay, parseRupees } from '../../data/purchase';
import { goodUntil, itemText, quoteFor, quoteStatus, type Quote, type QuoteInput, type QuoteStatus } from '../../data/quotes';
import { quotesWithBills, useSelling } from '../../data/sellingStore';
import { useCounter, useData } from '../../data/store';
import { formatINR } from '../../domain/money';
import { compareSizes } from '../../domain/sizes';
import { matchesWords, parseQuery, searchText } from '../../lib/search';
import { go } from '../../lib/router';
import { dropQuote, makeQuote } from '../../live/actions/selling';
import { isCounter, useLive } from '../../live/engine';
import { Field, RupeeInput, inputClass } from '../stockin/Field';
import { QuoteLink, QuotePaper } from './QuotePaper';

const STATUS: Record<QuoteStatus, string> = { open: 'Open', over: 'Date is over', billed: 'Billed', cancelled: 'Cancelled' };

export function useQuotes(): Quote[] {
  const quotes = useSelling((s) => s.quotes);
  const extras = useSelling((s) => s.extras);
  const bills = useData((s) => s.bills);
  return useMemo(() => quotesWithBills(quotes, extras, bills), [quotes, extras, bills]);
}

/** Offers of a price until a date. No stock and no money moves until the counter makes the bill. */
export function QuotesPage({ notify }: ModuleProps) {
  const quotes = useQuotes();
  const parties = useData((s) => s.parties);
  const counter = useLive(isCounter) || !LIVE;
  const setCart = useCounter.setState;
  const today = localDay();
  const [list, setList] = useState<'open' | 'all'>('open');
  const [open, setOpen] = useState<string | null>(null);
  const [paper, setPaper] = useState<Quote | null>(null);
  const [making, setMaking] = useState<QuoteInput | null>(null);
  const shown = quotes.filter((q) => list === 'all' || quoteStatus(q, today) === 'open');
  const current = quotes.find((q) => q.id === open);
  const columns: ReportColumn<Quote>[] = [
    { head: 'Number', value: (q) => q.no },
    { head: 'Date', kind: 'date', value: (q) => dayOf(q.at) },
    { head: 'For', value: (q) => quoteFor(q, parties).name },
    { head: 'Pairs', kind: 'number', value: (q) => q.lines.reduce((a, l) => a + l.qty, 0) },
    { head: 'Total', kind: 'money', value: (q) => q.total },
    { head: 'Good until', kind: 'date', value: (q) => q.validUntil },
    { head: 'Status', value: (q) => STATUS[quoteStatus(q, today)] + (q.billNo ? `, ${q.billNo}` : '') },
  ];
  return (
    <Page icon={FileText} title="Quotations" hint="A price offered until a date. It is not a tax invoice, and no pairs are kept aside." actions={<Button tone="primary" onClick={() => setMaking({ validUntil: goodUntil(today), lines: [] })}><Plus size={16} /> New quotation</Button>}>
      <Tabs value={list} onChange={setList} options={[{ id: 'open', label: 'Open' }, { id: 'all', label: 'All' }]} />
      <ReportTable title="Quotations" file={`quotations-${today}`} rows={shown} columns={columns} keyOf={(q) => q.id} onOpen={(q) => setOpen(q.id)} empty={list === 'open' ? 'No open quotation.' : 'No quotation yet.'} />
      {current && !paper ? (
        <QuoteDialog
          quote={current} notify={notify} onClose={() => setOpen(null)} onPrint={() => setPaper(current)}
          onCopy={() => {
            const { partyId, name, mobile, note } = current;
            setOpen(null);
            setMaking({ validUntil: goodUntil(today), lines: current.lines, ...(partyId ? { partyId } : {}), ...(name ? { name } : {}), ...(mobile ? { mobile } : {}), ...(note ? { note } : {}) });
          }}
          {...(counter ? { onBill: () => { setCart({ quoteToBill: current.id }); go('counter'); } } : {})}
        />
      ) : null}
      {paper ? <QuotePaper quote={paper} onClose={() => setPaper(null)} /> : null}
      {making ? <QuoteForm start={making} notify={notify} onClose={() => setMaking(null)} onSaved={(q) => { setMaking(null); setOpen(q.id); }} /> : null}
    </Page>
  );
}

function QuoteDialog({ quote, notify, onClose, onPrint, onCopy, onBill }: { quote: Quote; notify: ModuleProps['notify']; onClose: () => void; onPrint: () => void; onCopy: () => void; onBill?: () => void }) {
  const me = useMe();
  const data = useData();
  const { busy, run } = useChange(notify);
  const status = quoteStatus(quote, localDay());
  const alive = status === 'open' || status === 'over';
  return (
    <Modal
      title={`Quotation ${quote.no}`} size="lg" onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {alive ? <Button tone="ghost" className="mr-auto text-rose-700" disabled={busy} onClick={() => { if (window.confirm(`Cancel quotation ${quote.no}?`)) void run(async () => { await dropQuote(quote.id, me.id); return `${quote.no} cancelled`; }); }}>Cancel it</Button> : null}
          <Button onClick={onCopy}><Copy size={16} /> Copy to a new one</Button>
          <Button onClick={onPrint}><Printer size={16} /> Print</Button>
          <QuoteLink quote={quote} />
          {alive && onBill ? <Button tone="primary" onClick={onBill}><ShoppingCart size={16} /> Bill it now</Button> : null}
        </div>
      }
    >
      <div className="space-y-2 text-sm">
        <p><b>{quoteFor(quote, data.parties).name}</b> · {STATUS[status]}{quote.billNo ? `, bill ${quote.billNo}` : ''}</p>
        <ul className="num divide-y divide-slate-100">
          {quote.lines.map((l, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span>{itemText(l.variantId, data)}</span><span>{l.qty} × {formatINR(l.rate)}</span></li>)}
        </ul>
        <p className="num flex justify-between font-semibold"><span>Total</span><span>{formatINR(quote.total)}</span></p>
        {quote.note ? <p>Note: {quote.note}</p> : null}
        {status === 'over' ? <p className="text-amber-800">The date is over. It can still be billed, by the prices and rules of today.</p> : null}
        {alive && !onBill ? <p className="text-slate-600">The bill is made on a counter: open Quotations there.</p> : null}
      </div>
    </Modal>
  );
}

interface Typed { variantId: string; qty: string; rate: string }

/** From the office, or changed from an old one. The counter also makes one from its cart. */
export function QuoteForm({ start, notify, onClose, onSaved }: { start: QuoteInput; notify: ModuleProps['notify']; onClose: () => void; onSaved: (q: Quote) => void }) {
  const me = useMe();
  const data = useData();
  const { busy, run } = useChange(notify);
  const [f, setF] = useState(start);
  const [lines, setLines] = useState<Typed[]>(() => start.lines.map((l) => ({ variantId: l.variantId, qty: String(l.qty), rate: String(l.rate / 100) })));
  const [query, setQuery] = useState('');
  const found = useMemo(() => {
    if (query.trim().length < 2) return [];
    const q = parseQuery(query);
    return data.designs.filter((d) => matchesWords(q, searchText([d.name, d.designNo, d.category, d.occasion, d.searchTerms]))).slice(0, 6)
      .flatMap((d) => data.variants.filter((v) => v.designId === d.id && (!q.size || v.size.toUpperCase() === q.size)).sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size)));
  }, [query, data.designs, data.variants]);
  const change = (i: number, patch: Partial<Typed>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const paise = (l: Typed) => parseRupees(l.rate) ?? 0;
  const total = lines.reduce((a, l) => a + paise(l) * (Number(l.qty) || 0), 0);
  const save = () =>
    void run(async () => {
      const q = await makeQuote({ ...f, lines: lines.map((l) => ({ variantId: l.variantId, qty: Number(l.qty), rate: paise(l) })) }, me.id);
      onSaved(q);
      return `Quotation ${q.no} saved`;
    });
  return (
    <Modal title="New quotation" size="lg" onClose={onClose} footer={<div className="flex items-center justify-between gap-3"><span className="num font-semibold">{formatINR(total)}{data.settings.priceMode === 'exclusive' ? ' before GST' : ''}</span><Button tone="primary" disabled={busy || lines.length === 0} onClick={save}>{busy ? 'Saving…' : 'Save quotation'}</Button></div>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Saved customer"><PartySelect label="Saved customer" kinds={['customer', 'retailer']} value={f.partyId ?? ''} onChange={(id) => { const { partyId: _, ...rest } = f; setF(id ? { ...rest, partyId: id } : rest); }} /></Field>
          <Field label="Good until"><input type="date" min={localDay()} className={inputClass} value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
          {f.partyId ? null : (
            <>
              <Field label="Name"><input className={inputClass} maxLength={100} value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={f.mobile ?? ''} onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, '') })} /></Field>
            </>
          )}
          <Field label="Note on the paper" className="sm:col-span-2"><input className={inputClass} maxLength={300} value={f.note ?? ''} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <Field label="Add an item: name, design number or size"><input className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} /></Field>
        {found.length > 0 ? (
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
            {found.map((v) => <button key={v.id} type="button" className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-medium hover:bg-indigo-100" onClick={() => setLines([...lines, { variantId: v.id, qty: '1', rate: String(v.listPrice / 100) }])}>{itemText(v.id, data)} · {formatINR(v.listPrice, true)}</button>)}
          </div>
        ) : null}
        <ul className="space-y-2">
          {lines.map((l, i) => {
            const list = data.variants.find((v) => v.id === l.variantId)?.listPrice ?? 0;
            return (
              <li key={i} className="grid grid-cols-[1fr_70px_110px_auto] items-center gap-2 text-sm">
                <span>{itemText(l.variantId, data)}{paise(l) > 0 && paise(l) < list ? <span className="block text-xs text-amber-800">{Math.round(((list - paise(l)) * 1000) / list) / 10}% under the price of today. At the counter it needs the usual approval.</span> : null}</span>
                <input aria-label={`Pairs of line ${i + 1}`} inputMode="numeric" className={inputClass} value={l.qty} onChange={(e) => change(i, { qty: e.target.value.replace(/\D/g, '') })} />
                <RupeeInput aria-label={`Price of line ${i + 1}`} value={l.rate} onChange={(e) => change(i, { rate: e.target.value })} />
                <button type="button" aria-label={`Remove line ${i + 1}`} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" onClick={() => setLines(lines.filter((_, k) => k !== i))}><X size={16} /></button>
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}

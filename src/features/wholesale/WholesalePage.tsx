import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { attempt, Page, Table, Tabs, useMe, type ModuleProps } from '../../components/kit';
import { Button, Stat } from '../../components/ui';
import { LIVE } from '../../data/mode';
import { useData } from '../../data/store';
import { ORDER_LABEL, orderStatus, pendingByVariant, sentByVariant, type SalesOrder } from '../../data/wholesale';
import { useWholesale } from '../../data/wholesaleStore';
import { formatINR } from '../../domain/money';
import { formatDate } from '../../lib/util';
import { Invoices } from './Invoices';
import { NewOrder } from './NewOrder';
import { OrderDetail } from './OrderDetail';
import { PriceLists } from './PriceLists';
import { useInvoices } from './useOwed';

type Tab = 'orders' | 'new' | 'invoices' | 'lists' | 'old';

export function WholesalePage({ notify }: ModuleProps) {
  const me = useMe();
  const parties = useData((s) => s.parties);
  const bills = useInvoices();
  const returns = useData((s) => s.salesReturns);
  const { orders, dispatches, syncCommission } = useWholesale();
  const [tab, setTab] = useState<Tab>('orders');
  const [openId, setOpenId] = useState<string | null>(null);

  // A bill can be cancelled or returned on other pages; the broker's commission follows it. Live, the server does it.
  useEffect(() => {
    if (LIVE) return;
    attempt(notify, () => syncCommission(me.id));
  }, [bills, returns, syncCommission, me.id, notify]);

  const current = orders.find((o) => o.id === openId);
  if (current) return <OrderDetail order={current} notify={notify} onBack={() => setOpenId(null)} />;

  const sent = (o: SalesOrder) => sentByVariant(o.id, dispatches, bills);
  const status = (o: SalesOrder) => orderStatus(o, sent(o));
  const isOpen = (o: SalesOrder) => ['open', 'part'].includes(status(o));
  const open = orders.filter(isOpen);
  const left = (o: SalesOrder) => pendingByVariant(o, sent(o));
  const leftPairs = open.reduce((a, o) => a + [...left(o).values()].reduce((x, n) => x + n, 0), 0);
  const leftValue = open.reduce((a, o) => a + o.lines.reduce((x, l) => x + l.rate * (left(o).get(l.variantId) ?? 0), 0), 0);

  return (
    <Page icon={Truck} title="Wholesale" hint="Rates are per pair without GST.">
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { id: 'orders', label: `Orders (${open.length})` }, { id: 'new', label: 'New order' }, { id: 'invoices', label: 'Sent' },
          { id: 'lists', label: 'Price lists' }, { id: 'old', label: 'Finished orders' },
        ]}
      />
      {tab === 'orders' || tab === 'old' ? (
        <>
          {tab === 'orders' ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Stat label="Pairs still to send" value={String(leftPairs)} />
              <Stat label="Their value, without GST" value={formatINR(leftValue, true)} />
            </div>
          ) : null}
          <Table
            rows={tab === 'orders' ? open : orders.filter((o) => !isOpen(o))}
            keyOf={(o) => o.id}
            empty={tab === 'orders' ? 'No open orders. Start with New order.' : 'Nothing finished yet.'}
            columns={[
              { head: 'No.', cell: (o) => <span className="whitespace-nowrap font-medium">{o.no}</span> },
              { head: 'Retailer', cell: (o) => <span className="block min-w-32">{parties.find((p) => p.id === o.partyId)?.name}</span> },
              { head: 'Pairs', right: true, cell: (o) => o.lines.reduce((a, l) => a + l.qty, 0) },
              { head: 'Sent', right: true, cell: (o) => [...sent(o).values()].reduce((a, n) => a + n, 0) },
              { head: 'Status', cell: (o) => <span className="whitespace-nowrap">{ORDER_LABEL[status(o)]}</span> },
              { head: 'Send by', cell: (o) => <span className="whitespace-nowrap">{o.dueOn ? formatDate(o.dueOn) : '—'}</span> },
              { head: '', cell: (o) => <Button aria-label={`Open ${o.no}`} onClick={() => setOpenId(o.id)}>Open</Button> },
            ]}
          />
        </>
      ) : null}
      {tab === 'new' ? (
        <NewOrder
          notify={notify}
          onSaved={(id) => {
            setTab('orders');
            setOpenId(id);
          }}
        />
      ) : null}
      {tab === 'invoices' ? <Invoices notify={notify} /> : null}
      {tab === 'lists' ? <PriceLists notify={notify} /> : null}
    </Page>
  );
}

import { useMemo, useState } from 'react';
import { Download, Pencil, Trash2 } from 'lucide-react';
import { Card, Table, attempt, downloadFile, toCsv, useMe, type Notify } from '../../components/kit';
import { Button, Modal, Stat } from '../../components/ui';
import { factsFor, isSenior, openMoney, openNotes } from '../../data/customers';
import { deleteCustomer, personalDataRows, recordConsent, unlinkedBills, useCustomers } from '../../data/customersStore';
import { allVouchers } from '../../data/books';
import { itemLabel } from '../../data/online';
import { useData } from '../../data/store';
import type { Party } from '../../data/types';
import { formatINR } from '../../domain/money';
import { daysSince, formatDate } from '../../lib/util';
import { CustomerForm } from './CustomerForm';

export function CustomerProfile({ customer, notify, onGone }: { customer: Party; notify: Notify; onGone: () => void }) {
  const me = useMe();
  const senior = isSenior(me.role);
  const data = useData();
  const store = useCustomers();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const facts = useMemo(() => factsFor(customer, data, unlinkedBills(store)), [customer, data, store]);
  const notes = openNotes(data.creditNotes, facts);
  const money = useMemo(() => openMoney(allVouchers(data), customer.id), [data, customer.id]);
  const answered = store.consents.find((c) => c.customerId === customer.id);
  const who = data.staff.find((s) => s.id === answered?.staffId)?.name;
  const returnedOf = (billId: string) => facts.returns.filter((r) => r.billId === billId).reduce((a, r) => a + r.total, 0);

  return (
    <section aria-label={`Customer ${customer.name}`} className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{customer.name}</h2>
            <p className="num text-sm text-slate-600">
              {customer.mobile}
              {customer.birthday ? ` · birthday ${formatDate(customer.birthday).replace(/ \d{4}$/, '')}` : ''}
            </p>
          </div>
          <Button onClick={() => setEditing(true)}>
            <Pencil size={15} /> Change
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {Object.entries(customer.sizes ?? {}).map(([name, size]) => (
            <span key={name} className="rounded-full bg-indigo-50 px-3 py-1 text-sm text-indigo-900">
              {name}: size <b>{size}</b>
            </span>
          ))}
          {Object.keys(customer.sizes ?? {}).length === 0 ? <span className="text-sm text-slate-500">No family sizes yet. Ask, and next time you can bring the right pair at once.</span> : null}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Points" value={String(facts.points.balance)} hint={`earned ${facts.points.earned}, used ${facts.points.used}`} />
        <Stat label="Bought so far" value={formatINR(facts.spent, true)} hint={`${facts.bills.length} bill(s), less returns`} />
        <Stat label="Last visit" value={facts.lastSeen ? formatDate(facts.lastSeen) : 'Never'} {...(facts.lastSeen ? { hint: `${daysSince(facts.lastSeen)} day(s) ago` } : {})} />
        <Stat label="Credit notes open" value={formatINR(notes.reduce((a, n) => a + n.amount - n.used, 0), true)} hint={notes.map((n) => `${n.no} till ${formatDate(n.expiresAt)}`).join(', ') || 'none'} />
      </div>
      {money.map((m) => (
        <p key={m.account} className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          {m.name}: <b className="num">{formatINR(Math.abs(m.amount))}</b> {m.amount > 0 ? 'to receive from this customer' : 'with us for this customer'}
        </p>
      ))}

      <Card title="WhatsApp messages from the shop">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-700">
            {customer.marketingConsent ? 'Said yes to messages' : customer.consentAt ? 'Does not want messages' : 'Not asked yet'}
            {customer.consentAt ? ` on ${formatDate(customer.consentAt)}` : ''}
            {who ? `, written by ${who}` : ''}
          </p>
          {customer.marketingConsent ? (
            <Button onClick={() => attempt(notify, () => (recordConsent(customer.id, false, me.id), 'Messages stopped for this customer'))}>Stop messages</Button>
          ) : (
            <Button tone="success" onClick={() => attempt(notify, () => (recordConsent(customer.id, true, me.id), 'Yes to messages saved'))}>Customer said yes</Button>
          )}
        </div>
      </Card>

      <Table
        rows={facts.bills}
        keyOf={(b) => b.id}
        empty="No bill with this mobile number yet"
        columns={[
          { head: 'Date', cell: (b) => <span className="whitespace-nowrap">{formatDate(b.billedAt)}</span> },
          { head: 'Bill', cell: (b) => <span className="num whitespace-nowrap">{b.billNo}</span> },
          { head: 'Bought', cell: (b) => <span className="block min-w-40">{b.lines.map((l) => `${itemLabel(data, l.variantId)}${l.qty > 1 ? ` × ${l.qty}` : ''}`).join('; ')}</span> },
          { head: 'Paid', right: true, cell: (b) => (
            <>
              {formatINR(b.total, true)}
              {returnedOf(b.id) ? <span className="block text-xs text-rose-700">returned {formatINR(returnedOf(b.id), true)}</span> : null}
            </>
          ) },
        ]}
      />

      {senior ? (
        <Card title="If the customer asks about their data">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => attempt(notify, () => downloadFile(`customer-${customer.mobile ?? customer.id}.csv`, toCsv(personalDataRows(customer.id, me.id))))}>
              <Download size={15} /> Give them their data
            </Button>
            <Button onClick={() => setDeleting(true)}>
              <Trash2 size={15} /> Delete on request
            </Button>
          </div>
        </Card>
      ) : null}

      {editing ? <CustomerForm customer={customer} notify={notify} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} /> : null}
      {deleting ? (
        <Modal
          title={`Delete ${customer.name}?`}
          size="sm"
          onClose={() => setDeleting(false)}
          footer={
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDeleting(false)}>Keep</Button>
              <Button
                tone="danger"
                onClick={() => {
                  const ok = attempt(notify, () => (deleteCustomer(customer.id, me.id), 'Customer deleted. The bills stay for tax.'));
                  setDeleting(false);
                  if (ok) onGone();
                }}
              >
                Delete customer
              </Button>
            </div>
          }
        >
          <p className="text-sm text-slate-700">
            Name, mobile, birthday, sizes and points go and cannot be brought back. Old bills stay, because tax law needs them, with the mobile number printed on them.
          </p>
        </Modal>
      ) : null}
    </section>
  );
}

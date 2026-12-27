import { useMemo, useState } from 'react';
import { Download, Pencil, Trash2 } from 'lucide-react';
import { Card, Table, attempt, downloadFile, toCsv, useChange, useMe, useSenior, type Notify } from '../../components/kit';
import { Button, Modal, Stat } from '../../components/ui';
import { factsFor, openMoney, openNotes } from '../../data/customers';
import { deleteCustomer, personalDataRows, recordConsent, unlinkedBills, useCustomers } from '../../data/customersStore';
import { allVouchers } from '../../data/books';
import { LIVE } from '../../data/mode';
import { itemLabel } from '../../data/online';
import { useData } from '../../data/store';
import type { Party } from '../../data/types';
import { loyaltyPoints } from '../../domain/loyalty';
import { formatINR } from '../../domain/money';
import { daysSince, formatDate } from '../../lib/util';
import { deleteCustomerLive, personalDataLive, recordConsentLive, useProfile } from '../../live/actions/customers';
import { CustomerForm } from './CustomerForm';

export function CustomerProfile({ customer, notify, onGone }: { customer: Party; notify: Notify; onGone: () => void }) {
  const me = useMe();
  const senior = useSenior();
  const { busy, run } = useChange(notify);
  const live = useProfile(customer.id, LIVE);
  const data = useData();
  const store = useCustomers();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const facts = useMemo(() => {
    if (!LIVE) return { ...factsFor(customer, data, unlinkedBills(store)), count: null };
    const p = live.profile;
    return {
      customer, bills: p?.bills ?? [], returns: p?.returns ?? [], spent: p?.spent ?? 0, lastSeen: p?.lastSeen, count: p?.count ?? 0,
      points: loyaltyPoints(data.bills, data.salesReturns, customer.id),
    };
  }, [customer, data, store, live.profile]);
  const count = facts.count ?? facts.bills.length;
  const waiting = LIVE && !live.profile;
  const notes = openNotes(data.creditNotes, facts);
  const money = useMemo(() => openMoney(allVouchers(data), customer.id), [data, customer.id]);
  const answered = store.consents.find((c) => c.customerId === customer.id);
  const who = data.staff.find((s) => s.id === (LIVE ? live.profile?.answeredBy : answered?.staffId))?.name;
  const answer = (given: boolean, message: string) =>
    LIVE ? void run(async () => (await recordConsentLive(customer.id, given, me.id), message)) : attempt(notify, () => (recordConsent(customer.id, given, me.id), message));
  const giveData = () => {
    const file = `customer-${customer.mobile ?? customer.id}.csv`;
    if (LIVE) void run(async () => (downloadFile(file, toCsv(await personalDataLive(customer.id))), 'File downloaded'));
    else attempt(notify, () => downloadFile(file, toCsv(personalDataRows(customer.id, me.id))));
  };
  const remove = async () => {
    const message = 'Customer deleted. The bills stay for tax.';
    const ok = LIVE ? await run(async () => (await deleteCustomerLive(customer.id), message)) : attempt(notify, () => (deleteCustomer(customer.id, me.id), message));
    setDeleting(false);
    if (ok) onGone();
  };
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

      {waiting ? <p role={live.error ? 'alert' : 'status'} className="text-sm text-slate-600">{live.error || 'Loading the bills…'}</p> : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Points" value={String(facts.points.balance)} hint={`earned ${facts.points.earned}, used ${facts.points.used}`} />
        <Stat label="Bought so far" value={waiting ? '…' : formatINR(facts.spent, true)} hint={`${count} bill(s), less returns`} />
        <Stat label="Last visit" value={waiting ? '…' : facts.lastSeen ? formatDate(facts.lastSeen) : 'Never'} {...(facts.lastSeen ? { hint: `${daysSince(facts.lastSeen)} day(s) ago` } : {})} />
        <Stat label="Credit notes open" value={waiting ? '…' : formatINR(notes.reduce((a, n) => a + n.amount - n.used, 0), true)} hint={notes.map((n) => `${n.no} till ${formatDate(n.expiresAt)}`).join(', ') || 'none'} />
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
            <Button disabled={busy} onClick={() => answer(false, 'Messages stopped for this customer')}>Stop messages</Button>
          ) : (
            <Button tone="success" disabled={busy} onClick={() => answer(true, 'Yes to messages saved')}>Customer said yes</Button>
          )}
        </div>
      </Card>

      {count > facts.bills.length && !waiting ? <p className="text-xs text-slate-500">The newest {facts.bills.length} of {count} bills:</p> : null}
      <Table
        rows={facts.bills}
        keyOf={(b) => b.id}
        empty={waiting ? 'The bills are not here yet' : 'No bill with this mobile number yet'}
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
            <Button disabled={busy} onClick={giveData}>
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
                disabled={busy}
                onClick={() => void remove()}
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

import { useMemo, useState } from 'react';
import { Heart, UserPlus } from 'lucide-react';
import { Card, Page, Table, Tabs, useMe, useSenior, type ModuleProps } from '../../components/kit';
import { Button } from '../../components/ui';
import { searchCustomers } from '../../data/customers';
import { useData } from '../../data/store';
import { isValidMobile } from '../../lib/util';
import { Field, inputClass } from '../stockin/Field';
import { CustomerForm } from './CustomerForm';
import { CustomerProfile } from './CustomerProfile';
import { MessagesTab } from './MessagesTab';

export function CustomersPage({ notify }: ModuleProps) {
  const me = useMe();
  const senior = useSenior();
  // Live, a counter never gets the whole list, whoever entered the PIN.
  const role = senior ? me.role : 'salesperson';
  const parties = useData((s) => s.parties);
  const [tab, setTab] = useState<'find' | 'messages'>('find');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const found = useMemo(() => searchCustomers(parties, query, role), [parties, query, role]);
  const list = 'list' in found ? found.list : [];
  // One exact hit opens by itself; the owner and manager may also pick from the list.
  const shownId = openId ?? (list.length === 1 && query.trim() ? list[0]!.id : null);
  const customer = parties.find((p) => p.id === shownId);

  return (
    <Page
      icon={Heart}
      title="Customers"
      hint={senior ? 'Sizes, points, birthdays and WhatsApp messages' : 'Find one customer at a time by mobile or name'}
      actions={
        <Button tone="primary" onClick={() => setAdding(true)}>
          <UserPlus size={16} /> Add customer
        </Button>
      }
    >
      {senior ? (
        <Tabs value={tab} onChange={setTab} options={[{ id: 'find', label: 'Find a customer' }, { id: 'messages', label: 'WhatsApp messages' }]} />
      ) : null}

      {tab === 'messages' && senior ? (
        <MessagesTab notify={notify} />
      ) : (
        <>
          <Card>
            <Field label="Mobile or name">
              <input
                className={inputClass}
                value={query}
                autoComplete="off"
                placeholder="98111 00001 or Sunita"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpenId(null);
                }}
              />
            </Field>
            {'message' in found && query.trim() ? <p className="mt-2 text-sm text-slate-600">{found.message}</p> : null}
            {'list' in found && query.trim() && list.length === 0 ? <p className="mt-2 text-sm text-slate-600">No customer found. Use Add customer to save them.</p> : null}
          </Card>
          {customer ? (
            <CustomerProfile
              key={customer.id}
              customer={customer}
              notify={notify}
              onGone={() => {
                setOpenId(null);
                setQuery('');
              }}
            />
          ) : senior ? (
            <Table
              rows={list}
              keyOf={(p) => p.id}
              empty="No customer yet"
              columns={[
                { head: 'Name', cell: (p) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setOpenId(p.id)}>{p.name}</button> },
                { head: 'Mobile', cell: (p) => <span className="num">{p.mobile ?? ''}</span> },
                { head: 'Messages allowed', cell: (p) => (p.marketingConsent ? 'Yes' : 'No') },
              ]}
            />
          ) : null}
        </>
      )}
      {adding ? (
        <CustomerForm
          mobile={isValidMobile(query.replace(/\D/g, '')) ? query.replace(/\D/g, '') : ''}
          notify={notify}
          onClose={() => setAdding(false)}
          onSaved={(p) => {
            setAdding(false);
            setTab('find');
            setQuery(p.mobile ?? p.name);
            setOpenId(p.id);
          }}
        />
      ) : null}
    </Page>
  );
}

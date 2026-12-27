import { useMemo, useState } from 'react';
import { Download, MessageCircle } from 'lucide-react';
import { Card, attempt, downloadFile, toCsv, useChange, useMe, waLink, type Notify } from '../../components/kit';
import { Button } from '../../components/ui';
import type { Segment } from '../../data/customers';
import { customerListRows, listRows, matchSegment, messageCustomer, startCampaign, useCustomers } from '../../data/customersStore';
import { LIVE } from '../../data/mode';
import { useOnline } from '../../data/onlineStore';
import { parseRupees } from '../../data/purchase';
import { useData } from '../../data/store';
import { formatDate, formatDateTime } from '../../lib/util';
import { customerListLive, matchSegmentLive, messageCustomerLive, startCampaignLive } from '../../live/actions/customers';
import { useKnown } from '../../live/modules/customers';
import { CATEGORIES } from '../counter/ProductGrid';
import { Field, RupeeInput, inputClass } from '../stockin/Field';

export function MessagesTab({ notify }: { notify: Notify }) {
  const me = useMe();
  const data = useData();
  const store = useCustomers();
  const webOrders = useOnline((s) => s.orders);
  const known = useKnown((s) => s.known);
  const { busy, run } = useChange(notify);
  const [days, setDays] = useState('');
  const [category, setCategory] = useState('');
  const [size, setSize] = useState('');
  const [spent, setSpent] = useState('');
  const [birthday, setBirthday] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const spentAbove = spent.trim() ? parseRupees(spent) : undefined;
  const segment: Segment = useMemo(
    () => ({
      ...(days ? { notSeenDays: Number(days) } : {}), ...(category ? { category } : {}), ...(size.trim() ? { size } : {}),
      ...(typeof spentAbove === 'number' ? { spentAbove } : {}), ...(birthday ? { birthdayThisMonth: true } : {}),
    }),
    [days, category, size, spentAbove, birthday],
  );
  // The stores are read inside matchSegment; naming them here keeps the numbers fresh.
  const group = useMemo(() => (LIVE ? matchSegmentLive(segment) : matchSegment(segment, me.id)), [segment, me.id, data, store, webOrders, known]);
  const campaign = store.campaigns.find((c) => c.id === openId);
  const sentAt = (campaignId: string, customerId: string) => store.messages.find((m) => m.campaignId === campaignId && m.customerId === customerId)?.at;

  const started = (id: string, count: number) => {
    setOpenId(id);
    setName('');
    setText('');
    return `Ready: ${count} message(s) to send one by one`;
  };
  const start = () => {
    if (LIVE) {
      void run(async () => {
        const c = await startCampaignLive({ name, text, segment });
        return started(c.id, c.count);
      });
    } else {
      attempt(notify, () => {
        const c = startCampaign({ name, text, segment }, me.id);
        return started(c.id, c.audience.length);
      });
    }
  };
  const send = (campaignId: string, customerId: string) => {
    if (!LIVE) {
      attempt(notify, () => {
        const m = messageCustomer(campaignId, customerId, me.id);
        window.open(waLink(m.mobile, m.text), '_blank', 'noopener');
      });
      return;
    }
    // The browser opens a window only at the press itself, so it is opened first and filled after the server said yes.
    const page = window.open('', '_blank');
    if (page) page.opener = null;
    void run(async () => {
      const m = await messageCustomerLive(campaignId, customerId);
      if (!page) throw new Error('The browser did not open WhatsApp. Allow pop-ups for this page. The message is marked as opened.');
      page.location.replace(waLink(m.mobile, m.text));
      return 'WhatsApp opened';
    }).then((ok) => {
      if (!ok) page?.close();
    });
  };
  const download = () => {
    const save = (rows: ReturnType<typeof listRows>) => downloadFile('customers.csv', toCsv(rows));
    if (LIVE) void run(async () => (save(listRows(await customerListLive())), 'File downloaded'));
    else attempt(notify, () => save(customerListRows(me.id)));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card title="1. Choose a group">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Not seen for (days)">
              <input className={`num ${inputClass}`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 4))} />
            </Field>
            <Field label="Bought">
              <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Anything</option>
                {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Wears size">
              <input className={inputClass} value={size} onChange={(e) => setSize(e.target.value)} />
            </Field>
            <Field label="Spent more than">
              <RupeeInput value={spent} onChange={(e) => setSpent(e.target.value)} />
            </Field>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={birthday} onChange={(e) => setBirthday(e.target.checked)} /> Birthday this month
          </label>
          {spentAbove === null ? <p className="mt-2 text-sm text-rose-700">Check the amount</p> : null}
          <p className="mt-3 text-sm">
            <b>{group.all.length}</b> customer(s) match, <b>{group.allowed.length}</b> said yes to messages.
          </p>
          <p className="mt-1 text-xs text-slate-500">{group.all.slice(0, 12).map((f) => f.customer.name).join(', ')}{group.all.length > 12 ? '…' : ''}</p>
        </Card>
        <Card title="2. Write the message">
          <div className="space-y-3">
            <Field label="Campaign name (only for you)">
              <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="New wedding mojdi" />
            </Field>
            <Field label="Message" hint="{name} becomes the customer's first name. Shop name and how to stop are added at the end.">
              <textarea className={`${inputClass} h-24`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Namaste {name}, new mojdi in your size are here." />
            </Field>
            <Button
              tone="primary"
              disabled={spentAbove === null || busy}
              onClick={start}
            >
              Start for {group.allowed.length} customer(s)
            </Button>
          </div>
        </Card>
        <Card title="Whole list">
          <Button disabled={busy} onClick={download}>
            <Download size={15} /> Download all customers
          </Button>
          <p className="mt-2 text-xs text-slate-500">Each download is written in the activity log.</p>
        </Card>
      </div>

      <div className="space-y-4">
        <Card title="3. Send one by one">
          <p className="mb-3 text-xs text-slate-500">
            WhatsApp opens with the message ready and you press send. Sending to everyone at once needs a paid WhatsApp Business account, which is not connected.
          </p>
          {store.campaigns.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">No campaign yet</p> : null}
          <ul className="space-y-2">
            {store.campaigns.map((c) => {
              const done = c.audience.filter((id) => sentAt(c.id, id)).length;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-expanded={c.id === openId}
                    onClick={() => setOpenId(c.id === openId ? null : c.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm ring-1 ${c.id === openId ? 'bg-indigo-50 ring-indigo-300' : 'ring-slate-200 hover:bg-slate-50'}`}
                  >
                    <span>
                      <span className="block font-medium">{c.name}</span>
                      <span className="text-xs text-slate-500">{formatDate(c.createdAt)}</span>
                    </span>
                    <span className="num text-xs text-slate-600">{done} of {c.audience.length} opened</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        {campaign ? (
          <Card title={`Send: ${campaign.name}`}>
            <ul className="divide-y divide-slate-100">
              {campaign.audience.map((id) => {
                const c = data.parties.find((p) => p.id === id);
                const at = sentAt(campaign.id, id);
                if (!c) return null;
                return (
                  <li key={id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span>{c.name}</span>
                    {at ? (
                      <span className="text-xs text-emerald-700">Opened {formatDateTime(at)}</span>
                    ) : c.marketingConsent && c.mobile ? (
                      <Button
                        tone="success"
                        aria-label={`WhatsApp ${c.name}`}
                        disabled={busy}
                        onClick={() => send(campaign.id, id)}
                      >
                        <MessageCircle size={15} /> WhatsApp
                      </Button>
                    ) : (
                      <span className="text-xs text-slate-500">Does not want messages now</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

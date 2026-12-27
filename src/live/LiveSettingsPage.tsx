import { useEffect, useState } from 'react';
import { CircleCheck, Circle, MonitorSmartphone, Plus, Settings as Cog } from 'lucide-react';
import { Card, Page, Table, useChange, useMe, waLink, type ModuleProps, type Notify } from '../components/kit';
import { Button, Modal } from '../components/ui';
import { useData } from '../data/store';
import { gstinCheckOk, isGstin } from '../domain/gstin';
import { validateCodeWord } from '../domain/priceCode';
import { rupees } from '../domain/money';
import { PrintSettingsCard } from '../features/bills/PrintSettingsCard';
import { Field, RupeeInput, inputClass } from '../features/stockin/Field';
import { go } from '../lib/router';
import { formatDateTime, isValidMobile } from '../lib/util';
import { becomeCounter, theEngine } from './account';
import { cancelInvite, openInvites, inviteStaff, removeLogin, type Invite } from './actions/login';
import { isOfficeSeries } from './actions/orderWork';
import { placeOf, type SnapDevice, type Snapshot, type SnapStaff } from './snapshot';
import { useLive } from './engine';

/** Settings of the live shop: the owner's own login, saved in the database. */
export function LiveSettingsPage({ notify }: ModuleProps) {
  const me = useMe();
  const snapshot = useLive((s) => s.snapshot);
  if (!snapshot) return null;
  if (snapshot.role !== 'owner' || me.role !== 'owner') return <p className="p-10 text-center text-slate-600">Only the owner can open Settings.</p>;
  return (
    <Page icon={Cog} title="Settings">
      <Steps s={snapshot} />
      <Shop s={snapshot} notify={notify} />
      <PrintSettingsCard notify={notify} />
      <People s={snapshot} notify={notify} />
      <Counters s={snapshot} notify={notify} />
      <Places s={snapshot} notify={notify} />
    </Page>
  );
}

/** What a new shop needs before its first bill. Gone when all is done. */
function Steps({ s }: { s: Snapshot }) {
  const steps: { done: boolean; text: string; open?: string }[] = [
    { done: s.staff.some((x) => x.active && x.has_pin), text: 'Add your staff below and give each person a PIN, yourself too' },
    { done: s.batches.length > 0, text: 'Enter the first stock', open: 'stock-in' },
    { done: s.devices.some((d) => d.approved && d.linked), text: 'On the shop computer or tablet: log in as the owner, then tap "Make this device a counter" below' },
  ];
  if (steps.every((x) => x.done)) return null;
  return (
    <Card title="Before the first bill">
      <ul className="space-y-2 text-sm">
        {steps.map((x) => (
          <li key={x.text} className="flex items-center gap-2">
            {x.done ? <CircleCheck size={17} className="shrink-0 text-emerald-600" /> : <Circle size={17} className="shrink-0 text-slate-400" />}
            <span className={x.done ? 'text-slate-500 line-through' : ''}>{x.text}</span>
            {x.open && !x.done ? <Button className="py-1" onClick={() => go(x.open!)}>Open</Button> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Shop({ s, notify }: { s: Snapshot; notify: Notify }) {
  const place = placeOf(s, useLive((x) => x.place));
  const firm = s.firms.find((f) => f.id === place?.firm_id);
  const b = s.business.settings;
  const [f, setF] = useState({
    name: s.business.name, phone: b.phone ?? '', upi: b.upi_vpa ?? '', word: b.price_code_word ?? '', cashOut: String((b.cash_out_limit ?? 200_000) / 100),
    legal: firm?.legal_name ?? '', gstin: firm?.gstin ?? '', noGst: firm?.is_composition ?? false, address: firm?.address ?? '',
  });
  const { busy, run } = useChange(notify);
  const text = (key: Exclude<keyof typeof f, 'noGst'>) => ({ className: inputClass, value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });
  const save = () =>
    run(async () => {
      const gstin = f.gstin.trim().toUpperCase();
      const word = f.word.trim().toUpperCase();
      const upi = f.upi.trim();
      const cash = rupees(Number(f.cashOut));
      if (!f.name.trim() || !f.legal.trim()) throw new Error('Enter the shop name and the name on the GST certificate');
      if (gstin && (!isGstin(gstin) || !gstinCheckOk(gstin))) throw new Error('Check the GSTIN: one letter or digit is wrong');
      if (gstin && gstin.slice(0, 2) !== firm?.state_code) throw new Error('The first two digits of the GSTIN are of another state');
      if (!gstin && !f.noGst) throw new Error('A shop without a GSTIN may not put GST on bills: tick "No GST on bills"');
      const badWord = validateCodeWord(word);
      if (badWord) throw new Error(badWord);
      if (upi && !/^[\w.-]+@[\w.-]+$/.test(upi)) throw new Error('Check the UPI ID');
      if (!f.cashOut.trim() || !(cash >= 0)) throw new Error('Enter the cash limit');
      await theEngine().change(async (api, now) => {
        await api.update('businesses', now.business.id, {
          name: f.name.trim(), settings: { ...now.business.settings, phone: f.phone.trim(), upi_vpa: upi, price_code_word: word, cash_out_limit: cash },
        });
        if (firm) await api.update('firms', firm.id, { legal_name: f.legal.trim(), gstin: gstin || null, is_composition: f.noGst, address: f.address.trim() || null });
      });
      return 'Saved. New bills use these details.';
    });
  return (
    <Card title="Shop">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Shop name"><input {...text('name')} /></Field>
        <Field label="Name on the GST certificate"><input {...text('legal')} /></Field>
        <Field label="GSTIN"><input {...text('gstin')} /></Field>
        <Field label="Address on the bill" className="sm:col-span-2"><input {...text('address')} /></Field>
        <Field label="Phone"><input {...text('phone')} /></Field>
        <Field label="UPI ID for the QR code" hint="Empty: no QR code at the counter"><input {...text('upi')} /></Field>
        <Field label="Secret price word" hint="10 different letters. Tags already printed keep the old word."><input {...text('word')} /></Field>
        <Field label="Most cash a counter may take out at a time"><RupeeInput value={f.cashOut} onChange={(e) => setF({ ...f, cashOut: e.target.value })} /></Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-5 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.noGst} onChange={(e) => setF({ ...f, noGst: e.target.checked })} />
          No GST on bills (composition scheme, or not registered)
        </label>
        <Button tone="primary" className="ml-auto" disabled={busy} onClick={() => void save()}>Save shop details</Button>
      </div>
    </Card>
  );
}

/** Not there while the database has no newest file: then no login can be given. */
function useInvites(s: Snapshot): Map<string, string> | null {
  const [open, setOpen] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    let gone = false;
    openInvites().then((x) => !gone && setOpen(x), () => undefined);
    return () => void (gone = true);
  }, [s.stamp]);
  return open;
}

function People({ s, notify }: { s: Snapshot; notify: Notify }) {
  const invites = useInvites(s);
  const [made, setMade] = useState<{ person: SnapStaff; invite: Invite } | null>(null);
  const { busy, run } = useChange(notify);
  const give = (x: SnapStaff) =>
    void run(async () => {
      setMade({ person: x, invite: await inviteStaff(x.id) });
      return `Code for ${x.name} is ready`;
    });
  const takeBack = (x: SnapStaff) => void run(async () => (await cancelInvite(x.id), 'The code no longer works'));
  const remove = (x: SnapStaff) => {
    if (!window.confirm(`Take the login of ${x.name} away? It stops at once. ${x.name} can still use a counter with the PIN.`)) return;
    void run(async () => (await removeLogin(x.id), `The login of ${x.name} is taken away`));
  };
  const small = 'py-1';
  const ownLogin = (x: SnapStaff) => {
    if (x.role === 'owner') return x.has_login ? 'Yes' : 'No';
    if (x.has_login) return <span className="whitespace-nowrap">Yes {invites ? <Button tone="ghost" className={`${small} text-rose-700`} aria-label={`Take the login of ${x.name} away`} disabled={busy} onClick={() => remove(x)}>Take away</Button> : null}</span>;
    if (x.role !== 'manager' || !x.active || !invites) return 'No';
    const until = invites.get(x.id);
    if (!until) return <Button className={small} aria-label={`Give ${x.name} a login`} disabled={busy} onClick={() => give(x)}>Give a login</Button>;
    return (
      <span className="block min-w-40">
        Code works till {formatDateTime(until)}
        <Button tone="ghost" className={small} aria-label={`New code for ${x.name}`} disabled={busy} onClick={() => give(x)}>New code</Button>
        <Button tone="ghost" className={small} aria-label={`Take back the code of ${x.name}`} disabled={busy} onClick={() => takeBack(x)}>Take back</Button>
      </span>
    );
  };
  const [person, setPerson] = useState<SnapStaff | 'new' | null>(null);
  return (
    <Card title="Staff">
      <Table
        rows={s.staff}
        keyOf={(x) => x.id}
        empty="No staff"
        columns={[
          { head: 'Name', cell: (x) => <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setPerson(x)}>{x.name}</button> },
          { head: 'Work', cell: (x) => x.role },
          { head: 'Discount limit', right: true, cell: (x) => `${x.limit}%` },
          { head: 'PIN', cell: (x) => (x.has_pin ? 'Set' : <span className="text-amber-700">Not set</span>) },
          { head: 'Own login', cell: ownLogin },
          { head: 'Status', cell: (x) => (x.active ? 'Working' : 'Left') },
        ]}
      />
      <p className="mt-2 text-xs text-slate-500">Managers can have their own login on a phone. Cashiers and salespeople use a counter with their PIN.</p>
      {made ? <CodeDialog shop={s.business.name} person={made.person} invite={made.invite} notify={notify} onClose={() => setMade(null)} /> : null}
      <Button className="mt-2" onClick={() => setPerson('new')}><Plus size={16} /> Add a person</Button>
      {person ? <PersonDialog s={s} person={person === 'new' ? null : person} notify={notify} onClose={() => setPerson(null)} /> : null}
    </Card>
  );
}

function CodeDialog({ shop, person, invite, notify, onClose }: { shop: string; person: SnapStaff; invite: Invite; notify: Notify; onClose: () => void }) {
  const text = `Namaste ${person.name}, this is your code for ${shop}: ${invite.code}\nOpen ${window.location.origin}, press "I have a code from the owner", and choose your e-mail and password. The code works once, till ${formatDateTime(invite.expiresAt)}.`;
  return (
    <Modal title={`Login for ${person.name}`} size="sm" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p aria-label="Code" className="num rounded-xl bg-slate-100 p-3 text-center text-lg font-semibold tracking-wide">{invite.code}</p>
        <p>Give this code only to {person.name}: whoever has it can open the shop as a manager. It works once, till {formatDateTime(invite.expiresAt)}. It is not shown again.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void navigator.clipboard?.writeText(text).then(() => notify('Copied'), () => notify('Could not copy. Write the code down.', 'warn'))}>Copy</Button>
          {person.mobile && isValidMobile(person.mobile) ? (
            <a className="inline-flex items-center rounded-xl px-3.5 py-2 text-sm font-medium text-emerald-700 ring-1 ring-emerald-300" href={waLink(person.mobile, text)} target="_blank" rel="noreferrer">Send on WhatsApp</a>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function PersonDialog({ s, person, notify, onClose }: { s: Snapshot; person: SnapStaff | null; notify: Notify; onClose: () => void }) {
  /** Set after the person is saved, so a refused PIN can be tried again without adding the person twice. */
  const [id, setId] = useState(person?.id ?? null);
  const [f, setF] = useState({ name: person?.name ?? '', role: person?.role ?? 'salesperson', limit: String(person?.limit ?? 5), mobile: person?.mobile ?? '', pin: '', left: person ? !person.active : false });
  const { busy, run } = useChange(notify);
  const self = person?.id === s.me;
  const save = async () => {
    const ok = await run(async () => {
      const limit = Number(f.limit);
      if (!f.name.trim()) throw new Error('Enter the name');
      if (!f.limit.trim() || !(limit >= 0 && limit <= 100)) throw new Error('The discount limit must be 0 to 100');
      if (f.mobile && !isValidMobile(f.mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
      if (f.pin && !/^\d{4}$/.test(f.pin)) throw new Error('The PIN must be 4 digits');
      if (!person && !f.pin) throw new Error('Give a 4-digit PIN');
      const row = { name: f.name.trim(), role: f.role, max_discount_percent: limit, mobile: f.mobile || null, active: !f.left };
      await theEngine().change(async (api, now) => {
        let staff = id;
        if (staff) await api.update('staff', staff, row);
        else setId((staff = await api.insertForId('staff', { business_id: now.business.id, ...row })));
        if (f.pin) await api.call('set_staff_pin', { p_staff: staff, p_pin: f.pin });
      });
      return `${row.name} saved`;
    });
    if (ok) onClose();
  };
  return (
    <Modal title={person ? `Change ${person.name}` : 'Add a person'} onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={() => void save()}>Save person</Button></div>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name"><input className={inputClass} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Work">
          <select className={inputClass} value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {[...new Set(['salesperson', 'cashier', 'manager', 'owner', f.role])].map((r) => <option key={r}>{r}</option>)}
          </select>
        </Field>
        <Field label={person?.has_pin ? 'New PIN' : '4-digit PIN'} hint={person?.has_pin ? 'Empty: the old PIN stays' : 'Says who is at the counter'}>
          <input className={inputClass} inputMode="numeric" autoComplete="off" maxLength={4} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} />
        </Field>
        <Field label="Discount without approval (%)"><input className={inputClass} inputMode="decimal" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} /></Field>
        <Field label="Mobile"><input className={inputClass} inputMode="numeric" maxLength={10} value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value.replace(/\D/g, '') })} /></Field>
        {person && !self ? <label className="flex items-center gap-2 pt-5 text-sm"><input type="checkbox" checked={f.left} onChange={(e) => setF({ ...f, left: e.target.checked })} /> Left the job (cannot use a counter)</label> : null}
      </div>
    </Modal>
  );
}

function Counters({ s, notify }: { s: Snapshot; notify: Notify }) {
  const [setup, setSetup] = useState(false);
  const { busy, run } = useChange(notify);
  const turnOff = (d: SnapDevice) => {
    if (!window.confirm(`Turn off ${d.name}? It stops at once. Bills it has not sent yet stay in its browser.`)) return;
    void run(async () => {
      await theEngine().change((api) => api.update('devices', d.id, { approved: false, auth_user_id: null }));
      return `${d.name} is turned off`;
    });
  };
  return (
    <Card title="Counters">
      <Table
        rows={s.devices}
        keyOf={(d) => d.id}
        empty="No counter yet"
        columns={[
          { head: 'Counter', cell: (d) => d.name },
          { head: 'Bill series', cell: (d) => d.series_prefix },
          { head: 'Place', cell: (d) => s.locations.find((l) => l.id === d.location_id)?.name },
          { head: 'Status', cell: (d) => (isOfficeSeries(d) ? 'Office invoices, made on your own login' : d.approved && d.linked ? 'Working' : 'Off') },
          { head: '', right: true, cell: (d) => (d.approved && d.linked ? <Button tone="ghost" className="py-1 text-rose-700" disabled={busy} onClick={() => turnOff(d)}>Turn off</Button> : null) },
        ]}
      />
      <Button className="mt-2" onClick={() => setSetup(true)}><MonitorSmartphone size={16} /> Make this device a counter</Button>
      {setup ? <CounterDialog s={s} notify={notify} onClose={() => setSetup(false)} /> : null}
    </Card>
  );
}

/** S1C1, S1C2 … the first series of this place that no counter uses. */
function nextSeries(s: Snapshot, locationId: string): string {
  const code = s.locations.find((l) => l.id === locationId)?.code ?? 'S1';
  for (let n = 1; ; n++) {
    const series = `${code.slice(0, 2)}C${n}`;
    if (!s.devices.some((d) => d.series_prefix === series)) return series;
  }
}

function CounterDialog({ s, notify, onClose }: { s: Snapshot; notify: Notify; onClose: () => void }) {
  const first = s.locations[0]?.id ?? '';
  const [replace, setReplace] = useState('');
  const [place, setPlace] = useState(first);
  const [series, setSeries] = useState(nextSeries(s, first));
  const [name, setName] = useState('');
  const { busy, run } = useChange(notify);
  const start = () =>
    void run(async () => {
      await becomeCounter({ ...(replace ? { replace } : {}), name, locationId: place, series: replace ? (s.devices.find((d) => d.id === replace)?.series_prefix ?? '') : series.trim().toUpperCase() });
      return 'This device is a counter now';
    });
  return (
    <Modal title="Make this device a counter" onClose={onClose} footer={<div className="flex justify-end"><Button tone="primary" disabled={busy} onClick={start}>{busy ? 'Setting up…' : 'Make it a counter'}</Button></div>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Your own login ends on this device. After that it opens with staff PINs only. Use your phone for approvals and settings.</p>
        {s.devices.some((d) => !isOfficeSeries(d)) ? (
          <Field label="Which counter" hint="Choose an old one if its browser was cleared or the computer was changed. Its bill numbers go on.">
            <select className={inputClass} value={replace} onChange={(e) => setReplace(e.target.value)}>
              <option value="">A new counter</option>
              {s.devices.filter((d) => !isOfficeSeries(d)).map((d) => <option key={d.id} value={d.id}>{d.name} ({d.series_prefix})</option>)}
            </select>
          </Field>
        ) : null}
        {replace ? null : (
          <>
            <Field label="Place">
              <select className={inputClass} value={place} onChange={(e) => { setPlace(e.target.value); setSeries(nextSeries(s, e.target.value)); }}>
                {s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Name"><input className={inputClass} value={name} placeholder="Front counter" onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Bill series" hint="Starts every bill number of this counter. It cannot be changed later."><input className={`${inputClass} uppercase`} maxLength={4} value={series} onChange={(e) => setSeries(e.target.value)} /></Field>
          </>
        )}
      </div>
    </Modal>
  );
}

function Places({ s, notify }: { s: Snapshot; notify: Notify }) {
  const chosen = useData((x) => x.settings.locationId);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('store');
  const { busy, run } = useChange(notify);
  const add = async () => {
    const ok = await run(async () => {
      if (!name.trim()) throw new Error('Enter the name');
      const letter = kind === 'godown' ? 'G' : 'S';
      let n = 1;
      while (s.locations.some((l) => l.code === `${letter}${n}`)) n += 1;
      const firm = s.firms[0]?.id;
      await theEngine().change((api, now) => api.insert('locations', { business_id: now.business.id, firm_id: firm, name: name.trim(), kind, code: `${letter}${n}` }));
      return 'Place added';
    });
    if (ok) setName('');
  };
  return (
    <Card title="Stores and godown">
      <p className="mb-2 text-sm text-slate-600">Stock in, Stock and Tags on this login work with the chosen place.</p>
      <div className="space-y-1.5">
        {s.locations.map((l) => (
          <label key={l.id} className="flex items-center gap-2 text-sm">
            <input type="radio" name="place" checked={chosen === l.id} onChange={() => theEngine().choosePlace(l.id)} /> {l.name} ({l.kind})
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <Field label="New place"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Kind of place">
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="store">Store</option>
            <option value="godown">Godown</option>
            <option value="stall">Exhibition stall</option>
          </select>
        </Field>
        <Button disabled={busy} onClick={() => void add()}>Add place</Button>
      </div>
    </Card>
  );
}

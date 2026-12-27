import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { CloudOff, Footprints, Lock, LogIn, Store } from 'lucide-react';
import { LanguagePicker } from '../components/LanguagePicker';
import { Button } from '../components/ui';
import { openMode } from '../data/mode';
import { STATES, gstinCheckOk, isGstin } from '../domain/gstin';
import { Field, inputClass } from '../features/stockin/Field';
import { boot, createShop, enterCode, leave, login, logout, signUpWithCode, theEngine, unsent } from './account';
import { useLive } from './engine';
import { useApprovals } from '../data/store';
import { supabase } from './api';

let booted = false;

/** Opens the app only for someone who is logged in and has a shop, and keeps it in step with the server. */
export function LiveGate({ children }: { children: ReactNode }) {
  const phase = useLive((s) => s.phase);
  const note = useLive((s) => s.note);

  useEffect(() => {
    if (booted) return; // React runs effects twice in development
    booted = true;
    boot().catch((e: unknown) => useLive.setState({ phase: 'no_connection', note: e instanceof Error ? e.message : '' }));
  }, []);
  useKeepInStep(phase === 'ready');

  if (phase === 'ready') return children;
  if (phase === 'login') return <Login note={note} />;
  if (phase === 'no_shop') return <FirstShop note={note} />;
  if (phase === 'other_tab') {
    return (
      <Notice icon={<Lock size={22} />} title="Already open in another tab">
        <p>Two tabs could give two bills the same number, so the shop opens in one tab only. Use that tab, or close it and try again here.</p>
        <Button tone="primary" onClick={() => window.location.reload()}>Try again</Button>
      </Notice>
    );
  }
  if (phase === 'blocked') {
    return note === 'counter' ? (
      <Notice icon={<Lock size={22} />} title="This counter is turned off">
        <p>The owner turned it off, or linked it to another browser.</p>
        {unsent() > 0 ? <p className="font-medium text-amber-800">{unsent()} papers have not reached the server. They are kept here. To send them, the owner logs in on this browser and links it to the same counter again.</p> : null}
        <Button tone="primary" onClick={() => void leave()}>Log in as the owner</Button>
      </Notice>
    ) : (
      <Notice icon={<Lock size={22} />} title="Nothing here for this login yet">
        <p>The app opens for the owner, managers and counters. Screens for an accountant are not connected yet.</p>
        <Button onClick={() => void leave()}>Log out</Button>
      </Notice>
    );
  }
  if (phase === 'no_connection') {
    return (
      <Notice icon={<CloudOff size={22} />} title="The shop could not be opened">
        <p>{note || 'The first opening on a device needs the internet.'}</p>
        <Button tone="primary" onClick={() => window.location.reload()}>Try again</Button>
        <Button tone="ghost" onClick={() => void leave()}>Log out</Button>
      </Notice>
    );
  }
  return <p className="flex h-full items-center justify-center text-sm text-slate-500">Opening the shop…</p>;
}

/** Asks for approvals every few seconds, sends and refreshes every 20, and at once when the internet returns. */
function useKeepInStep(ready: boolean) {
  const business = useLive((s) => s.snapshot?.business.id);
  const counter = useLive((s) => Boolean(s.snapshot?.device));
  useEffect(() => {
    if (!ready || !business) return;
    const engine = theEngine();
    const poll = () => {
      if (document.hidden && !counter) return;
      // A counter only waits for answers to its own requests.
      if (counter && !useApprovals.getState().requests.some((r) => r.status === 'pending')) return;
      void engine.pollApprovals();
    };
    const sync = () => void engine.sync();
    const seen = () => {
      if (document.hidden) return;
      sync();
      void engine.pollApprovals();
    };
    void engine.pollApprovals();
    const fast = window.setInterval(poll, 4_000);
    const slow = window.setInterval(sync, 20_000);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', seen);
    const channel = supabase()
      .channel('approvals')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'approval_requests', filter: `business_id=eq.${business}` }, () => void engine.pollApprovals())
      .subscribe();
    return () => {
      window.clearInterval(fast);
      window.clearInterval(slow);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', seen);
      void supabase().removeChannel(channel);
    };
  }, [ready, business, counter]);
}

function Notice({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-brand-900 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        <div className="-mt-2 -mr-2 flex justify-end"><LanguagePicker /></div>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <span className="rounded-xl bg-brand-800 p-2 text-accent">{icon}</span> {title}
        </h1>
        <div className="mt-4 space-y-3 text-sm text-slate-600 [&>button]:mr-2">{children}</div>
      </div>
    </div>
  );
}

/** One form that waits for the server and shows its answer. */
function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = (work: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    work()
      .catch((x: unknown) => setError(x instanceof Error ? x.message : 'Not saved'))
      .finally(() => setBusy(false));
  };
  return { busy, error, send };
}

const Failed = ({ children }: { children: string }) => (children ? <p role="alert" className="text-sm font-medium text-rose-700">{children}</p> : null);

const Note = ({ children }: { children: string }) => (children ? <p className="rounded-xl bg-amber-50 p-3 text-amber-900">{children}</p> : null);

function CodeField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <Field label="Code from the owner" hint="16 letters and digits. It works once, for 3 days.">
      <input className={`num ${inputClass} uppercase`} autoComplete="off" required autoFocus maxLength={24} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

function SignUp({ onBack }: { onBack: (note: string) => void }) {
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, send } = useSend();
  const make = async () => {
    const how = await signUpWithCode(email, password, code);
    if (how === 'confirm') onBack('Open the e-mail we sent you and press the link in it. Then log in here and enter the code. If this e-mail had a login before, just log in.');
  };
  return (
    <Notice icon={<Footprints size={22} />} title="Make your own login">
      <form className="space-y-3" onSubmit={send(make)}>
        <CodeField value={code} onChange={setCode} />
        <Field label="Your e-mail"><input className={inputClass} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="New password" hint="At least 8 letters or digits"><input className={inputClass} type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Failed>{error}</Failed>
        <Button type="submit" tone="primary" className="w-full py-3" disabled={busy}>{busy ? 'Making the login…' : 'Make my login'}</Button>
      </form>
      <Button tone="ghost" onClick={() => onBack('')}>Back</Button>
    </Notice>
  );
}

function Login({ note: first }: { note: string }) {
  const [signUp, setSignUp] = useState(false);
  const [told, setTold] = useState('');
  const note = told || first;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, send } = useSend();
  if (signUp) return <SignUp onBack={(text) => { setTold(text); setSignUp(false); }} />;
  return (
    <Notice icon={<Footprints size={22} />} title="Footwear OS">
      <Note>{note}</Note>
      <form className="space-y-3" onSubmit={send(() => login(email, password))}>
        <Field label="E-mail"><input className={inputClass} type="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className={inputClass} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Failed>{error}</Failed>
        <Button type="submit" tone="primary" className="w-full py-3" disabled={busy}><LogIn size={16} /> {busy ? 'Logging in…' : 'Log in'}</Button>
      </form>
      <Button className="w-full" disabled={busy} onClick={() => setSignUp(true)}>I have a code from the owner</Button>
      <p>To make this device a counter, log in as the owner, then open Settings.</p>
      <Button tone="ghost" className="w-full" onClick={() => openMode('demo')}>Try the demo without a login</Button>
    </Notice>
  );
}

/** A login without a shop: a manager who has a code, or an owner who starts. */
function FirstShop({ note }: { note: string }) {
  const [join, setJoin] = useState<boolean | null>(null);
  return join ?? note !== '' ? <JoinShop note={note} onBack={() => setJoin(false)} /> : <StartShop onCode={() => setJoin(true)} />;
}

function JoinShop({ note, onBack }: { note: string; onBack: () => void }) {
  const [code, setCode] = useState('');
  const { busy, error, send } = useSend();
  return (
    <Notice icon={<Store size={22} />} title="Join the shop">
      {error ? null : <Note>{note}</Note>}
      <form className="space-y-3" onSubmit={send(() => enterCode(code))}>
        <CodeField value={code} onChange={setCode} />
        <Failed>{error}</Failed>
        <Button type="submit" tone="primary" className="w-full py-3" disabled={busy}>{busy ? 'Opening…' : 'Open the shop'}</Button>
      </form>
      <Button tone="ghost" onClick={onBack}>I want to start my own shop</Button>
      <Button tone="ghost" onClick={() => void logout()}>Log out</Button>
    </Notice>
  );
}

function StartShop({ onCode }: { onCode: () => void }) {
  const [f, setF] = useState({ name: '', legalName: '', state: '', gst: 'regular', gstin: '', ownerName: '' });
  const { busy, error, send } = useSend();
  const text = (key: keyof typeof f) => ({ className: inputClass, value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });
  const save = async () => {
    const gstin = f.gst === 'none' ? '' : f.gstin.trim().toUpperCase();
    if (f.gst !== 'none' && !gstin) throw new Error('Enter the GSTIN, or choose Not registered');
    if (gstin && (!isGstin(gstin) || !gstinCheckOk(gstin))) throw new Error('Check the GSTIN: one letter or digit is wrong');
    if (gstin && gstin.slice(0, 2) !== f.state) throw new Error('The first two digits of the GSTIN are of another state');
    if (!f.name.trim() || !f.ownerName.trim()) throw new Error('Enter the shop name and your name');
    await createShop({ name: f.name.trim(), legalName: f.legalName.trim() || f.name.trim(), state: f.state, gstin, ownerName: f.ownerName.trim(), noGst: f.gst !== 'regular' });
  };
  return (
    <Notice icon={<Store size={22} />} title="Start your shop">
      <Button className="w-full" onClick={onCode}>I have a code from the owner</Button>
      <p>The shop starts empty. You can change these details later in Settings, but not the state.</p>
      <form className="space-y-3" onSubmit={send(save)}>
        <Field label="Shop name"><input {...text('name')} required autoFocus /></Field>
        <Field label="Name on the GST certificate" hint="Leave empty if it is the same"><input {...text('legalName')} /></Field>
        <Field label="State">
          <select {...text('state')} required>
            <option value="">Choose…</option>
            {Object.entries(STATES).filter(([code]) => code !== '97').sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field label="GST registration">
          <select {...text('gst')}>
            <option value="regular">Regular: GST on every bill</option>
            <option value="composition">Composition: no GST on bills</option>
            <option value="none">Not registered: no GST on bills</option>
          </select>
        </Field>
        {f.gst === 'none' ? null : <Field label="GSTIN">
          <input {...text('gstin')} className={`${inputClass} uppercase`} maxLength={15} onChange={(e) => {
            const gstin = e.target.value;
            const code = gstin.slice(0, 2);
            setF({ ...f, gstin, state: f.state || (code in STATES ? code : '') });
          }} />
        </Field>}
        <Field label="Your name"><input {...text('ownerName')} required /></Field>
        <Failed>{error}</Failed>
        <Button type="submit" tone="primary" className="w-full py-3" disabled={busy}>{busy ? 'Starting…' : 'Start the shop'}</Button>
      </form>
      <Button tone="ghost" onClick={() => void logout()}>Log out</Button>
    </Notice>
  );
}

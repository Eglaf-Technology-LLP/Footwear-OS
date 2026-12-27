import { Card } from '../components/kit';
import { Field, inputClass } from '../features/stockin/Field';
import { LIVE } from '../data/mode';
import { OLD_DATABASE, useLive } from './engine';
import type { SnapDevice } from './snapshot';

/**
 * On an owner's or manager's login: the counters that can take a return or cash. Cash needs one with an
 * open shift, because it goes through that drawer. A counter's own login has nothing to choose.
 */
export function useOfficeCounters(cash: boolean): { office: boolean; counters: SnapDevice[] } {
  const snapshot = useLive((s) => s.snapshot);
  if (!LIVE || !snapshot || snapshot.device) return { office: false, counters: [] };
  const open = new Set(snapshot.shifts.filter((s) => !s.closed_at).map((s) => s.device_id));
  return { office: true, counters: snapshot.devices.filter((d) => d.approved && (!cash || open.has(d.id))) };
}

export function CounterSelect({ label, counters, value, onChange }: { label: string; counters: readonly SnapDevice[]; value: string; onChange: (id: string) => void }) {
  return (
    <Field label={label} {...(counters.length === 0 ? { hint: 'No counter can do this now: open its shift first' } : {})}>
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {counters.length === 0 ? <option value="">None</option> : null}
        {counters.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.series_prefix})</option>)}
      </select>
    </Field>
  );
}

/** Shown until the owner has run the newest migration: balances would otherwise look clear when they are not. */
export function OldDatabaseNote() {
  const old = useLive((s) => LIVE && s.snapshot !== null && s.snapshot.accounts === undefined);
  return old ? <Card><p role="alert" className="text-sm font-medium text-rose-700">{OLD_DATABASE} Until then this page is not complete.</p></Card> : null;
}

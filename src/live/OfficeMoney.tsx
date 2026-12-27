import { useState, type ComponentProps } from 'react';
import { useChange, type Notify } from '../components/kit';
import { Button } from '../components/ui';
import { LIVE } from '../data/mode';
import { PayPicker } from '../features/payables/MoneyParts';
import { Field, inputClass } from '../features/stockin/Field';
import { drawer, makeOfficeSeries, nextOfficeSeries, officeSeries } from './actions/orderWork';
import { useLive } from './engine';
import { CounterSelect, useOfficeCounters } from './OfficeCounter';

/** How money is paid. On an office login cash also needs the counter whose drawer it goes through. */
export function LivePay(props: ComponentProps<typeof PayPicker>) {
  const { office, counters } = useOfficeCounters(true);
  const { value, onChange } = props;
  return (
    <>
      <PayPicker {...props} />
      {office && value.how === 'cash' ? (
        <CounterSelect label="Drawer of counter" counters={counters} value={drawer(value.deviceId)?.id ?? ''} onChange={(deviceId) => onChange({ ...value, deviceId })} />
      ) : null}
    </>
  );
}

/**
 * Invoices made on an owner's or manager's login need their own number series, because every counter
 * counts its own. Shows nothing when this place has one. The owner makes it here, once.
 */
export function OfficeSeriesNote({ locationId, notify }: { locationId: string; notify: Notify }) {
  const snapshot = useLive((s) => s.snapshot);
  const [typed, setTyped] = useState<string | null>(null);
  const { busy, run } = useChange(notify);
  if (!LIVE || !snapshot || snapshot.device || officeSeries(snapshot, locationId)) return null;
  const place = snapshot.locations.find((l) => l.id === locationId)?.name ?? 'this place';
  if (snapshot.role !== 'owner') {
    return <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Invoices made in the office need their own number series for {place}. Ask the owner to make it on this screen, once.</p>;
  }
  const series = typed ?? nextOfficeSeries(snapshot, locationId);
  return (
    <section aria-label="Office invoice numbers" className="flex flex-wrap items-end gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
      <p className="w-full">Bills made in the office for {place} need their own number series, apart from the counters. You make it once.</p>
      <Field label="Office series" hint="Starts every number, like S1W1/2627/000001. It cannot be changed later.">
        <input className={`${inputClass} uppercase`} maxLength={4} value={series} onChange={(e) => setTyped(e.target.value)} />
      </Field>
      <Button tone="primary" disabled={busy} onClick={() => void run(async () => { await makeOfficeSeries(locationId, series); return 'Office series made'; })}>Make the series</Button>
    </section>
  );
}

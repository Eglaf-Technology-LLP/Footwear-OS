import { useState, type ReactNode } from 'react';
import { CounterSelect, useOfficeCounters } from './OfficeCounter';

/** Cash of an owner's or manager's login goes through the drawer of a counter: which one, and the choice to show. */
export function useDrawer(label: string, cash: boolean): { deviceId: string; choice: ReactNode } {
  const { office, counters } = useOfficeCounters(true);
  const [chosen, setChosen] = useState('');
  const deviceId = counters.find((d) => d.id === chosen)?.id ?? counters[0]?.id ?? '';
  return { deviceId, choice: office && cash ? <CounterSelect label={label} counters={counters} value={deviceId} onChange={setChosen} /> : null };
}

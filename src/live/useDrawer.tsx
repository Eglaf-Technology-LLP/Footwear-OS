import { useState, type ReactNode } from 'react';
import { CounterSelect, useOfficeCounters } from './OfficeCounter';

/**
 * Cash on an office login goes through the drawer of a counter with an open shift. Gives the counter that
 * is used, and the field that shows it when cash is chosen.
 */
export function useDrawer(cash: boolean, label: string): { deviceId: string; field: ReactNode } {
  const { office, counters } = useOfficeCounters(true);
  const [chosen, setChosen] = useState('');
  const deviceId = counters.some((c) => c.id === chosen) ? chosen : (counters[0]?.id ?? '');
  return { deviceId, field: office && cash ? <CounterSelect label={label} counters={counters} value={deviceId} onChange={setChosen} /> : null };
}

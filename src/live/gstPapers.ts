import { useMemo } from 'react';
import { useExpenses } from '../data/expenseBills';
import type { TwoBFile } from '../data/gst2b';
import type { GstPapers, Registration } from '../data/gstBooks';
import { registrations } from '../data/gstBooks';
import { demoPapers, demoRegistration, useGstDesk } from '../data/gstDemo';
import { LIVE } from '../data/mode';
import { useMonthLock } from '../data/monthLock';
import { usePayables } from '../data/payablesStore';
import { monthPeriod, shiftMonth } from '../data/period';
import { useData } from '../data/store';
import { useLive } from './engine';
import { useAnswer, type View } from './period';

/* GST papers since the start, because credit runs from month to month. The demo makes them from the browser's data. */

/** GST began in July 2017. */
const START = '2017-07-01';

/** April of the financial year of this month. */
export const firstOfYear = (month: string): string => shiftMonth(month, -((Number(month.slice(5)) + 8) % 12));

/** Everything up to March after this month. */
export function useGstPapers(month: string | null): View<GstPapers> {
  const { got, ...rest } = useAnswer<GstPapers>('gst_papers', month ? { from: START, to: monthPeriod(shiftMonth(firstOfYear(month), 11)).to } : null);
  const [data, notes, expenses, desk, closings] = [useData(), usePayables((s) => s.notes), useExpenses((s) => s.bills), useGstDesk(), useMonthLock((s) => s.closings)];
  const demo = useMemo(() => (LIVE || !month ? null : demoPapers(data, notes, expenses, desk, closings)), [data, notes, expenses, desk, closings, month]);
  return { ...rest, data: LIVE ? (got?.answer ?? null) : demo };
}

/** GSTR-2B files of the year before this month and of the months after it in the same year. */
export function use2bFiles(month: string | null): View<readonly TwoBFile[]> {
  const { got, ...rest } = useAnswer<{ stamp: string; files: TwoBFile[] }>('gstr_files', month ? { from: `${shiftMonth(month, -11)}-01`, to: monthPeriod(shiftMonth(firstOfYear(month), 11)).to } : null);
  const files = useGstDesk((s) => s.files);
  return { ...rest, data: LIVE ? (got?.answer.files ?? null) : files };
}

/** The GST numbers of the shop, and the one of the place chosen in Settings. */
export function useRegistrations(): { all: Registration[]; here: Registration } {
  const settings = useData((s) => s.settings);
  const snapshot = useLive((s) => s.snapshot);
  return useMemo(() => {
    const all = LIVE && snapshot ? registrations(snapshot.firms) : [demoRegistration(settings)];
    const firm = snapshot?.locations.find((l) => l.id === settings.locationId)?.firm_id;
    return { all, here: all.find((r) => r.firmIds.includes(firm ?? '')) ?? all[0] ?? demoRegistration(settings) };
  }, [settings, snapshot]);
}

/** Which firm works in which place. Empty in the demo, which has one firm. */
export function useFirmOfPlace(): ReadonlyMap<string, string> {
  const places = useLive((s) => s.snapshot?.locations);
  return useMemo(() => new Map(LIVE ? places?.map((l) => [l.id, l.firm_id]) : []), [places]);
}

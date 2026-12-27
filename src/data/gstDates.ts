import { shiftMonth } from './period';

/*
 * Due dates of GST returns, for information. From Notification 82/2020-Central Tax (rules 59 to 61), as read
 * on 27 December 2026. The government often moves a date; the portal has the one that counts.
 */

/** States whose quarterly GSTR-3B is due on the 24th; for all others it is the 22nd. */
const LATER = new Set(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '38']);

export interface DueDate { day: string; form: string; what: string }

export type Filing = 'monthly' | 'quarterly' | 'composition';

/** Everything that falls due after the end of this month because of it. */
export function dueDates(month: string, state: string, filing: Filing): DueDate[] {
  const next = shiftMonth(month, 1);
  const on = (d: number) => `${next}-${String(d).padStart(2, '0')}`;
  const quarterEnd = Number(month.slice(5)) % 3 === 0;
  const year: DueDate[] = month.endsWith('-03') && filing !== 'composition'
    ? [
        { day: `${month.slice(0, 4)}-11-30`, form: 'Credit', what: 'Last day to take credit on bills of this year, or the day GSTR-9 is filed if that is earlier' },
        { day: `${month.slice(0, 4)}-12-31`, form: 'GSTR-9', what: 'Return of the whole year. Small shops may be let off; ask your CA' },
      ]
    : [];
  if (filing === 'composition') {
    return [
      ...(quarterEnd ? [{ day: on(18), form: 'CMP-08', what: 'Tax of the quarter' }] : []),
      ...(month.endsWith('-03') ? [{ day: `${month.slice(0, 4)}-06-30`, form: 'GSTR-4', what: 'Return of the whole year' }] : []),
    ];
  }
  if (filing === 'monthly') {
    return [
      { day: on(11), form: 'GSTR-1', what: 'Sales of the month' },
      { day: on(14), form: 'GSTR-2B', what: 'The portal makes it: match it with your purchases' },
      { day: on(20), form: 'GSTR-3B', what: 'Return and tax of the month' },
      ...year,
    ];
  }
  if (!quarterEnd) {
    return [
      { day: on(13), form: 'IFF', what: 'If you want B2B buyers to get their credit now: B2B sales of the month' },
      { day: on(25), form: 'PMT-06', what: 'Tax of the month in money' },
    ];
  }
  return [
    { day: on(13), form: 'GSTR-1', what: 'Sales of the quarter' },
    { day: on(14), form: 'GSTR-2B', what: 'The portal makes it: match it with your purchases' },
    { day: on(LATER.has(state) ? 24 : 22), form: 'GSTR-3B', what: 'Return and tax of the quarter' },
    ...year,
  ];
}

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Papers } from '../data/papers';
import { addDays, daysBetween, type Period } from '../data/period';
import type { Approval, BuyerHistory, ClosedShift, DueRow } from '../data/reportCentrePeople';
import type { LotState } from '../data/reportCentreStock';
import { useData } from '../data/store';
import { theEngine } from './account';
import { useLive } from './engine';
import { bounds, canShow, papersOf, type PapersAnswer } from './papers';
import { loadError, type View } from './period';

/*
 * The report centre asks the server here. Same promise as period.tsx: no figure before the answer, and
 * none of another period. New is that a long period is asked month by month, so that neither the server
 * nor the page has to take a year of bills in one piece.
 */

/** Longer periods are not asked again by themselves whenever a counter saves a bill. */
export const LONG_DAYS = 62;
const PIECE_DAYS = 31;

export function piecesOf(p: Period): Period[] {
  const out: Period[] = [];
  for (let from = p.from; from <= p.to; from = addDays(from, PIECE_DAYS)) {
    const to = addDays(from, PIECE_DAYS - 1);
    out.push({ from, to: to < p.to ? to : p.to });
  }
  return out;
}

/** One answer out of those of the pieces, oldest first. A bill can be in two of them; the later answer counts. */
export function joinPapers(parts: readonly PapersAnswer[]): PapersAnswer {
  const last = parts.at(-1)!;
  const byId = <T extends { id: string }>(rows: T[]): T[] => [...new Map(rows.map((r) => [r.id, r])).values()];
  return {
    ...last, // what is as of now, such as open udhaar, from the newest answer
    bills: byId(parts.flatMap((p) => p.bills)), returns: byId(parts.flatMap((p) => p.returns)), shifts: byId(parts.flatMap((p) => p.shifts)),
    money: parts.flatMap((p) => p.money),
  };
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
export const withZone = (p: Period) => ({ ...bounds(p), p_zone: zone() });

export interface Progress {
  done: number;
  of: number;
}

/** Runs the questions one after the other. key null: nothing is asked. */
function useSeries<A extends { stamp: string }>(key: string | null, ask: () => readonly (() => Promise<A>)[], follow: boolean): Omit<View<A[]>, 'data'> & { got: A[] | null; progress: Progress | null } {
  const stamp = useLive((s) => s.snapshot?.stamp);
  const online = useLive((s) => s.online);
  const [got, setGot] = useState<{ key: string; stamp: string; answers: A[]; at: string } | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [turn, setTurn] = useState(0);
  const ready = Boolean(stamp);
  const have = got?.key === key;
  const loaded = useRef('');
  useEffect(() => {
    // A long period keeps its answer while the counters go on selling, and the page says so.
    if (key === null || !ready || (!follow && loaded.current === `${key} ${turn}`)) return;
    let mine = true; // answers for a report that was left must not come back later
    void (async () => {
      const at = new Date().toISOString();
      const answers: A[] = [];
      try {
        const questions = ask();
        for (const q of questions) {
          if (questions.length > 1) setProgress({ done: answers.length, of: questions.length });
          answers.push(await q());
          if (!mine) return;
        }
        const newest = answers.at(-1)!.stamp;
        loaded.current = `${key} ${turn}`;
        setGot({ key, stamp: newest, answers, at });
        setFailed(null);
        // The answer is newer than the rest of the screen: bring that up to date too.
        if (newest !== useLive.getState().snapshot?.stamp) void theEngine().sync();
      } catch (e) {
        if (mine) setFailed({ key, message: loadError(e) });
      } finally {
        if (mine) setProgress(null);
      }
    })();
    return () => void (mine = false);
    // online: ask again when the internet is back
  }, [key, ready, online, turn, follow ? stamp : '']);
  return {
    got: have ? got.answers : null, progress, refreshing: follow && have && got.stamp !== stamp, error: failed && failed.key === key ? failed.message : null, at: have ? got.at : null,
    again: () => {
      setFailed(null);
      setTurn((t) => t + 1);
    },
  };
}

export type Loading<T> = View<T> & { progress?: Progress | null };

/** Bills, returns and shifts of a period, however long. null: nothing is asked. */
export function useLongPapers(period: Period | null): Loading<Papers> & { long: boolean } {
  const base = useData();
  const snapshot = useLive((s) => s.snapshot);
  const long = period !== null && daysBetween(period.from, period.to) >= LONG_DAYS;
  const { got, ...rest } = useSeries<PapersAnswer>(
    period ? `${period.from}/${period.to}` : null,
    () => piecesOf(period!).map((p) => () => theEngine().query<PapersAnswer>('shop_papers', bounds(p))),
    !long,
  );
  const data = useMemo(() => {
    if (!got || !period || !snapshot) return null;
    const all = joinPapers(got);
    return canShow(all, snapshot) ? papersOf(all, period, snapshot, base) : null;
  }, [got, snapshot, base]);
  return { ...rest, data, long };
}

/** One question of 20261227001500_live_reports.sql, asked again when something in the shop changes. */
export function useQuestion<A extends { stamp: string }, T>(fn: string, args: Record<string, unknown> | null, read: (a: A) => T): Loading<T> {
  const { got, ...rest } = useSeries<A>(args ? `${fn} ${JSON.stringify(args)}` : null, () => [() => theEngine().query<A>(fn, args!)], true);
  return { ...rest, data: useMemo(() => (got ? read(got[0]!) : null), [got]) };
}

// ------------------------------------------------------------------------------- the answers

const iso = (t: string) => new Date(t).toISOString();

export interface StockAnswer {
  stamp: string;
  rows: { location_id: string; batch_id: string; to_vendor: number; sold: number; back: number; left: number; taxable: number; cost?: number; days: number; last_sold: string | null }[];
}
export const readStock = (a: StockAnswer): LotState[] => a.rows.map((r) => ({
  locationId: r.location_id, batchId: r.batch_id, toVendor: r.to_vendor, sold: r.sold, back: r.back, left: r.left, taxable: r.taxable, days: r.days,
  ...(r.cost === undefined ? {} : { cost: r.cost }), ...(r.last_sold ? { lastSold: iso(r.last_sold) } : {}),
}));

export interface DaysAnswer {
  stamp: string;
  rows: { day: string; location_id: string; bills: number; pairs: number; returned: number; sales: number; taxable: number; tax: number; discount: number }[];
}
export const readDays = (a: DaysAnswer) => a.rows.map(({ location_id, ...r }) => ({ ...r, locationId: location_id }));

export interface BuyersAnswer {
  stamp: string;
  rows: BuyerHistory[];
}
export const readBuyers = (a: BuyersAnswer): BuyerHistory[] => a.rows.map((r) => ({ ...r, first: iso(r.first), seen: iso(r.seen) }));

export interface DuesAnswer {
  stamp: string;
  rows: { party_id: string | null; owed: number; d30: number; d60: number; d90: number; older: number; days: number; advance: number }[];
}
export const readDues = (a: DuesAnswer): DueRow[] => a.rows.map(({ party_id, ...r }) => ({ ...r, partyId: party_id ?? '' }));

export interface PeopleAnswer {
  stamp: string;
  approvals: {
    id: string; at: string; location_id: string; asked_by: string; reason: Approval['reason']; batch_id: string | null; qty: number; list: number | null; asked: number | null;
    given: number | null; note: string | null; status: Approval['status']; decided_by: string | null; decided_at: string | null; bill_no: string | null; order_no: number | null;
  }[];
  shifts: {
    id: string; location_id: string; device: string; opened_at: string; closed_at: string; opened_by: string; closed_by: string; expected: number | null; counted: number | null;
    difference: number | null;
  }[];
}
export const readPeople = (a: PeopleAnswer): { approvals: Approval[]; shifts: ClosedShift[] } => ({
  approvals: a.approvals.map((r) => ({
    id: r.id, at: iso(r.at), locationId: r.location_id, askedBy: r.asked_by, reason: r.reason, qty: r.qty, list: r.list, asked: r.asked, given: r.given, status: r.status,
    ...(r.batch_id ? { batchId: r.batch_id } : {}), ...(r.note ? { note: r.note } : {}), ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
    ...(r.decided_at ? { decidedAt: iso(r.decided_at) } : {}), ...(r.bill_no ? { billNo: r.bill_no } : {}), ...(r.order_no ? { orderNo: String(r.order_no) } : {}),
  })),
  shifts: a.shifts.map((r) => ({
    id: r.id, locationId: r.location_id, counter: r.device, openedAt: iso(r.opened_at), closedAt: iso(r.closed_at), openedBy: r.opened_by, closedBy: r.closed_by,
    expected: r.expected ?? 0, counted: r.counted ?? 0, difference: r.difference ?? 0,
  })),
});

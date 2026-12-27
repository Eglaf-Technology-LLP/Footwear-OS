import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from '../components/ui';
import { allVouchers } from '../data/books';
import { LIVE } from '../data/mode';
import type { Papers } from '../data/papers';
import type { Period } from '../data/period';
import { useData } from '../data/store';
import type { Voucher } from '../domain/ledger';
import { formatTime } from '../lib/util';
import { theEngine } from './account';
import { ServerError } from './api';
import { OLD_DATABASE, useLive } from './engine';
import { booksOf, bounds, canShow, papersOf, type BooksAnswer, type PapersAnswer } from './papers';

/*
 * The books or the papers of one period. The demo has them in the browser. Live, they are asked from
 * the server, again whenever something in the shop changes, and a page never shows figures of another
 * period or of half the papers.
 */

export interface View<T> {
  data: T | null;
  /** Newer papers are on the way; data is the last complete answer for this period. */
  refreshing: boolean;
  error: string | null;
  /** When data was asked. */
  at: string | null;
  again: () => void;
}

export function loadError(e: unknown): string {
  if (e instanceof ServerError && e.code === 'PGRST202') return OLD_DATABASE;
  if (e instanceof ServerError && !e.refused) return 'These papers are on the server, and it did not answer. Check the internet.';
  return e instanceof Error ? e.message : 'Could not be loaded';
}

interface Got<A> { key: string; stamp: string; answer: A; at: string }

/** One question about a period, kept until the period or the shop changes. */
export function useAnswer<A extends { stamp: string }>(fn: string, period: Period | null) {
  const stamp = useLive((s) => s.snapshot?.stamp);
  const online = useLive((s) => s.online);
  const key = period ? `${period.from}/${period.to}` : '';
  const [got, setGot] = useState<Got<A> | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!LIVE || !period || !stamp) return;
    let mine = true; // an answer for a period that was left must not come back later
    const at = new Date().toISOString();
    theEngine().query<A>(fn, bounds(period)).then(
      (answer) => {
        if (!mine) return;
        setGot({ key, stamp: answer.stamp, answer, at });
        setFailed(null);
        // The papers are newer than the rest of the screen: bring that up to date too.
        if (answer.stamp !== useLive.getState().snapshot?.stamp) void theEngine().sync();
      },
      (e: unknown) => mine && setFailed({ key, message: loadError(e) }),
    );
    return () => void (mine = false);
    // online: ask again when the internet is back
  }, [fn, key, stamp, online, turn]);
  const now = got?.key === key ? got : null;
  return {
    got: now, refreshing: now !== null && now.stamp !== stamp, error: failed?.key === key ? failed.message : null, at: now?.at ?? null,
    again: () => {
      setFailed(null);
      setTurn((t) => t + 1);
    },
  };
}

/** null: nothing is asked. */
export function useBooks(period: Period | null): View<readonly Voucher[]> {
  const base = useData();
  const { got, ...rest } = useAnswer<BooksAnswer>('shop_books', period);
  const data = useMemo(() => (LIVE ? (got && period ? booksOf(got.answer, period) : null) : null), [got]);
  const demo = useMemo(() => (LIVE ? null : allVouchers(base)), [base]);
  return { ...rest, data: demo ?? data };
}

export function usePapers(period: Period | null): View<Papers> {
  const base = useData();
  const snapshot = useLive((s) => s.snapshot);
  const { got, ...rest } = useAnswer<PapersAnswer>('shop_papers', period);
  const data = useMemo(
    () => (LIVE ? (got && period && snapshot && canShow(got.answer, snapshot) ? papersOf(got.answer, period, snapshot, base) : null) : base),
    [got, snapshot, base],
  );
  return { ...rest, data };
}

/** Shows the page of a period only when its papers are here, and says so when they are not. */
export function Loaded<T>({ view, children }: { view: View<T>; children: (data: T) => ReactNode }) {
  const { data, error, refreshing, at, again } = view;
  return (
    <>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">
          <span>{error}{data !== null && at ? ` What you see is from ${formatTime(at)}.` : ''}</span>
          <Button onClick={again}>Try again</Button>
        </div>
      ) : null}
      {data === null ? (error ? null : <p role="status" className="p-10 text-center text-sm text-slate-600">Loading this period…</p>) : null}
      {data !== null && refreshing && !error ? <p role="status" className="text-xs text-slate-500">Something changed in the shop. Loading the newest papers…</p> : null}
      {data === null ? null : children(data)}
    </>
  );
}

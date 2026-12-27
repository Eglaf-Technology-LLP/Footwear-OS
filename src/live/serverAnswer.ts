import { useEffect, useState } from 'react';
import { LIVE } from '../data/mode';
import { theEngine } from './account';
import { useLive } from './engine';
import { loadError, type View } from './period';

/**
 * One question to the server that is not about the papers of a period, asked again whenever something in
 * the shop changes. args null: nothing is asked. No figure of another question is ever shown for this one.
 */
export function useServer<A extends { stamp: string }>(fn: string, args: Record<string, unknown> | null): View<A> {
  const stamp = useLive((s) => s.snapshot?.stamp);
  const online = useLive((s) => s.online);
  const key = args ? `${fn}:${JSON.stringify(args)}` : '';
  const [got, setGot] = useState<{ key: string; answer: A; at: string } | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!LIVE || !args || !stamp) return;
    let mine = true;
    const at = new Date().toISOString();
    theEngine().query<A>(fn, args).then(
      (answer) => {
        if (!mine) return;
        setGot({ key, answer, at });
        setFailed(null);
        if (answer.stamp !== useLive.getState().snapshot?.stamp) void theEngine().sync();
      },
      (e: unknown) => mine && setFailed({ key, message: loadError(e) }),
    );
    return () => void (mine = false);
  }, [key, stamp, online, turn]);
  const now = got?.key === key && key ? got : null;
  return {
    data: now?.answer ?? null, refreshing: now !== null && now.answer.stamp !== stamp, error: key && failed?.key === key ? failed.message : null, at: now?.at ?? null,
    again: () => {
      setFailed(null);
      setTurn((t) => t + 1);
    },
  };
}

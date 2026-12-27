import { useLayoutEffect, useRef, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import type { Staff } from '../data/types';
import { LanguagePicker } from './LanguagePicker';

const TRIES = 5;
const WAIT_MS = 30_000;
const KEY = 'fos-pin-tries';

/** Wrong PINs in a row on this device, kept so that opening the page again does not start afresh. */
function readTries(): { wrong: number; until: number } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '') as { wrong?: unknown; until?: unknown };
    return { wrong: Number(v.wrong) || 0, until: Number(v.until) || 0 };
  } catch {
    return { wrong: 0, until: 0 };
  }
}

/**
 * 4-digit PIN entry. Used to take over the counter (no logout) and for a manager or the owner to
 * approve something at the counter. onSubmit returns an error message, or null when accepted.
 */
export function PinPad({
  title,
  subtitle,
  onSubmit,
  onCancel,
  hintStaff,
}: {
  title: string;
  subtitle?: string;
  onSubmit: (pin: string) => string | null | Promise<string | null>;
  onCancel?: () => void;
  /** Demo only: shows the PINs so a client can try the prototype. */
  hintStaff?: readonly Staff[];
}) {
  const [pin, showPin] = useState('');
  // The digits so far. A fast typist presses the next key before the screen is drawn again.
  const typed = useRef('');
  const setPin = (next: string) => {
    typed.current = next;
    showPin(next);
  };
  const [error, setError] = useState<string | null>(null);
  const checking = useRef(false);

  // onSubmit runs outside any state updater: React may call updaters twice in development,
  // and a PIN approval must never be recorded twice.
  const press = async (digit: string) => {
    if (typed.current.length >= 4 || checking.current) return;
    const next = typed.current + digit;
    setError(null);
    if (next.length < 4) {
      setPin(next);
      return;
    }
    const tries = readTries();
    if (tries.until > Date.now()) {
      setError(`Too many wrong PINs. Wait ${Math.ceil((tries.until - Date.now()) / 1000)} seconds.`);
      setPin('');
      return;
    }
    checking.current = true;
    let err: string | null;
    try {
      err = await onSubmit(next);
    } finally {
      checking.current = false;
    }
    if (err) {
      const wrong = tries.wrong + 1;
      const stop = wrong >= TRIES;
      localStorage.setItem(KEY, JSON.stringify(stop ? { wrong: 0, until: Date.now() + WAIT_MS } : { wrong, until: 0 }));
      setError(stop ? `Too many wrong PINs. Wait ${WAIT_MS / 1000} seconds.` : err);
      setPin('');
    } else {
      localStorage.removeItem(KEY);
      setPin(next);
    }
  };
  const erase = () => {
    if (!checking.current) setPin(typed.current.slice(0, -1));
  };

  const onKey = (e: KeyboardEvent) => {
    if (/^\d$/.test(e.key)) void press(e.key);
    else if (e.key === 'Backspace') erase();
    else if (e.key === 'Escape' && onCancel) onCancel();
  };
  const latest = useRef(onKey);
  // One listener, there as soon as the pad can be seen, so that no key is lost.
  useLayoutEffect(() => {
    latest.current = onKey;
  });
  useLayoutEffect(() => {
    const listen = (e: KeyboardEvent) => latest.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-950/80 p-4">
      <div className="w-full max-w-xs rounded-3xl bg-white p-6 shadow-2xl">
        <div className="-mt-3 -mr-3 flex justify-end"><LanguagePicker /></div>
        <div className="flex flex-col items-center text-center">
          <div className="mb-2 rounded-2xl bg-brand-800 p-3 text-accent">
            <Lock size={20} />
          </div>
          <h2 className="text-lg font-semibold">{title}</h2>
          {subtitle ? <p className="mt-1 text-sm text-slate-500">{subtitle}</p> : null}
        </div>
        <div className="my-5 flex justify-center gap-3" aria-label={`${pin.length} of 4 digits entered`}>
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={`h-3.5 w-3.5 rounded-full ${i < pin.length ? 'bg-brand-600' : 'bg-slate-200'}`}
            />
          ))}
        </div>
        <p className="mb-3 h-5 text-center text-sm font-medium text-rose-600">{error}</p>
        <div className="grid grid-cols-3 gap-2">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => void press(k)}
              className="num h-14 rounded-2xl bg-brand-50 text-xl font-semibold text-brand-900 transition hover:bg-brand-100 active:bg-brand-200"
            >
              {k}
            </button>
          ))}
          <button
            type="button"
            onClick={() => (onCancel ? onCancel() : setPin(''))}
            className="h-14 rounded-xl text-sm font-medium text-slate-500 hover:bg-slate-100"
          >
            {onCancel ? 'Cancel' : 'Clear'}
          </button>
          <button
            type="button"
            onClick={() => void press('0')}
            className="num h-14 rounded-2xl bg-brand-50 text-xl font-semibold text-brand-900 transition hover:bg-brand-100 active:bg-brand-200"
          >
            0
          </button>
          <button
            type="button"
            onClick={erase}
            className="flex h-14 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Delete digit"
          >
            <Delete size={20} />
          </button>
        </div>
        {hintStaff ? (
          <div className="mt-5 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
            <div className="mb-1 font-semibold">Demo PINs</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              {hintStaff.map((s) => (
                <span key={s.id}>
                  {s.name} ({s.role}): <span className="num font-semibold">{s.pin}</span>
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

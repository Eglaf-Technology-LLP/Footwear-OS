import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Delete } from 'lucide-react';
import { useCounterLook } from '../data/counterWork';

/**
 * A box for a number. With big buttons on, the device's own keyboard stays away and a number pad opens:
 * under the box in a dialog (`inside`), else at the bottom left, so that it never lies over the buttons of the bill.
 * A real keyboard and a scanner still type into it.
 */
export function PadInput({ value, onValue, dot = false, onDone, wrap = '', inside = false, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'inputMode'> & {
  value: string; onValue: (v: string) => void; dot?: boolean; onDone?: () => void; wrap?: string; inside?: boolean;
}) {
  const touch = useCounterLook((s) => s.touch);
  const [open, setOpen] = useState(false);
  const clean = (v: string) => v.replace(dot ? /[^\d.]/g : /\D/g, '').slice(0, rest.maxLength && rest.maxLength > 0 ? rest.maxLength : 12);
  const press = (k: string) => onValue(k === 'back' ? value.slice(0, -1) : k === 'clear' ? '' : clean(value + k));
  const key = 'num rounded-xl bg-white py-3 text-xl font-semibold ring-1 ring-slate-300 active:bg-brand-100';
  const pad = touch && open ? (
    <div role="group" aria-label="Number pad" className={`grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-2 ring-1 ring-slate-300 ${inside ? 'my-2 w-full' : 'no-print fixed inset-x-0 bottom-0 z-50 shadow-xl lg:inset-x-auto lg:bottom-4 lg:left-4 lg:w-72'}`} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => <button key={k} type="button" tabIndex={-1} className={key} onClick={() => press(k)}>{k}</button>)}
      <button type="button" tabIndex={-1} className={key} onClick={() => press(dot ? '.' : 'clear')}>{dot ? '.' : 'C'}</button>
      <button type="button" tabIndex={-1} className={key} onClick={() => press('0')}>0</button>
      <button type="button" tabIndex={-1} aria-label="Remove one digit" className={`${key} flex items-center justify-center`} onClick={() => press('back')}><Delete size={22} /></button>
      <button type="button" tabIndex={-1} className="col-span-3 rounded-xl bg-brand-700 py-3 text-base font-semibold text-white" onClick={() => { onDone?.(); setOpen(false); if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }}>Done</button>
    </div>
  ) : null;
  return (
    <div className={wrap}>
      <input
        {...rest} value={value} inputMode={touch ? 'none' : dot ? 'decimal' : 'numeric'} onChange={(e) => onValue(clean(e.target.value))}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => { if (!inside) setOpen(false); }}
      />
      {inside ? pad : pad && createPortal(pad, document.body)}
    </div>
  );
}

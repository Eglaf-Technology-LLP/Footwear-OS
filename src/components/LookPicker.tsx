import { useState } from 'react';
import { Check, Palette } from 'lucide-react';
import { LOOKS, setLook, useLook } from '../lib/look';
import { Modal } from './ui';

/** The colours of this device; nobody else's screen changes. */
export function LookPicker() {
  const [open, setOpen] = useState(false);
  const look = useLook();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Colours" title="Colours of this device" className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-brand-700">
        <Palette size={17} />
      </button>
      {open ? (
        <Modal title="Colours of this device" onClose={() => setOpen(false)}>
          <div className="grid grid-cols-2 gap-3">
            {LOOKS.map((l) => (
              <button
                key={l.id}
                type="button"
                data-look={l.id}
                aria-pressed={look === l.id}
                onClick={() => setLook(l.id)}
                className={`overflow-hidden rounded-2xl bg-white text-left ring-1 transition ${look === l.id ? 'ring-2 ring-brand-600' : 'ring-slate-200 hover:ring-brand-400'}`}
              >
                <span className="flex h-16 items-end gap-1.5 bg-brand-900 p-2.5">
                  <span className="h-7 flex-1 rounded-lg bg-brand-600" />
                  <span className="h-7 w-10 rounded-lg bg-brand-100" />
                  <span className="h-7 w-7 rounded-lg bg-accent" />
                </span>
                <span className="flex items-center justify-between gap-2 p-2.5">
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{l.name}</span>
                    <span className="block text-xs text-slate-500">{l.about}</span>
                  </span>
                  {look === l.id ? <Check size={18} className="shrink-0 text-brand-700" /> : null}
                </span>
              </button>
            ))}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

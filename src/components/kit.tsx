import { useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useCounter, useData } from '../data/store';
import { LIVE } from '../data/mode';
import type { PartyKind, Staff } from '../data/types';
import { isCounter, useLive } from '../live/engine';
import { inputClass } from '../features/stockin/Field';

/** Shared building blocks of the back-office modules. */

export type Notify = (message: string, tone?: 'info' | 'warn' | 'error') => void;
export interface ModuleProps {
  notify: Notify;
}

/** The person at this device. Modules open only after a PIN, so there always is one. */
export function useMe(): Staff {
  const staff = useData((s) => s.staff);
  const id = useCounter((s) => s.activeStaffId);
  const me = staff.find((s) => s.id === id);
  if (!me) throw new Error('No one is at the device');
  return me;
}

/**
 * May this person do an owner's or manager's work here? Live, a PIN at a counter is not enough: the
 * server wants their own login.
 */
export function useSenior(): boolean {
  const { role } = useMe();
  const counter = useLive(isCounter);
  return (role === 'owner' || role === 'manager') && !(LIVE && counter);
}

/** Runs a change on the server and says how it went. Nothing is shown as saved before the answer. */
export function useChange(notify: Notify) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<string>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      notify(await work());
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Not saved', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** Runs an action and shows its error, so a rule that refuses never breaks the page. */
export function attempt(notify: Notify, action: () => string | void): boolean {
  try {
    const message = action();
    if (message) notify(message);
    return true;
  } catch (e) {
    notify(e instanceof Error ? e.message : 'Not saved', 'error');
    return false;
  }
}

export function Page({ icon: Icon, title, hint, actions, children }: { icon: LucideIcon; title: string; hint?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
              <span className="rounded-xl bg-brand-100 p-2 text-brand-700"><Icon size={20} /></span> {title}
            </h1>
            {hint ? <p className="text-sm text-slate-500">{hint}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">{actions}</div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`rounded-2xl bg-white p-3 ring-1 ring-slate-200 ${className}`}>
      {title ? <h2 className="mb-2 text-sm font-semibold text-slate-700">{title}</h2> : null}
      {children}
    </section>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: readonly { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
            value === o.id ? 'bg-brand-800 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export interface Column<T> {
  head: string;
  cell: (row: T) => ReactNode;
  right?: boolean;
}

export function Table<T>({ rows, columns, keyOf, empty }: { rows: readonly T[]; columns: readonly Column<T>[]; keyOf: (row: T) => string; empty: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs text-slate-500">
          <tr>
            {columns.map((c, i) => (
              <th key={i} className={`px-3 py-2 font-medium ${c.right ? 'text-right' : 'text-left'}`}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={keyOf(r)} className="border-t border-slate-100">
              {columns.map((c, i) => (
                <td key={i} className={`px-3 py-2 ${c.right ? 'num text-right' : '[&>button]:text-left'}`}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-3 py-6 text-center text-slate-500">
                {empty}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function PartySelect({ label, kinds, value, onChange }: { label: string; kinds: readonly PartyKind[]; value: string; onChange: (id: string) => void }) {
  const parties = useData((s) => s.parties);
  return (
    <select aria-label={label} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose…</option>
      {parties
        .filter((p) => kinds.includes(p.kind))
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.mobile ? ` · ${p.mobile}` : ''}
          </option>
        ))}
    </select>
  );
}

/** Opens WhatsApp with the message ready; the person presses send. */
export function waLink(mobile: string, text: string): string {
  return `https://wa.me/91${mobile}?text=${encodeURIComponent(text)}`;
}

export function downloadFile(name: string, content: string | Uint8Array<ArrayBuffer>, type = 'text/csv;charset=utf-8'): void {
  // The byte-order mark makes Excel read ₹ and Hindi correctly.
  const url = URL.createObjectURL(new Blob([typeof content === 'string' && type.startsWith('text/csv') ? '\uFEFF' + content : content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** CSV with every cell quoted. A leading = + - @ is defused so Excel does not run it as a formula. */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  const cell = (v: string | number) => {
    const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

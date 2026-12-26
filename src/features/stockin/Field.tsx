import type { InputHTMLAttributes, ReactNode } from 'react';

export const inputClass =
  'w-full rounded-lg bg-white px-2.5 py-2 text-sm ring-1 ring-slate-300 outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-50';

export function Field({ label, hint, className = '', children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function RupeeInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute top-2 left-2.5 text-sm text-slate-400">₹</span>
      <input {...props} inputMode="decimal" autoComplete="off" className={`num ${inputClass} pl-6`} />
    </span>
  );
}

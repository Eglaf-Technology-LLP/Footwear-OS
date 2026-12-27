import { useMemo } from 'react';
import type { ReportColumn } from '../../components/ReportTable';
import type { Notify } from '../../components/kit';
import type { GstMonth, Heads } from '../../data/gst';
import type { Chain, GstPapers, InwardRow, Registration } from '../../data/gstBooks';
import { RupeeInput } from '../stockin/Field';

export const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

/** What the tabs of one GST number and month work with. */
export interface GstDesk {
  p: GstPapers;
  r: Registration;
  /** The shop has more than one GST number. */
  many: boolean;
  rows: InwardRow[];
  chain: Chain;
  g: GstMonth;
  month: string;
  notify: Notify;
}

export const headColumns = <T extends Heads & { taxable: number }>(): ReportColumn<T>[] => [
  { head: 'Taxable', kind: 'money', total: true, value: (x) => x.taxable },
  { head: 'CGST', kind: 'money', total: true, value: (x) => x.cgst },
  { head: 'SGST', kind: 'money', total: true, value: (x) => x.sgst },
  { head: 'IGST', kind: 'money', total: true, value: (x) => x.igst },
];

export const useSubtitle = (r: Registration, month: string) => useMemo(() => `${r.name}, GSTIN ${r.gstin || 'none'}, ${monthName(month)}`, [r, month]);

export interface HeadText { igst: string; cgst: string; sgst: string }
export const textOf = (h: Partial<Heads>): HeadText => {
  const one = (n = 0) => (n ? String(n / 100) : '');
  return { igst: one(h.igst), cgst: one(h.cgst), sgst: one(h.sgst) };
};

/** One line of the form with a box for each tax. */
export function HeadInputs({ label, hint, value, onChange, noIgst = false }: { label: string; hint?: string; value: HeadText; onChange: (v: HeadText) => void; noIgst?: boolean }) {
  return (
    <fieldset className="grid items-center gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr]">
      <legend className="sr-only">{label}</legend>
      <span className="text-sm">{label}{hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}</span>
      {(['igst', 'cgst', 'sgst'] as const).map((h) => (noIgst && h === 'igst' ? <span key={h} className="hidden sm:block" /> : (
        <RupeeInput key={h} aria-label={`${label}, ${h.toUpperCase()}`} placeholder={h.toUpperCase()} value={value[h]} onChange={(e) => onChange({ ...value, [h]: e.target.value })} />
      )))}
    </fieldset>
  );
}

export function Checks({ title, list }: { title: string; list: readonly string[] }) {
  if (list.length === 0) return null;
  return (
    <section aria-label={title} className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
      <h2 className="mb-1 font-semibold">{title}</h2>
      <ul className="list-disc space-y-1 pl-5">{list.map((c) => <li key={c}>{c}</li>)}</ul>
    </section>
  );
}

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, FileSpreadsheet, Printer } from 'lucide-react';
import { useData } from '../data/store';
import { formatINR } from '../domain/money';
import { formatDate } from '../lib/util';
import { toXlsx, type XCell, type XKind } from '../lib/xlsx';
import { inputClass } from '../features/stockin/Field';
import { downloadFile, toCsv } from './kit';
import { PrintDialog, cellClass } from './PrintDialog';
import { Button } from './ui';

export interface ReportColumn<T> {
  head: string;
  /** Money in paise, percent as 12.5, date as YYYY-MM-DD. */
  value: (row: T) => XCell;
  kind?: XKind;
  /** Added up under the table. A function gives the figure itself, such as a margin of all rows. */
  total?: boolean | ((rows: readonly T[]) => XCell);
  /** What the screen shows, when it is more than the value. */
  show?: (row: T) => ReactNode;
}

const PAGE = 200;

export function showCell(v: XCell, kind: XKind = 'text'): string {
  if (v === null || v === undefined || v === '') return '';
  if (kind === 'money' && typeof v === 'number') return formatINR(v);
  if (kind === 'percent' && typeof v === 'number') return `${Math.round(v * 10) / 10}%`;
  if (kind === 'number' && typeof v === 'number') return v.toLocaleString('en-IN');
  // The word Total may stand under a column of dates.
  return kind === 'date' && typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v) ? formatDate(`${v.slice(0, 10)}T12:00:00`) : String(v);
}

const compare = (a: XCell, b: XCell): number => {
  const [x, y] = [a ?? '', b ?? ''];
  if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1;
  return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en-IN', { numeric: true });
};

/** The total row; null when no column has a total. */
export function totalsOf<T>(rows: readonly T[], columns: readonly ReportColumn<T>[]): XCell[] | null {
  if (!columns.some((c) => c.total)) return null;
  return columns.map((c, i) => {
    if (typeof c.total === 'function') return c.total(rows);
    if (c.total) return rows.reduce((a, r) => a + (Number(c.value(r)) || 0), 0);
    return i === 0 ? 'Total' : '';
  });
}

/** One report: search, sort by any column, totals of what is shown, and the same rows in Excel, CSV and on paper. */
export function ReportTable<T>({ title, subtitle, file, rows, columns, keyOf, empty = 'Nothing in this period.', onOpen, children }: {
  title: string;
  /** Period and store, printed under the title. */
  subtitle?: string;
  /** Name of the downloaded file, without its ending. */
  file: string;
  rows: readonly T[];
  columns: readonly ReportColumn<T>[];
  keyOf: (row: T) => string;
  empty?: string;
  onOpen?: (row: T) => void;
  /** More filters, beside the search. */
  children?: ReactNode;
}) {
  const business = useData((s) => s.settings.businessName);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ i: number; down: boolean } | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [printing, setPrinting] = useState(false);
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length === 0 ? [...rows] : rows.filter((r) => {
      const text = columns.map((c) => `${c.value(r) ?? ''} ${showCell(c.value(r), c.kind)}`).join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const c = sort ? columns[sort.i] : undefined;
    if (!c) return found;
    return found.sort((a, b) => {
      const [x, y] = [c.value(a), c.value(b)];
      // Empty cells stay at the end both ways.
      const blank = (x ?? '') === '' || (y ?? '') === '';
      return blank || !sort!.down ? compare(x, y) : compare(y, x);
    });
  }, [rows, columns, query, sort]);
  const totals = useMemo(() => totalsOf(shown, columns), [shown, columns]);
  const right = (c: ReportColumn<T>) => (c.kind && c.kind !== 'text' && c.kind !== 'date' ? 'num text-right' : 'text-left');
  const cells = (): XCell[][] => shown.map((r) => columns.map((c) => c.value(r)));
  const heads = columns.map((c) => c.head);

  const excel = () => {
    const about: XCell[][] = [[`${business}: ${title}`], [subtitle ?? ''], heads];
    const bytes = toXlsx([{ name: title, head: 3, kinds: columns.map((c) => c.kind ?? 'text'), rows: [...about, ...cells(), ...(totals ? [totals] : [])], total: totals !== null }]);
    downloadFile(`${file}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };
  const csv = () => downloadFile(`${file}.csv`, toCsv([heads, ...cells().map((r) => r.map((v, i) => (columns[i]!.kind === 'money' && typeof v === 'number' ? v / 100 : (v ?? ''))))]));

  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <input type="search" aria-label={`Search ${title}`} placeholder="Search" className={`${inputClass} !w-48`} value={query} onChange={(e) => setQuery(e.target.value)} />
          {children}
        </div>
        <div className="flex gap-1.5">
          <Button onClick={excel} disabled={shown.length === 0}><FileSpreadsheet size={16} /> Excel</Button>
          <Button onClick={csv} disabled={shown.length === 0}>CSV</Button>
          <Button onClick={() => setPrinting(true)} disabled={shown.length === 0}><Printer size={16} /> Print</Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              {columns.map((c, i) => {
                const on = sort?.i === i;
                return (
                  <th key={c.head} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'} className={`px-3 py-2 font-medium ${right(c)}`}>
                    <button type="button" className="inline-flex items-center gap-0.5 whitespace-nowrap hover:text-slate-900" onClick={() => setSort(on ? (sort.down === (right(c) !== 'text-left') ? { i, down: !sort.down } : null) : { i, down: right(c) !== 'text-left' })}>
                      {c.head}
                      {on ? sort.down ? <ArrowDown size={12} /> : <ArrowUp size={12} /> : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, limit).map((r) => (
              <tr key={keyOf(r)} className="border-t border-slate-100">
                {columns.map((c, i) => {
                  const text = c.show ? c.show(r) : showCell(c.value(r), c.kind);
                  return (
                    <td key={c.head} className={`px-3 py-2 ${right(c)} ${c.kind === 'date' ? 'whitespace-nowrap' : ''} ${c.kind === 'money' && Number(c.value(r)) < 0 ? 'text-rose-700' : ''}`}>
                      {i === 0 && onOpen ? <button type="button" className="text-left font-medium text-indigo-700 hover:underline" onClick={() => onOpen(r)}>{text}</button> : text}
                    </td>
                  );
                })}
              </tr>
            ))}
            {shown.length === 0 ? <tr><td colSpan={columns.length} className="px-3 py-6 text-center text-slate-500">{query && rows.length > 0 ? 'Nothing matches the search.' : empty}</td></tr> : null}
          </tbody>
          {totals && shown.length > 0 ? (
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                {columns.map((c, i) => <td key={c.head} className={`px-3 py-2 ${right(c)}`}>{showCell(totals[i], c.kind)}</td>)}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <p className="text-xs text-slate-500">
        {shown.length} {shown.length === 1 ? 'row' : 'rows'}{shown.length < rows.length ? ` of ${rows.length}` : ''}.{totals ? ' The total counts all of them.' : ''}
        {shown.length > limit ? <button type="button" className="ml-2 font-medium text-indigo-700" onClick={() => setLimit(limit + PAGE * 5)}>Show more ({shown.length - limit} left)</button> : null}
      </p>
      {printing ? (
        <PrintDialog title={title} onClose={() => setPrinting(false)}>
          <h1 className="text-base font-bold">{business}</h1>
          <p className="mb-2">{title}{subtitle ? ` · ${subtitle}` : ''}</p>
          <table className="w-full border-collapse text-[10px]">
            <thead><tr>{columns.map((c) => <th key={c.head} className={`${cellClass} ${right(c)}`}>{c.head}</th>)}</tr></thead>
            <tbody>
              {shown.map((r) => <tr key={keyOf(r)} className="break-inside-avoid">{columns.map((c) => <td key={c.head} className={`${cellClass} ${right(c)}`}>{showCell(c.value(r), c.kind)}</td>)}</tr>)}
              {totals ? <tr className="font-bold">{columns.map((c, i) => <td key={c.head} className={`${cellClass} ${right(c)}`}>{showCell(totals[i], c.kind)}</td>)}</tr> : null}
            </tbody>
          </table>
        </PrintDialog>
      ) : null}
    </section>
  );
}

import { useMemo, type ReactNode } from 'react';
import { ReportTable, type ReportColumn } from '../../components/ReportTable';
import type { Voucher } from '../../domain/ledger';
import { addDays, type Period, type QuickPeriod } from '../../data/period';
import { marginOf, sum, type DayRow, type MoneyRow } from '../../data/reportCentre';
import type { Approval, BuyerHistory, ClosedShift, DueRow } from '../../data/reportCentrePeople';
import type { LotState } from '../../data/reportCentreStock';
import { namesOf, percent, type GroupRow, type SaleFact } from '../../data/reports';
import type { DataState } from '../../data/store';
import type { Papers } from '../../data/papers';

/* What a report of the centre is. The list itself is in catalog.tsx. */

export const REPORT_GROUPS = ['Sales', 'Stock and buying', 'People', 'Customers and parties', 'Profit'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

/** Data a report is made from. Only these are asked from the server. */
export interface Sources {
  /** Bills, returns and shifts of the period. */
  papers: Papers;
  days: readonly DayRow[];
  stock: readonly LotState[];
  buyers: readonly BuyerHistory[];
  people: { approvals: readonly Approval[]; shifts: readonly ClosedShift[] };
  dues: readonly DueRow[];
  money: readonly MoneyRow[];
  vendors: readonly Voucher[];
}
export type SourceName = keyof Sources;

export interface Asked {
  period: Period;
  store: string;
  today: string;
  isOwner: boolean;
  /** Answers of the report's own filters. */
  picked: Record<string, string>;
}

/** What a report sees. Asking for a source it did not name is a mistake in the report, not of the shop. */
export class Ctx {
  readonly asked: Asked;
  readonly base: DataState;
  private readonly sources: Partial<Sources>;
  /** Pairs sold and returned in the period, in the chosen store. */
  readonly facts: readonly SaleFact[];
  readonly names: ReturnType<typeof namesOf>;
  constructor(asked: Asked, base: DataState, sources: Partial<Sources>, facts: readonly SaleFact[]) {
    this.asked = asked;
    this.base = base;
    this.sources = sources;
    this.facts = facts;
    this.names = namesOf(base);
  }
  get<K extends SourceName>(name: K): Sources[K] {
    const s = this.sources[name];
    if (s === undefined) throw new Error(`This report did not ask for ${name}`);
    return s as Sources[K];
  }
  pick = (id: string): string => this.asked.picked[id] ?? '';
}

export interface ReportFilter {
  id: string;
  label: string;
  options: readonly { id: string; label: string }[];
}

export interface Report {
  id: string;
  group: ReportGroup;
  title: string;
  /** One line: what it counts. */
  about: string;
  needs: readonly SourceName[];
  /** Missing: the report is about now, not about a period. */
  start?: QuickPeriod | 'days90';
  /** Fewer days than this say nothing. */
  minDays?: number;
  /** May the store be chosen? */
  store?: boolean;
  filters?: readonly ReportFilter[];
  ownerOnly?: boolean;
  view: (c: Ctx, frame: Frame) => ReactNode;
}

export interface Frame {
  subtitle: string;
  file: string;
  openBill: (billId: string) => void;
}

interface Spec<T> extends Omit<Report, 'view'> {
  rows: (c: Ctx) => readonly T[];
  columns: (c: Ctx) => readonly ReportColumn<T>[];
  keyOf: (row: T) => string;
  /** The first column opens this bill. */
  bill?: (row: T) => string;
  empty?: string;
}

function Shown<T>({ spec, c, frame }: { spec: Spec<T>; c: Ctx; frame: Frame }) {
  const rows = useMemo(() => spec.rows(c), [spec, c]);
  const columns = useMemo(() => spec.columns(c), [spec, c]);
  const { bill } = spec;
  return (
    <ReportTable
      title={spec.title}
      subtitle={frame.subtitle}
      file={frame.file}
      rows={rows}
      columns={columns}
      keyOf={spec.keyOf}
      {...(bill ? { onOpen: (r: T) => frame.openBill(bill(r)) } : {})}
      {...(spec.empty ? { empty: spec.empty } : {})}
    />
  );
}

/** Keeps the type of the rows between rows, columns and keyOf, and forgets it for the list. */
export function report<T>(spec: Spec<T>): Report {
  return { ...spec, view: (c, frame) => <Shown spec={spec} c={c} frame={frame} /> };
}

// ------------------------------------------------------------------------------- columns

export const text = <T,>(head: string, value: (r: T) => string | null): ReportColumn<T> => ({ head, value });
/** Names of items are long: without a width a wide table squeezes them to one word a line. */
export const item = <T,>(value: (r: T) => string, head = 'Item'): ReportColumn<T> => ({ head, value, show: (r) => <span className="block min-w-40">{value(r)}</span> });
export const date = <T,>(head: string, value: (r: T) => string | null): ReportColumn<T> => ({ head, value, kind: 'date' });
export const money = <T,>(head: string, value: (r: T) => number | null, total = true): ReportColumn<T> => ({ head, value, kind: 'money', total });
export const num = <T,>(head: string, value: (r: T) => number | null, total = true): ReportColumn<T> => ({ head, value, kind: 'number', total });
/** No total unless it is worked out from all rows: percents do not add up. */
export const share = <T,>(head: string, value: (r: T) => number | null, total?: (rows: readonly T[]) => number | null): ReportColumn<T> => ({ head, value, kind: 'percent', ...(total ? { total } : {}) });
/** "10 Dec 2026, 5:30 pm" sorts wrongly as text, so the time is a column of its own. */
export const time = <T,>(head: string, value: (r: T) => string): ReportColumn<T> => ({
  head, value: (r) => { const d = new Date(value(r)); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; },
});

/** The usual figures of a group of pairs. */
export const salesColumns = <T extends GroupRow>(): ReportColumn<T>[] => [
  // A bill with pairs of two groups is counted in both, so there is no total.
  num('Bills', (r) => r.bills, false),
  num('Pairs, less returns', (r) => r.pairs),
  num('Returned', (r) => r.returned),
  money('Sales with GST', (r) => r.sales),
  money('Sales without GST', (r) => r.taxable),
  money('GST', (r) => r.tax),
  money('Discount', (r) => r.discount),
];
export const shareOf = <T extends GroupRow>(all: number): ReportColumn<T> => share('Share of sales', (r) => percent(r.sales, all), (rows) => percent(sum(rows, (r) => r.sales), all));

export const profitColumns = <T extends { taxable: number; profit: number; pairs: number }>(): ReportColumn<T>[] => [
  num('Pairs, less returns', (r) => r.pairs),
  money('Sales without GST', (r) => r.taxable),
  money('Cost', (r) => r.taxable - r.profit),
  money('Profit', (r) => r.profit),
  share('Margin %', marginOf, (rows) => marginOf({ profit: sum(rows, (r) => r.profit), taxable: sum(rows, (r) => r.taxable) })),
];

export const days90 = (today: string): Period => ({ from: addDays(today, -89), to: today });

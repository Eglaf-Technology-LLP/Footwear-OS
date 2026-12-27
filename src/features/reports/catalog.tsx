import { compareSizes } from '../../domain/sizes';
import { formatDate } from '../../lib/util';
import {
  MODES, WEEKDAYS, average, buyerFinder, byChannel, byMonth, cancelledBills, daysAgainst, discountKinds, hoursByWeekday, linesBelowCost, marginOf, modeDays, moneyDays,
  monthsAgainst, offersUsed, priceBand, returnsRegister, salesRegister, sum, CHANNEL_NAMES, type Against, type CancelledRow, type DiscountRow, type HourRow, type Metric, type ModeDay, type MoneyDay, type RegisterRow, type ReturnRow, type VersusRow,
} from '../../data/reportCentre';
import {
  APPROVAL_NAMES, STATUS_NAMES, cashByPerson, discountOf, newAgainstReturning, notSeen, retailers, sellers, topBuyers, vendorDues, type Approval, type AwayRow, type CashPerson, type ClosedShift, type DueRow, type NewOldRow, type SellerRow, type TopBuyer, type VendorDue,
} from '../../data/reportCentrePeople';
import { SPEEDS, abc, itemRows, lotRows, sizeCurve, vendorRows, type AbcRow, type ItemRow, type LotRow, type SizeRow, type VendorRow } from '../../data/reportCentreStock';
import { MODE_NAMES, change, gatherFacts, percent, type GroupRow, type SaleFact } from '../../data/reports';
import { designFinder } from '../../data/gst';
import { dayOf } from '../../data/period';
import { Ctx, date, item, money, num, profitColumns, report, salesColumns, share, shareOf, text, time, type Report } from './reportKit';
import type { ReportColumn } from '../../components/ReportTable';

/*
 * Every report of the centre. The figures are worked out in src/data/reportCentre*.ts; here is only which
 * of them stand in which column. "with GST" or "without GST" is said in the head of every sales figure.
 */

const byKey = (r: { key: string }) => r.key;
const month = (m: string | null) => (m ? new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(new Date(`${m}-01T12:00:00`)) : '');
/** Shown as "Dec 2026", sorted and saved as 2026-12. */
const monthColumn = <T,>(head: string, value: (r: T) => string | null): ReportColumn<T> => ({ head, value, show: (r) => month(value(r)) });
const LESS = 'Returns are taken off on the day they came back; cancelled bills do not count.';

/** One plain report of sales by something. */
const salesBy = (id: string, title: string, head: string, keyOf: (f: SaleFact, c: Ctx) => readonly [string, string], more: { about?: string; sort?: (a: GroupRow, b: GroupRow) => number } = {}): Report =>
  report<GroupRow>({
    id, title, group: 'Sales', about: `${more.about ?? `Sales by ${head.toLowerCase()}.`} ${LESS}`, needs: ['papers'], start: 'month', store: true, keyOf: byKey,
    rows: (c) => gatherFacts(c.facts, (f) => keyOf(f, c)).sort(more.sort ?? ((a, b) => b.sales - a.sales)),
    columns: (c) => [text(head, (r) => r.label), ...salesColumns<GroupRow>(), shareOf(sum(c.facts, (f) => f.sales))],
  });

const profitBy = (id: string, title: string, head: string, keyOf: (f: SaleFact, c: Ctx) => readonly [string, string]): Report =>
  report<GroupRow>({
    id, title, group: 'Profit', ownerOnly: true, about: `Sales without GST less what the pairs cost, by ${head.toLowerCase()}. Damaged pairs that came back are a loss. Rent and salary are not in it.`,
    needs: ['papers'], start: 'month', store: true, keyOf: byKey,
    rows: (c) => gatherFacts(c.facts, (f) => keyOf(f, c)).sort((a, b) => b.profit - a.profit),
    columns: () => [text(head, (r) => r.label), ...profitColumns<GroupRow>()],
  });

const versusColumns = (first: ReportColumn<VersusRow>[]): ReportColumn<VersusRow>[] => [
  ...first,
  num('Bills', (r) => r.bills),
  num('Pairs, less returns', (r) => r.pairs),
  num('Returned', (r) => r.returned),
  money('Sales with GST', (r) => r.sales),
  money('Sales without GST', (r) => r.taxable),
  money('GST', (r) => r.tax),
  money('Discount', (r) => r.discount),
  num('Bills then', (r) => r.wasBills),
  num('Pairs then', (r) => r.wasPairs),
  money('Sales with GST then', (r) => r.wasSales),
  share('Change', (r) => change(r.sales, r.wasSales), (rows) => change(sum(rows, (r) => r.sales), sum(rows, (r) => r.wasSales))),
];

const lineColumns = (c: Ctx): ReportColumn<SaleFact>[] => {
  const buyers = buyerFinder(c.base.parties);
  return [
    text('Bill', (r) => r.billNo),
    date('Date', (r) => r.day),
    item((r) => r.design),
    text('Size', (r) => r.size),
    text('Colour', (r) => r.colour),
    num('Lot', (r) => r.lotNo, false),
    text('Customer', (r) => { const b = buyers.get(buyers.keyOf(r)); return b.name || b.mobile; }),
    text('Channel', (r) => CHANNEL_NAMES[r.channel]),
    text('Salesperson', (r) => c.names.staff(r.staffId)),
  ];
};
const factKey = (f: SaleFact) => `${f.returnId ?? f.billId}:${f.line}`;
const billOf = (r: { billId: string }) => r.billId;

const brandIn = (c: Ctx) => { const m = new Map(c.base.designs.map((d) => [d.id, d.brand ?? ''])); return (r: { id: string }) => m.get(r.id) ?? ''; };

const SPEED_FILTER = { id: 'speed', label: 'Speed', options: [{ id: '', label: 'All' }, ...SPEEDS.map((s) => ({ id: s, label: s }))] };
const items = (c: Ctx): ItemRow[] => itemRows(c.base, c.get('stock'), c.facts, c.asked.period, c.asked.store, c.asked.today);

const totalThrough = (rows: readonly { sold: number; left: number }[]): number => percent(sum(rows, (r) => r.sold), sum(rows, (r) => r.sold) + Math.max(0, sum(rows, (r) => r.left)));

const partiesOf = (c: Ctx) => { const m = new Map(c.base.parties.map((p) => [p.id, p])); return (id: string) => m.get(id); };

export const CATALOG: readonly Report[] = [
  // ----------------------------------------------------------------------------- Sales
  report<RegisterRow>({
    id: 'sales-register', title: 'Sales register', group: 'Sales', start: 'month', store: true, needs: ['papers'],
    about: 'Every bill made in the period. A cancelled bill keeps its number and counts nothing. Returns are not taken off here, they are in the returns register.',
    rows: (c) => salesRegister(c.get('papers'), c.asked.period, c.asked.store), keyOf: (r) => r.id, bill: (r) => r.id, empty: 'No bills in this period.',
    columns: () => [
      text('Bill', (r) => r.billNo), date('Date', (r) => r.day), text('Customer', (r) => r.customer), text('Mobile', (r) => r.mobile), text('GSTIN', (r) => r.gstin), text('Channel', (r) => r.channel),
      num('Pairs', (r) => r.pairs), money('Without GST', (r) => r.taxable), money('GST', (r) => r.tax), money('Round off', (r) => r.roundOff), money('Bill total', (r) => r.total),
      text('Paid by', (r) => r.way), money('Udhaar', (r) => r.udhaar), text('Salesperson', (r) => r.people), text('Status', (r) => r.status),
    ],
  }),
  report<SaleFact>({
    id: 'sales-lines', title: 'Item-wise sales', group: 'Sales', start: 'month', store: true, needs: ['papers'],
    about: `Every pair on every bill, line by line. A returned pair is a line with a minus. ${LESS}`,
    rows: (c) => [...c.facts].sort((a, b) => b.at.localeCompare(a.at)), keyOf: factKey, bill: billOf,
    columns: (c) => [
      ...lineColumns(c), num('Pairs', (r) => r.qty), money('Discount', (r) => r.discount), money('Without GST', (r) => r.taxable), money('GST', (r) => r.tax), money('With GST', (r) => r.sales),
    ],
  }),
  report<ReturnRow>({
    id: 'returns', title: 'Returns register', group: 'Sales', start: 'month', store: true, needs: ['papers'], about: 'Every return taken back in the period, also on older bills, with the amount given back.',
    rows: (c) => returnsRegister(c.get('papers'), c.asked.period, c.asked.store), keyOf: (r) => r.id, bill: billOf, empty: 'No returns in this period.',
    columns: () => [
      text('Return', (r) => r.returnNo), date('Date', (r) => r.day), text('Bill', (r) => r.billNo), date('Bill date', (r) => r.billedOn), text('Customer', (r) => r.customer), text('GSTIN', (r) => r.gstin),
      num('Pairs', (r) => r.pairs), num('Damaged', (r) => r.damaged), money('Without GST', (r) => r.taxable), money('GST', (r) => r.tax), money('Round off', (r) => r.roundOff), money('Given back', (r) => r.total),
      text('How', (r) => r.settle), text('Taken by', (r) => r.takenBy), text('Reason', (r) => r.reason),
    ],
  }),
  report<CancelledRow>({
    id: 'cancelled', title: 'Cancelled bills', group: 'Sales', start: 'month', store: true, needs: ['papers'], about: 'Bills cancelled in the period, by the day of cancelling. They are not in any sales figure.',
    rows: (c) => cancelledBills(c.get('papers'), c.asked.period, c.asked.store), keyOf: (r) => r.id, bill: (r) => r.id, empty: 'No bill was cancelled in this period.',
    columns: () => [
      text('Bill', (r) => r.billNo), date('Cancelled on', (r) => r.day), date('Bill date', (r) => r.billedOn), text('Customer', (r) => r.customer), num('Pairs', (r) => r.pairs), money('Bill total', (r) => r.total),
      text('Made by', (r) => r.madeBy), text('Cancelled by', (r) => r.cancelledBy), text('Reason', (r) => r.reason),
    ],
  }),
  report<VersusRow>({
    id: 'days', title: 'Day-wise sales', group: 'Sales', start: 'month', store: true, needs: ['days'],
    about: `Each day beside the same date of last year, or beside the period before. ${LESS}`,
    filters: [{ id: 'against', label: 'Compare with', options: [{ id: 'before', label: 'The period before' }, { id: 'year', label: 'Last year' }] }],
    rows: (c) => daysAgainst(c.get('days'), c.asked.period, (c.pick('against') || 'before') as Against, c.asked.store).filter((r) => r.now || r.then), keyOf: byKey,
    columns: () => versusColumns([date('Day', (r) => r.now), date('Compared with', (r) => r.then)]),
  }),
  report<VersusRow>({
    id: 'months', title: 'Month-wise sales', group: 'Sales', start: 'year', store: true, needs: ['days'],
    about: `Each month beside the same month of last year. Only the days of the period are counted, in both years. ${LESS}`,
    rows: (c) => monthsAgainst(c.get('days'), c.asked.period, c.asked.store), keyOf: byKey,
    columns: () => versusColumns([monthColumn('Month', (r) => r.now), monthColumn('Compared with', (r) => r.then)]),
  }),
  report<HourRow>({
    id: 'hours', title: 'Busy hours', group: 'Sales', start: 'month', store: true, needs: ['papers'], about: `Hour of the day against day of the week. Sales are with GST. ${LESS}`,
    filters: [{ id: 'metric', label: 'Show', options: [{ id: 'sales', label: 'Sales' }, { id: 'bills', label: 'Bills' }, { id: 'pairs', label: 'Pairs' }] }],
    rows: (c) => hoursByWeekday(c.facts, (c.pick('metric') || 'sales') as Metric), keyOf: (r) => String(r.hour),
    columns: (c) => {
      const kind = (c.pick('metric') || 'sales') === 'sales' ? money : num;
      return [{ head: 'Hour', value: (r) => String(r.hour).padStart(2, '0'), show: (r) => r.label }, ...WEEKDAYS.map((d, i) => kind<HourRow>(d, (r) => r.days[i] ?? 0)), kind('All days', (r) => r.total)];
    },
  }),
  report<GroupRow>({
    id: 'channels', title: 'Channel-wise sales', group: 'Sales', start: 'month', store: true, needs: ['papers'], about: `Shop counter, wholesale, wedding orders and online. ${LESS}`,
    rows: (c) => byChannel(c.facts), keyOf: byKey, columns: (c) => [text('Channel', (r) => r.label), ...salesColumns<GroupRow>(), shareOf(sum(c.facts, (f) => f.sales))],
  }),
  salesBy('stores', 'Store-wise sales', 'Store', (f, c) => [f.locationId, c.names.location(f.locationId)]),
  salesBy('categories', 'Category-wise sales', 'Category', (f) => [f.category, f.category]),
  salesBy('brands', 'Brand-wise sales', 'Brand', (f) => [f.brand, f.brand]),
  salesBy('sizes', 'Size-wise sales', 'Size', (f) => [f.size, f.size], { sort: (a, b) => compareSizes(a.key, b.key) }),
  salesBy('colours', 'Colour-wise sales', 'Colour', (f) => [f.colour, f.colour]),
  salesBy('prices', 'Price-band sales', 'Price of a pair', (f) => priceBand(f), { about: 'Sales by what the customer paid for one pair, after discount and with GST.', sort: (a, b) => a.key.localeCompare(b.key) }),
  report<ReturnType<typeof offersUsed>[number]>({
    id: 'offers', title: 'Offers used', group: 'Sales', start: 'month', store: true, needs: ['papers'], about: 'Bills with an offer. Pairs that came back later are not taken off, because the offer was given.',
    rows: (c) => offersUsed(c.facts), keyOf: byKey, empty: 'No bill used an offer in this period.',
    columns: () => [
      text('Offer', (r) => r.label), num('Bills', (r) => r.bills), num('Pairs sold', (r) => r.pairs), money('At full price', (r) => r.listValue), money('Offer discount', (r) => r.given), money('Sales with GST', (r) => r.sales),
      share('Offer, % of full price', (r) => percent(r.given, r.listValue), (rows) => percent(sum(rows, (r) => r.given), sum(rows, (r) => r.listValue))),
    ],
  }),
  report<ModeDay>({
    id: 'paid-by', title: 'Payment by day and way', group: 'Sales', start: 'month', store: true, needs: ['papers'], about: 'How the bills of each day were paid, less what was given back that day the same way. Old udhaar received is in "Money received from customers".',
    rows: (c) => modeDays(c.get('papers'), c.asked.period, c.asked.store), keyOf: (r) => r.day, empty: 'No payments in this period.',
    columns: () => [date('Day', (r) => r.day), ...MODES.map((m) => money<ModeDay>(MODE_NAMES[m], (r) => r[m])), money('Bills less returns', (r) => r.total)],
  }),
  report<MoneyDay>({
    id: 'money-in', title: 'Money received from customers', group: 'Sales', start: 'month', needs: ['money'],
    about: 'Cash and bank money of each day: bills, old udhaar, advances for orders, less money given back. All stores together. Expenses and vendor payments are not here.',
    rows: (c) => moneyDays(c.get('money')), keyOf: (r) => r.day, empty: 'No money from customers in this period.',
    columns: () => [
      date('Day', (r) => r.day), money('Bills, cash', (r) => r.billCash), money('Bills, UPI and card', (r) => r.billBank), money('Old udhaar, cash', (r) => r.udhaarCash), money('Old udhaar, bank', (r) => r.udhaarBank),
      money('Advances, cash', (r) => r.advanceCash), money('Advances, bank', (r) => r.advanceBank), money('Returns, cash', (r) => r.returnCash), money('Returns, UPI', (r) => r.returnBank),
      money('Cash in all', (r) => r.cash), money('Bank in all', (r) => r.bank),
    ],
  }),

  // ----------------------------------------------------------------------------- Stock and buying
  report<ItemRow>({
    id: 'items', title: 'Item performance', group: 'Stock and buying', start: 'days90', store: true, needs: ['papers', 'stock'],
    about: 'Each design: sold in the period, left now, and how much of all that is sold since the start. "Stock lasts" is the pairs left at the speed of the period.',
    rows: items, keyOf: (r) => r.id,
    columns: (c) => [
      item((r) => r.item), text('Brand', brandIn(c)), text('Category', (r) => r.category), num('Sold, less returns', (r) => r.sold), money('Sales with GST', (r) => r.sales), num('Left now', (r) => r.left),
      ...(c.asked.isOwner ? [money<ItemRow>('Left, at cost', (r) => r.leftCost)] : []), money('Left, at selling price', (r) => r.leftValue), num('Sold since start', (r) => r.soldEver),
      share('Sell-through', (r) => r.through), num('Stock lasts, days', (r) => r.lasts, false), date('Last sold', (r) => r.lastSold), date('First came', (r) => r.firstIn), text('Speed', (r) => r.speed),
    ],
  }),
  report<AbcRow>({
    id: 'abc', title: 'ABC: which designs bring the sales', group: 'Stock and buying', start: 'days90', store: true, needs: ['papers'],
    about: 'Best design first. A: the designs that together bring the first 80% of sales. B: the next 15%. C: the last 5%, and designs with more returned than sold. Sales are with GST, less returns.',
    filters: [{ id: 'grade', label: 'Class', options: [{ id: '', label: 'All' }, { id: 'A', label: 'A' }, { id: 'B', label: 'B' }, { id: 'C', label: 'C' }] }],
    rows: (c) => abc(c.facts).filter((r) => !c.pick('grade') || r.grade === c.pick('grade')), keyOf: (r) => r.id,
    columns: () => [
      item((r) => r.item), text('Category', (r) => r.category), text('Class', (r) => r.grade), num('Pairs, less returns', (r) => r.pairs), money('Sales with GST', (r) => r.sales), share('Share of sales', (r) => r.share),
      share('With all above', (r) => r.upTo),
    ],
  }),
  report<ItemRow>({
    id: 'speed', title: 'Fast, slow and not selling', group: 'Stock and buying', start: 'days90', minDays: 30, store: true, needs: ['papers', 'stock'], filters: [SPEED_FILTER],
    about: 'Fast: the stock lasts up to 30 days at the speed of the period. Normal: up to 90. Slow: longer. Not selling: no sale in the period. New: came in the last 30 days and not sold yet.',
    rows: (c) => items(c).filter((r) => r.speed && (!c.pick('speed') || r.speed === c.pick('speed'))), keyOf: (r) => r.id,
    columns: (c) => [
      item((r) => r.item), text('Speed', (r) => r.speed), text('Brand', brandIn(c)), text('Category', (r) => r.category), num('Sold, less returns', (r) => r.sold), num('Left now', (r) => r.left),
      num('Stock lasts, days', (r) => r.lasts, false), date('Last sold', (r) => r.lastSold), date('First came', (r) => r.firstIn),
      ...(c.asked.isOwner ? [money<ItemRow>('Left, at cost', (r) => r.leftCost)] : []), money('Left, at selling price', (r) => r.leftValue),
    ],
  }),
  report<SizeRow>({
    id: 'size-curve', title: 'Size curve', group: 'Stock and buying', start: 'days90', store: true, needs: ['papers', 'stock'],
    about: 'For each category, which sizes sell and which are on the shelf. A size with a larger share of sales than of stock is short; the other way round there is too much of it.',
    rows: (c) => sizeCurve(c.base, c.get('stock'), c.facts, c.asked.store), keyOf: byKey,
    columns: () => [
      text('Category', (r) => r.category), text('Size', (r) => r.size), num('Sold, less returns', (r) => r.sold), share('Share of sales', (r) => r.soldShare), num('Left now', (r) => r.left), share('Share of stock', (r) => r.leftShare),
      share('Difference', (r) => Math.round((r.soldShare - r.leftShare) * 10) / 10),
    ],
  }),
  report<VendorRow>({
    id: 'vendors', title: 'Vendor performance', group: 'Stock and buying', start: 'year', needs: ['stock'],
    about: 'Lots that came in during the period, and what became of their pairs until today, in all stores. "Other" is damaged, missing in a count, or on the way between stores.',
    rows: (c) => vendorRows(lotRows(c.base, c.get('stock'), c.asked.period)), keyOf: (r) => r.vendorId || r.vendor, empty: 'No stock came in during this period.',
    columns: (c) => [
      text('Vendor', (r) => r.vendor), num('Lots', (r) => r.lots), num('Pairs bought', (r) => r.bought), num('Sold, less returns', (r) => r.sold), num('Sent back to vendor', (r) => r.toVendor), num('Left now', (r) => r.left),
      num('Other', (r) => r.other), share<VendorRow>('Sell-through', (r) => r.through, totalThrough), num('Days to sell, average', (r) => r.toSell, false),
      money('Sales without GST', (r) => r.taxable),
      ...(c.asked.isOwner ? [money<VendorRow>('Bought, at cost', (r) => r.value), money<VendorRow>('Profit', (r) => r.profit), share<VendorRow>('Margin %', marginOf, (rows) => marginOf({ profit: sum(rows, (r) => r.profit), taxable: sum(rows, (r) => r.taxable) }))] : []),
    ],
  }),
  report<LotRow>({
    id: 'lots', title: 'Purchase register by lot', group: 'Stock and buying', start: 'month', needs: ['stock'],
    about: 'Every lot by the day it came in, with what is sold and left of it today, in all stores. Cost has freight and packing in it, and no GST; GST on purchases is on the GST page.',
    rows: (c) => lotRows(c.base, c.get('stock'), c.asked.period), keyOf: (r) => String(r.lotNo), empty: 'No stock came in during this period.',
    columns: (c) => [
      { head: 'Lot', value: (r) => r.lotNo, kind: 'number' }, date('Came in', (r) => r.day), text('Vendor', (r) => r.vendor), text('Vendor bill', (r) => r.billNo), text('Kind', (r) => r.kind), num('Designs', (r) => r.designs, false),
      num('Pairs bought', (r) => r.bought), num('Sold, less returns', (r) => r.sold), num('Sent back to vendor', (r) => r.toVendor), num('Left now', (r) => r.left), num('Other', (r) => r.other), share<LotRow>('Sell-through', (r) => r.through, totalThrough),
      ...(c.asked.isOwner ? [money<LotRow>('Bought, at cost', (r) => r.value)] : []),
    ],
  }),

  // ----------------------------------------------------------------------------- People
  report<SellerRow>({
    id: 'sellers', title: 'Salesperson performance', group: 'People', start: 'month', store: true, needs: ['papers'],
    about: `By the salesperson on each pair. A bill with two salespeople counts for both. A return counts for the one who sold the pair. ${LESS}`,
    rows: (c) => sellers(c.facts, c.names.staff), keyOf: byKey,
    columns: (c) => [
      text('Salesperson', (r) => r.label), num('Bills', (r) => r.bills, false), num('Pairs, less returns', (r) => r.pairs), num('Returned', (r) => r.returned), money('Sales with GST', (r) => r.sales),
      money('Average bill', (r) => r.averageBill, false), num('Pairs per bill', (r) => r.pairsPerBill, false), money('Discount', (r) => r.discount),
      share('Discount, % of full price', (r) => r.discountShare, (rows) => percent(sum(rows, (r) => r.discount), sum(rows, (r) => r.listValue))),
      ...(c.asked.isOwner ? [money<SellerRow>('Profit', (r) => r.profit), share<SellerRow>('Margin %', marginOf, (rows) => marginOf({ profit: sum(rows, (r) => r.profit), taxable: sum(rows, (r) => r.taxable) }))] : []),
    ],
  }),
  report<Approval>({
    id: 'approvals', title: 'Approvals asked and given', group: 'People', start: 'month', store: true, needs: ['people'], about: 'Every request for a lower price, a bill discount or a cancelled bill, who answered it, and the bill it was used on.',
    filters: [{ id: 'status', label: 'Answer', options: [{ id: '', label: 'All' }, ...Object.entries(STATUS_NAMES).map(([id, label]) => ({ id, label }))] }],
    rows: (c) => c.get('people').approvals.filter((a) => (!c.asked.store || a.locationId === c.asked.store) && (!c.pick('status') || a.status === c.pick('status'))), keyOf: (r) => r.id, empty: 'Nothing was asked in this period.',
    columns: (c) => {
      const designOf = designFinder(c.base);
      const batches = new Map(c.base.batches.map((b) => [b.id, b]));
      const about = (r: Approval) => { const d = designOf(batches.get(r.batchId ?? '')?.variantId ?? ''); return d ? `${d.designNo} ${d.name}` : (r.note ?? (r.orderNo ? `Order ${r.orderNo}` : '')); };
      return [
        text('Asked for', (r) => APPROVAL_NAMES[r.reason]), date('Date', (r) => dayOf(r.at)), time('Time', (r) => r.at), text('Asked by', (r) => c.names.staff(r.askedBy)), item(about, 'Item or note'), num('Pairs', (r) => (r.batchId ? r.qty : null), false),
        money('Discount asked', (r) => discountOf(r, 'asked')), money('Discount allowed', (r) => discountOf(r, 'given')), text('Answer', (r) => STATUS_NAMES[r.status]), text('Answered by', (r) => (r.decidedBy ? c.names.staff(r.decidedBy) : '')),
        text('Bill', (r) => r.billNo ?? ''),
      ];
    },
  }),
  report<ClosedShift>({
    id: 'cash-shifts', title: 'Cash difference by shift', group: 'People', start: 'month', store: true, needs: ['people'], about: 'Shifts closed in the period: the cash there should be, the cash counted, and the difference. A minus is short.',
    rows: (c) => c.get('people').shifts.filter((s) => !c.asked.store || s.locationId === c.asked.store), keyOf: (r) => r.id, empty: 'No shift was closed in this period.',
    columns: (c) => [
      date('Closed on', (r) => dayOf(r.closedAt)), time('Closed at', (r) => r.closedAt), text('Counter', (r) => r.counter || c.names.location(r.locationId)), text('Opened by', (r) => c.names.staff(r.openedBy)), text('Closed by', (r) => c.names.staff(r.closedBy)),
      money('Should be', (r) => r.expected, false), money('Counted', (r) => r.counted, false), money('Difference', (r) => r.difference),
    ],
  }),
  report<CashPerson>({
    id: 'cash-people', title: 'Cash difference by person', group: 'People', start: 'month', store: true, needs: ['people'], about: 'The same shifts, by the person who counted and closed the drawer.',
    rows: (c) => cashByPerson(c.get('people').shifts.filter((s) => !c.asked.store || s.locationId === c.asked.store)), keyOf: (r) => r.id, empty: 'No shift was closed in this period.',
    columns: (c) => [
      text('Closed by', (r) => c.names.staff(r.id)), num('Shifts', (r) => r.shifts), num('Times short', (r) => r.shortTimes), money('Short', (r) => r.short), num('Times over', (r) => r.overTimes), money('Over', (r) => r.over), money('Difference', (r) => r.net),
    ],
  }),

  // ----------------------------------------------------------------------------- Customers and parties
  report<TopBuyer>({
    id: 'top-customers', title: 'Top customers', group: 'Customers and parties', start: 'year', store: true, needs: ['papers', 'buyers'],
    about: `Sales of the period by customer. First and last visit are of all time. Bills with no name or number are one row. ${LESS}`,
    filters: [{ id: 'kind', label: 'Who', options: [{ id: '', label: 'All' }, { id: 'Customer', label: 'Customers' }, { id: 'Retailer', label: 'Retailers' }] }],
    rows: (c) => topBuyers(c.facts, c.get('buyers'), c.base.parties).filter((r) => !c.pick('kind') || r.kind === c.pick('kind')), keyOf: byKey,
    columns: () => [
      text('Customer', (r) => r.label), text('Mobile', (r) => r.mobile), text('Kind', (r) => r.kind), num('Bills', (r) => r.bills), num('Pairs, less returns', (r) => r.pairs), num('Returned', (r) => r.returned), money('Sales with GST', (r) => r.sales),
      money('Average bill', (r) => r.averageBill, false), money('Discount', (r) => r.discount), date('First visit', (r) => r.first), date('Last visit', (r) => r.seen),
    ],
  }),
  report<AwayRow>({
    id: 'not-seen', title: 'Customers not seen', group: 'Customers and parties', needs: ['buyers'], about: 'Customers whose last bill or return, in any store, is older than the days you choose. The best customers are first. Someone who never bought is not here.',
    filters: [{ id: 'days', label: 'Not seen for', options: [60, 30, 90, 180, 365].map((n) => ({ id: String(n), label: `${n} days` })) }],
    rows: (c) => notSeen(c.get('buyers'), c.base.parties, Number(c.pick('days') || 60), c.asked.today), keyOf: byKey, empty: 'Everyone was here in this time.',
    columns: () => [
      text('Customer', (r) => r.name || r.mobile || 'Not saved'), text('Mobile', (r) => r.mobile), text('Kind', (r) => r.kind), date('Last visit', (r) => r.seen), num('Days ago', (r) => r.days, false), num('Bills, all time', (r) => r.bills),
      money('Spent, all time, with GST', (r) => r.spent), text('Offers on WhatsApp', (r) => (r.offers ? 'Yes' : 'No')),
    ],
  }),
  report<NewOldRow>({
    id: 'new-old', title: 'New and returning customers', group: 'Customers and parties', start: 'month', store: true, needs: ['papers', 'buyers'],
    about: `New: the first bill of this customer in any store is in the period. ${LESS}`,
    rows: (c) => newAgainstReturning(c.facts, c.get('buyers'), c.base.parties, c.asked.period), keyOf: byKey,
    columns: (c) => [text('Who', (r) => r.label), num('Customers', (r) => (r.people || null)), num('Bills', (r) => r.bills), num('Pairs, less returns', (r) => r.pairs), money('Sales with GST', (r) => r.sales), money('Average bill', (r) => average(r.sales, r.bills), false), shareOf(sum(c.facts, (f) => f.sales))],
  }),
  report<DueRow>({
    id: 'udhaar', title: 'Udhaar by age', group: 'Customers and parties', needs: ['dues'], about: 'What customers owe now. Money received clears the oldest bills first. Together this is "Customers owe us" in the accounts. Advances for orders are shown, not taken off.',
    rows: (c) => [...c.get('dues')].sort((a, b) => b.owed - a.owed), keyOf: (r) => r.partyId || 'nobody', empty: 'Nobody owes anything.',
    columns: (c, party = partiesOf(c)) => [
      text('Customer', (r) => party(r.partyId)?.name ?? 'Not in the list'), text('Mobile', (r) => party(r.partyId)?.mobile ?? ''), money('0 to 30 days', (r) => r.d30), money('31 to 60 days', (r) => r.d60), money('61 to 90 days', (r) => r.d90),
      money('Over 90 days', (r) => r.older), money('Paid ahead', (r) => Math.min(0, r.owed)), money('Owes in all', (r) => r.owed), num('Oldest, days', (r) => (r.days || null), false), money('Advance with us', (r) => r.advance),
    ],
  }),
  report<VendorDue>({
    id: 'vendor-dues', title: 'What we owe vendors, by age', group: 'Customers and parties', needs: ['vendors'], about: 'Open vendor and karigar bills by the age of the lot, as in Vendor payments. Freight still to pay is not here.',
    rows: (c) => vendorDues(c.get('vendors'), c.base.purchases, c.asked.today), keyOf: (r) => r.partyId || 'nobody', empty: 'Nothing is owed to a vendor.',
    columns: (c, party = partiesOf(c)) => [
      text('Vendor', (r) => party(r.partyId)?.name ?? 'Not in the list'), num('Open bills', (r) => r.bills), money('0 to 30 days', (r) => r.d30), money('31 to 60 days', (r) => r.d60), money('61 to 90 days', (r) => r.d90), money('Over 90 days', (r) => r.older),
      money('They owe us', (r) => 0 - r.credit), money('We owe in all', (r) => r.owed), num('Oldest, days', (r) => (r.days || null), false),
    ],
  }),
  report<GroupRow>({
    id: 'retailers', title: 'Retailer-wise wholesale sales', group: 'Customers and parties', start: 'year', store: true, needs: ['papers', 'dues'], about: `Wholesale invoices by retailer. What they owe now is from all their bills. ${LESS}`,
    rows: (c) => retailers(c.facts, c.base.parties), keyOf: byKey, empty: 'No wholesale sales in this period.',
    columns: (c) => {
      const owed = new Map(c.get('dues').map((d) => [d.partyId, d.owed]));
      return [
        text('Retailer', (r) => r.label), num('Invoices', (r) => r.bills), num('Pairs, less returns', (r) => r.pairs), num('Returned', (r) => r.returned), money('Sales without GST', (r) => r.taxable), money('GST', (r) => r.tax),
        money('Sales with GST', (r) => r.sales), money('Discount', (r) => r.discount), money('Owes now', (r) => owed.get(r.key) ?? 0),
      ];
    },
  }),

  // ----------------------------------------------------------------------------- Profit
  report<GroupRow & { day: string }>({
    id: 'profit-bills', title: 'Profit by bill', group: 'Profit', ownerOnly: true, start: 'month', store: true, needs: ['papers'],
    about: 'Sales without GST less what the pairs cost. A return in the period is taken off its bill, also when the bill is older. Rent and salary are not in it.',
    rows: (c) => { const on = new Map(c.get('papers').bills.map((b) => [b.id, dayOf(b.billedAt)])); return gatherFacts(c.facts, (f) => [f.billId, f.billNo]).map((r) => ({ ...r, day: on.get(r.key) ?? '' })).sort((a, b) => a.profit - b.profit); },
    keyOf: byKey, bill: byKey, columns: () => [text('Bill', (r) => r.label), date('Bill date', (r) => r.day), ...profitColumns<GroupRow & { day: string }>()],
  }),
  profitBy('profit-items', 'Profit by item', 'Item', (f) => [f.designId, f.design]),
  profitBy('profit-categories', 'Profit by category', 'Category', (f) => [f.category, f.category]),
  profitBy('profit-brands', 'Profit by brand', 'Brand', (f) => [f.brand, f.brand]),
  profitBy('profit-vendors', 'Profit by vendor', 'Vendor', (f) => [f.vendor, f.vendor]),
  profitBy('profit-people', 'Profit by salesperson', 'Salesperson', (f, c) => [f.staffId, c.names.staff(f.staffId)]),
  report<GroupRow>({
    id: 'profit-months', title: 'Profit by month', group: 'Profit', ownerOnly: true, start: 'year', store: true, needs: ['papers'], about: 'Sales without GST less what the pairs cost, month by month. Rent, salary and other expenses are in Accounts, Profit and loss.',
    rows: (c) => byMonth(c.facts), keyOf: byKey, columns: () => [monthColumn('Month', (r) => r.key), ...profitColumns<GroupRow>()],
  }),
  report<SaleFact>({
    id: 'below-cost', title: 'Sold below cost', group: 'Profit', ownerOnly: true, start: 'month', store: true, needs: ['papers'], about: 'Pairs sold for less than they cost, with GST taken out. The largest loss is first. Cancelled bills are left out; pairs that came back later are not taken off.',
    rows: (c) => linesBelowCost(c.facts), keyOf: factKey, bill: billOf, empty: 'Nothing was sold below cost in this period.',
    columns: (c) => [...lineColumns(c), num('Pairs', (r) => r.qty), money('Discount', (r) => r.discount), money('Without GST', (r) => r.taxable), money('Cost', (r) => r.taxable - r.profit), money('Loss', (r) => 0 - r.profit)],
  }),
  report<DiscountRow>({
    id: 'discount-cost', title: 'What discount cost', group: 'Profit', ownerOnly: true, start: 'month', store: true, needs: ['papers'],
    about: 'All discount of the period by how it was given. The profit is that of the bills with this discount; one bill can be in two rows, so bills and profits have no total. Discount on pairs that came back stays in.',
    rows: (c) => discountKinds(c.facts), keyOf: byKey, empty: 'No discount in this period.',
    columns: (c) => {
      const list = sum(c.facts, (f) => f.listValue);
      return [
        text('How', (r) => r.label), num('Bills', (r) => r.bills, false), money('Discount', (r) => r.discount), share('% of full price of all sales', (r) => percent(r.discount, list), (rows) => percent(sum(rows, (r) => r.discount), list)),
        money('Profit left on these bills', (r) => r.profit, false),
      ];
    },
  }),
];

export const dayText = (day: string) => formatDate(`${day}T12:00:00`);
export const reportsFor = (isOwner: boolean): readonly Report[] => CATALOG.filter((r) => isOwner || !r.ownerOnly);

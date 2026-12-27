import { ageing, statement } from '../domain/ageing';
import type { StaffRole } from '../domain/pricing';
import { formatINR } from '../domain/money';
import { allVouchers } from './books';
import type { Papers } from './papers';
import { inPeriod, type Period } from './period';
import { belowCost, count, namesOf, percent } from './reports';
import { MAIN_LOCATION, salesByStaff, stockByBatch } from './selectors';

export interface Alert {
  id: string;
  level: 'high' | 'watch';
  title: string;
  /** The numbers that made it fire, so nobody has to guess. */
  why: string;
}

/** An alert needs a fair number of cases, and a rate at least twice that of the others together. */
export const ALERT_RULES = {
  times: 2,
  discount: { minBills: 5, minPoints: 3 },
  returns: 3,
  cancellations: 3,
  removed: 5,
  shortShifts: 2,
  shortBy: 20_00,
  creditDays: 30,
  noteDays: 15,
} as const;

interface PersonCount {
  id: string;
  count: number;
  base: number;
}

/** People far above everyone else. With one person there is no one to compare with. */
export function farAbove(people: readonly PersonCount[], minCount: number): (PersonCount & { rate: number; others: number })[] {
  return people.flatMap((x) => {
    const rest = people.filter((o) => o.id !== x.id && o.base > 0);
    const base = rest.reduce((a, o) => a + o.base, 0);
    if (x.base <= 0 || base <= 0 || x.count < minCount) return [];
    const others = rest.reduce((a, o) => a + o.count, 0) / base;
    const rate = x.count / x.base;
    return rate >= others * ALERT_RULES.times && rate > others ? [{ ...x, rate, others }] : [];
  });
}

const per100 = (rate: number) => Math.round(rate * 100);

export function findAlerts(d: Papers, p: Period, viewer: StaffRole, now = new Date()): Alert[] {
  const names = namesOf(d);
  const alerts: Alert[] = [];
  /** A manager is not shown alerts about the owner or managers; the owner sees everyone. */
  const mayShow = (id: string) => viewer === 'owner' || !['owner', 'manager'].includes(d.staff.find((s) => s.id === id)?.role ?? '');
  const bills = d.bills.filter((b) => inPeriod(b.billedAt, p));
  const made = new Map<string, number>();
  for (const b of bills) made.set(b.createdBy, (made.get(b.createdBy) ?? 0) + 1);

  // Discount: share of the list price given away, bill lines of each salesperson.
  const sellers = [...salesByStaff(bills).values()];
  for (const s of sellers) {
    const rest = sellers.filter((o) => o !== s);
    const mine = percent(s.discount, s.listValue);
    const others = percent(rest.reduce((a, o) => a + o.discount, 0), rest.reduce((a, o) => a + o.listValue, 0));
    const { minBills, minPoints } = ALERT_RULES.discount;
    if (rest.length === 0 || s.bills < minBills || mine < others * ALERT_RULES.times || mine - others < minPoints || !mayShow(s.staffId)) continue;
    alerts.push({
      id: `discount-${s.staffId}`, level: 'high', title: `${names.staff(s.staffId)} gives much more discount`,
      why: `${mine}% of the price (${formatINR(s.discount, true)} on ${s.bills} bills). The others give ${others}%.`,
    });
  }

  const counted = (list: readonly (string | undefined)[]): PersonCount[] => {
    const count = new Map<string, number>();
    for (const id of list) if (id) count.set(id, (count.get(id) ?? 0) + 1);
    // Someone who cancels or takes returns but makes no bills is measured against one bill.
    return [...new Set([...made.keys(), ...count.keys()])].map((id) => ({ id, count: count.get(id) ?? 0, base: made.get(id) ?? 1 }));
  };
  const people = (kind: string, list: readonly (string | undefined)[], min: number, title: (n: string) => string, what: string) => {
    for (const x of farAbove(counted(list), min)) {
      if (!mayShow(x.id)) continue;
      alerts.push({
        id: `${kind}-${x.id}`, level: 'high', title: title(names.staff(x.id)),
        why: `${x.count} ${what} against ${count(made.get(x.id) ?? 0, 'bill')} made: ${per100(x.rate)} for every 100 bills. The others: ${per100(x.others)}.`,
      });
    }
  };
  people('returns', d.salesReturns.filter((r) => inPeriod(r.at, p)).map((r) => r.createdBy), ALERT_RULES.returns, (n) => `${n} takes back many pairs`, 'returns');
  people('cancel', bills.filter((b) => b.status === 'cancelled').map((b) => b.createdBy), ALERT_RULES.cancellations, (n) => `Many bills of ${n} are cancelled`, 'cancelled bills');
  people(
    'removed', d.audit.filter((e) => e.kind === 'line_removed' && inPeriod(e.at, p)).map((e) => e.staffId), ALERT_RULES.removed,
    (n) => `${n} removes many items before saving`, 'items removed',
  );

  const short = new Map<string, number[]>();
  for (const s of d.shifts) {
    if (!s.closedAt || !s.closedBy || !inPeriod(s.closedAt, p) || (s.difference ?? 0) > -ALERT_RULES.shortBy) continue;
    short.set(s.closedBy, [...(short.get(s.closedBy) ?? []), -(s.difference ?? 0)]);
  }
  for (const [id, list] of short) {
    if (list.length < ALERT_RULES.shortShifts || !mayShow(id)) continue;
    alerts.push({
      id: `short-${id}`, level: 'high', title: `Cash was short again when ${names.staff(id)} closed`,
      why: `${list.length} shifts short by ${formatINR(ALERT_RULES.shortBy, true)} or more, ${formatINR(list.reduce((a, b) => a + b, 0), true)} in all.`,
    });
  }

  // Cost is for the owner's eyes only.
  if (viewer === 'owner') {
    for (const { bill, loss } of belowCost(d.bills, p)) {
      alerts.push({
        id: `cost-${bill.id}`, level: 'high', title: `Bill ${bill.billNo} sold below cost`,
        why: `${formatINR(loss)} less than the cost after GST. Bill made by ${names.staff(bill.createdBy)}.`,
      });
    }
  }

  const batches = new Map(d.batches.map((b) => [b.id, b]));
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  for (const place of new Set(d.movements.map((m) => m.locationId ?? MAIN_LOCATION))) {
    for (const [batchId, qty] of stockByBatch(d.movements, place)) {
      if (qty >= 0) continue;
      const batch = batches.get(batchId);
      const variant = variants.get(batch?.variantId ?? '');
      const design = d.designs.find((x) => x.id === variant?.designId);
      alerts.push({
        id: `stock-${place}-${batchId}`, level: 'watch', title: `${design?.designNo ?? 'A design'} size ${variant?.size ?? '?'} is below zero`,
        why: `Lot ${batch?.lotNo ?? '?'} at ${names.location(place)} shows ${qty} pairs: more went out than came in. Count this size.`,
      });
    }
  }

  const debts = d.debts ? [] : allVouchers(d).map((v) => ({ ...v, lines: v.lines.filter((l) => l.account === 'debtors' && l.partyId) })).filter((v) => v.lines.length > 0);
  for (const party of d.parties) {
    if (d.debts ? !d.debts.has(party.id) : !debts.some((v) => v.lines.some((l) => l.partyId === party.id))) continue;
    const rows = statement(debts, party.id);
    const owed = d.debts?.get(party.id)?.owed ?? rows.at(-1)?.balance ?? 0;
    const age = d.debts?.get(party.id)?.days ?? ageing(rows, now).oldestDays;
    const allowed = party.creditDays ?? ALERT_RULES.creditDays;
    if (owed <= 0 || age <= allowed) continue;
    alerts.push({
      id: `udhaar-${party.id}`, level: age > allowed * 2 ? 'high' : 'watch', title: `${party.name} has not paid in time`,
      why: `Owes ${formatINR(owed, true)}. The oldest part is ${age} days old; ${allowed} days were agreed.`,
    });
  }

  for (const n of d.creditNotes) {
    const left = n.amount - n.used;
    const days = Math.ceil((Date.parse(n.expiresAt) - now.getTime()) / 86_400_000);
    if (left <= 0 || days <= 0 || days > ALERT_RULES.noteDays) continue;
    alerts.push({
      id: `note-${n.id}`, level: 'watch', title: `${n.returnId ? 'Credit note' : 'Gift voucher'} ${n.no} ends in ${days} ${days === 1 ? 'day' : 'days'}`,
      why: `${formatINR(left, true)} is still unused${n.customerMobile ? `. Customer ${n.customerMobile}: a call may bring them back` : ''}.`,
    });
  }
  return alerts.sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high'));
}

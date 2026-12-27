import { useCounterWork, useUnsentWork, type Delivery, type GiftVoucher } from '../../data/counterWork';
import type { LangId } from '../../lang/say';
import { filled, iso, isoOr } from '../snapshot';
import type { LiveModule } from './types';

interface CounterAnswer {
  codes: Record<string, string>;
  languages: Record<string, LangId>;
  vouchers: {
    id: string; no: string; at: string; amount: number; balance: number; expires_at: string; location_id: string; buyer: string | null; mobile: string | null; by: string; how: GiftVoucher['how']; voided: boolean;
  }[];
  deliveries: {
    id: string; bill_id: string; bill_no: string; total: number; cancelled: boolean; at: string; location_id: string; by: string; name: string | null; mobile: string | null; address: string | null;
    note: string | null; charge: number; due_on: string; carrier: string | null; sent_at: string | null; outcome: 'delivered' | 'back' | null; closed_at: string | null; to_pay: number;
  }[];
  targets: { staff_id: string; month: string; target: number; sales: number }[];
}

/** Gift vouchers, deliveries, coupon codes, languages of bills and targets. Always here, because the counter needs them while billing. */
export const counterWork: LiveModule<CounterAnswer> = {
  name: 'counterWork', counter: ['vouchers', 'deliveries'], office: ['vouchers', 'deliveries', 'watch'], fn: 'live_counter', always: true,
  fill: (a) => {
    const got = a.deliveries.map((d) => filled<Delivery>({
      id: d.id, billId: d.bill_id, billNo: d.bill_no, total: d.total, toPay: d.to_pay, cancelled: d.cancelled || undefined, at: iso(d.at), locationId: d.location_id, by: d.by, name: d.name,
      mobile: d.mobile, address: d.address ?? '', note: d.note, charge: d.charge, dueOn: d.due_on, carrier: d.carrier, sentAt: isoOr(d.sent_at), outcome: d.outcome, closedAt: isoOr(d.closed_at),
    }));
    const known = new Set(got.map((d) => d.id));
    useCounterWork.setState({
      codes: a.codes, languages: a.languages,
      vouchers: a.vouchers.map((v) => filled<GiftVoucher>({
        id: v.id, no: v.no, at: iso(v.at), amount: v.amount, balance: v.balance, expiresAt: iso(v.expires_at), locationId: v.location_id, buyer: v.buyer, mobile: v.mobile, by: v.by, how: v.how,
        voided: v.voided || undefined,
      })),
      deliveries: [...useUnsentWork.getState().deliveries.filter((d) => !known.has(d.id)).reverse(), ...got],
      targets: a.targets.map((t) => ({ staffId: t.staff_id, month: t.month, target: t.target, sales: t.sales })),
    });
  },
};

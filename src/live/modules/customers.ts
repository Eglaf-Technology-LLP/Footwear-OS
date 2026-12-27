import { create } from 'zustand';
import type { CustomerFacts } from '../../data/customers';
import { useCustomers } from '../../data/customersStore';
import type { Party } from '../../data/types';
import { setServerPoints } from '../../domain/loyalty';
import { normaliseSize } from '../../domain/sizes';
import { useOutbox } from '../outbox';
import type { LiveModule } from './types';

/** Sizes, birthdays and points: always here, because the counter shows them while billing. */
export const points: LiveModule<{ id: string; sizes: Record<string, string>; birthday: string | null; spend: number; used: number }[]> = {
  name: 'points', counter: ['customers'], office: ['customers'], fn: 'live_points', always: true,
  fill: (rows, snapshot, state) => {
    const known = new Set(snapshot.bills.map((b) => b.id));
    setServerPoints({
      totals: new Map(rows.map((r) => [r.id, r])),
      isNew: (id) => !known.has(id) && useOutbox.getState().items.some((q) => q.kind === 'bill' && q.bill.id === id),
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      parties: state.parties.map((p): Party => {
        const r = byId.get(p.id);
        if (!r) return p;
        return { ...p, ...(Object.keys(r.sizes).length > 0 ? { sizes: r.sizes } : {}), ...(r.birthday ? { birthday: r.birthday } : {}) };
      }),
    };
  },
};

interface Known {
  bills: number;
  spent: number;
  lastSeen?: string;
  sizes: string[];
  categories: string[];
}
/** What the server worked out from all bills. Only on the owner's or a manager's login. */
export const useKnown = create<{ known: Map<string, Known> }>()(() => ({ known: new Map() }));

export type Counted = CustomerFacts & { count: number };
export function countedFacts(customer: Party, k: Known | undefined, points: CustomerFacts['points']): Counted {
  return {
    customer, points, bills: [], returns: [], count: k?.bills ?? 0, spent: k?.spent ?? 0, ...(k?.lastSeen ? { lastSeen: k.lastSeen } : {}),
    sizes: new Set([...Object.values(customer.sizes ?? {}), ...(k?.sizes ?? [])].map(normaliseSize)), categories: new Set(k?.categories ?? []),
  };
}

interface CustomersAnswer {
  facts: { id: string; bills: number; spent: number; last_seen: string | null; sizes: string[]; categories: string[] }[];
  campaigns: { id: string; name: string; text: string; created_at: string; created_by: string; people: { id: string; sent_at: string | null; sent_by: string | null }[] }[];
}
const iso = (t: string) => new Date(t).toISOString();

export const customers: LiveModule<CustomersAnswer> = {
  name: 'customers', counter: [], office: ['customers'], fn: 'live_customers',
  fill: (a) => {
    useKnown.setState({
      known: new Map(a.facts.map((f) => [f.id, { bills: f.bills, spent: f.spent, sizes: f.sizes, categories: f.categories, ...(f.last_seen ? { lastSeen: iso(f.last_seen) } : {}) }])),
    });
    useCustomers.setState({
      campaigns: a.campaigns.map((c) => ({ id: c.id, name: c.name, text: c.text, createdAt: iso(c.created_at), createdBy: c.created_by, audience: c.people.map((p) => p.id) })),
      messages: a.campaigns.flatMap((c) => c.people.flatMap((p) => (p.sent_at ? [{ campaignId: c.id, customerId: p.id, at: iso(p.sent_at), staffId: p.sent_by ?? '' }] : []))),
    });
  },
};

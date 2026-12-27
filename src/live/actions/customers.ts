import { useEffect, useState } from 'react';
import { campaignText, inSegment, openMoney, type Segment } from '../../data/customers';
import { allVouchers } from '../../data/books';
import { useCustomers, type CustomerInput } from '../../data/customersStore';
import { useData } from '../../data/store';
import type { Bill, SalesReturn } from '../../data/types';
import { loyaltyPoints } from '../../domain/loyalty';
import { formatINR } from '../../domain/money';
import { isValidMobile } from '../../lib/util';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { useLive } from '../engine';
import { countedFacts, useKnown, type Counted } from '../modules/customers';
import { readFound, type FoundBills } from '../snapshot';

/* Work on customers that the server saves. The screens call these inside useChange(). */

const party = (id: string) => useData.getState().parties.find((p) => p.id === id && p.kind === 'customer');

/** Returns the id of the customer. */
export async function saveCustomerLive(input: CustomerInput, staffId: string): Promise<string> {
  if (!input.name.trim()) throw new Error('Enter the name');
  if (!isValidMobile(input.mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
  const sizes: Record<string, string> = {};
  for (const row of input.sizes) {
    const who = row.who.trim();
    const size = row.size.trim();
    if (!who && !size) continue;
    if (!who || !size) throw new Error('Every family size needs a name and a size');
    if (who in sizes) throw new Error(`${who} is there twice`);
    sizes[who] = size;
  }
  const { id } = await theEngine().post('customer', input, (api, id) =>
    api.call('save_customer', { p: { id: input.id ?? id, name: input.name.trim(), mobile: input.mobile, birthday: input.birthday || null, sizes, staff_id: staffId } }));
  return input.id ?? id;
}

export async function recordConsentLive(customerId: string, given: boolean, staffId: string): Promise<void> {
  await theEngine().post('consent', { customerId, given }, (api, _id, s) =>
    api.insert('customer_consents', { business_id: s.business.id, customer_id: customerId, given, staff_id: staffId }));
}

export async function deleteCustomerLive(customerId: string): Promise<void> {
  await theEngine().post('delete customer', { customerId }, async (api) => {
    // Already gone when the answer of the first try was lost.
    if (party(customerId)) await api.call('delete_customer', { p_customer: customerId });
  });
}

export interface Profile {
  bills: Bill[];
  returns: SalesReturn[];
  count: number;
  spent: number;
  lastSeen?: string;
  answeredBy?: string;
}
export async function customerProfile(customerId: string): Promise<Profile> {
  const a = await theEngine().query<FoundBills & { count: number; spent: number; last_seen: string | null; answered_by: string | null }>('customer_profile', { p_customer: customerId });
  const { snapshot } = useLive.getState();
  if (!snapshot) throw new Error('The shop is not loaded yet');
  return {
    ...readFound(a, snapshot), count: a.count, spent: a.spent, ...(a.last_seen ? { lastSeen: new Date(a.last_seen).toISOString() } : {}),
    ...(a.answered_by ? { answeredBy: a.answered_by } : {}),
  };
}

/** Asked again after every change of the shop, so an open page is never old. */
export function useProfile(customerId: string, on: boolean): { profile: Profile | null; error: string } {
  const stamp = useLive((s) => s.snapshot?.stamp);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!on) return;
    let gone = false;
    customerProfile(customerId).then(
      (p) => {
        if (gone) return;
        setProfile(p);
        setError('');
      },
      (e: unknown) => {
        if (!gone) setError(e instanceof ServerError && e.refused ? e.message : 'No internet. Old bills of this customer are on the server.');
      },
    );
    return () => void (gone = true);
  }, [customerId, on, stamp]);
  return { profile, error };
}

const allFacts = (): Counted[] => {
  const { parties } = useData.getState();
  const { known } = useKnown.getState();
  return parties.filter((p) => p.kind === 'customer').map((p) => countedFacts(p, known.get(p.id), loyaltyPoints([], [], p.id)));
};

export function matchSegmentLive(segment: Segment): { all: Counted[]; allowed: Counted[] } {
  const all = allFacts().filter((f) => inSegment(f, segment));
  return { all, allowed: all.filter((f) => f.customer.marketingConsent && f.customer.mobile) };
}

export async function startCampaignLive(input: { name: string; text: string; segment: Segment }): Promise<{ id: string; count: number }> {
  const customers = matchSegmentLive(input.segment).allowed.map((f) => f.customer.id);
  if (customers.length === 0) throw new Error('No customer in this group has said yes to messages');
  const { id, answer } = await theEngine().post<number>('campaign', { ...input, customers }, (api, id) =>
    api.call('start_campaign', { p: { id, name: input.name, message: input.text, customers } }));
  return { id, count: answer };
}

/** The server checks the yes again and writes the log; then WhatsApp may open. */
export async function messageCustomerLive(campaignId: string, customerId: string): Promise<{ mobile: string; text: string }> {
  await theEngine().post('message', { campaignId, customerId }, (api) => api.call('send_campaign_message', { p_campaign: campaignId, p_customer: customerId }));
  const campaign = useCustomers.getState().campaigns.find((c) => c.id === campaignId);
  const c = party(customerId);
  if (!campaign || !c?.mobile) throw new Error('This customer is no longer in the list');
  const { businessName, phone } = useData.getState().settings;
  return { mobile: c.mobile, text: campaignText(campaign.text, c, [businessName, phone].filter(Boolean).join(', ')) };
}

export async function customerListLive(): Promise<Counted[]> {
  await theEngine().query('export_customer_data');
  return allFacts();
}

interface PersonalData {
  points: number;
  consents: { given: boolean; at: string }[];
  notes: { no: string; left: number; at: string }[];
  bills: { no: string; total: number; at: string }[];
  returns: { no: string; total: number; at: string }[];
  orders: { no: string; total: number; at: string; address: string | null; note: string | null }[];
  messages: { name: string; at: string }[];
}
/** Everything kept about one person, for the person. Old papers too, so it comes from the server. */
export async function personalDataLive(customerId: string): Promise<(string | number)[][]> {
  const a = await theEngine().query<PersonalData>('export_customer_data', { p_customer: customerId });
  const c = party(customerId);
  if (!c) throw new Error('Customer not found');
  return [
    ['What', 'Detail', 'Date'],
    ['Name', c.name, ''],
    ['Mobile', c.mobile ?? '', ''],
    ['Address', c.address ?? '', ''],
    ['Birthday', c.birthday ?? '', ''],
    ...Object.entries(c.sizes ?? {}).map(([who, size]) => ['Family size', `${who}: ${size}`, '']),
    ['WhatsApp messages allowed', c.marketingConsent ? 'yes' : 'no', c.consentAt ?? ''],
    ...a.consents.map((x) => ['Answer about messages', x.given ? 'yes' : 'no', x.at]),
    ['Points', a.points, ''],
    ...openMoney(allVouchers(useData.getState()), c.id).map((m) => [m.name, formatINR(m.amount), '']),
    ...a.notes.map((n) => ['Credit note', `${n.no}: ${formatINR(n.left)} left`, n.at]),
    ...a.bills.map((b) => ['Bill', `${b.no}: ${formatINR(b.total)}`, b.at]),
    ...a.returns.map((r) => ['Return', `${r.no}: ${formatINR(r.total)}`, r.at]),
    ...a.orders.map((o) => ['Online order', [`${o.no}: ${formatINR(o.total)}`, o.address, o.note].filter(Boolean).join(', '), o.at]),
    ...a.messages.map((m) => ['Message sent', m.name, m.at]),
  ];
}

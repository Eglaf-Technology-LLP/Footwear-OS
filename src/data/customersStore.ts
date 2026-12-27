import { formatINR } from '../domain/money';
import { isValidMobile, nowIso, uid } from '../lib/util';
import { allVouchers } from './books';
import { campaignText, erasedName, factsFor, inSegment, isErased, isSenior, openMoney, openNotes, type CustomerFacts, type Segment } from './customers';
import { createModuleStore } from './moduleStore';
import { eraseFromOrders, isOpenOrder, useOnline } from './onlineStore';
import { eraseFromBookings, hasOpenOrder } from './ordersStore';
import { eraseFromCare, hasOpenRepair } from './care';
import { eraseFromCounter, hasOpenDelivery } from './counterWork';
import { eraseFromSelling } from './sellingStore';
import { useData } from './store';
import type { Party } from './types';

export interface Campaign {
  id: string;
  name: string;
  text: string;
  createdAt: string;
  createdBy: string;
  /** Who matched and had said yes when it was started. */
  audience: string[];
}

interface CustomersState {
  /** Every yes and no, with who wrote it down. */
  consents: { customerId: string; given: boolean; at: string; staffId: string }[];
  campaigns: Campaign[];
  messages: { campaignId: string; customerId: string; at: string; staffId: string }[];
  /** Bills of people deleted on request: kept for tax, no longer joined to a person. */
  deletions: { customerId: string; at: string; staffId: string; billIds: string[] }[];
}

export const useCustomers = createModuleStore<CustomersState>('customers', () => ({ consents: [], campaigns: [], messages: [], deletions: [] }));

const roleOf = (staffId: string) => useData.getState().staff.find((s) => s.id === staffId && !s.inactive)?.role;
function requireSenior(staffId: string, what: string): void {
  if (!isSenior(roleOf(staffId))) throw new Error(`Only the owner or a manager can ${what}`);
}
function findCustomer(id: string): Party {
  const c = useData.getState().parties.find((p) => p.id === id && p.kind === 'customer');
  if (!c || isErased(c)) throw new Error('Customer not found');
  return c;
}

export const unlinkedBills = (s: Pick<CustomersState, 'deletions'>): Set<string> => new Set(s.deletions.flatMap((d) => d.billIds));
const facts = (c: Party): CustomerFacts => factsFor(c, useData.getState(), unlinkedBills(useCustomers.getState()));

export interface CustomerInput {
  id?: string;
  name: string;
  mobile: string;
  birthday: string;
  sizes: { who: string; size: string }[];
}

export function saveCustomer(input: CustomerInput, staffId: string): Party {
  const role = roleOf(staffId);
  if (!role) throw new Error('Enter your PIN first');
  const old = input.id ? findCustomer(input.id) : undefined;
  if (!isValidMobile(input.mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
  // The number carries points and credit notes, so changing it is not for everyone.
  if (old?.mobile && old.mobile !== input.mobile && !isSenior(role)) throw new Error('Only the owner or a manager can change the mobile number');
  if (input.birthday && !/^\d{4}-\d{2}-\d{2}$/.test(input.birthday)) throw new Error('Check the birthday');
  const sizes: Record<string, string> = {};
  for (const row of input.sizes) {
    const who = row.who.trim();
    const size = row.size.trim();
    if (!who && !size) continue;
    if (!who || !size) throw new Error('Every family size needs a name and a size');
    if (who in sizes) throw new Error(`${who} is there twice`);
    sizes[who] = size;
  }
  return useData.getState().saveParty(
    { ...(old ?? { kind: 'customer' as const }), name: input.name, mobile: input.mobile, sizes, birthday: input.birthday || undefined },
    staffId,
  );
}

export function recordConsent(customerId: string, given: boolean, staffId: string): void {
  if (!roleOf(staffId)) throw new Error('Enter your PIN first');
  const c = findCustomer(customerId);
  const at = nowIso();
  useData.getState().saveParty({ ...c, marketingConsent: given, consentAt: at }, staffId);
  useCustomers.setState((s) => ({ consents: [{ customerId, given, at, staffId }, ...s.consents] }));
}

export function matchSegment(segment: Segment, staffId: string): { all: CustomerFacts[]; allowed: CustomerFacts[] } {
  requireSenior(staffId, 'see customer groups');
  const all = useData.getState().parties.filter((p) => p.kind === 'customer' && !isErased(p)).map(facts).filter((f) => inSegment(f, segment));
  return { all, allowed: all.filter((f) => f.customer.marketingConsent && f.customer.mobile) };
}

export function startCampaign(input: { name: string; text: string; segment: Segment }, staffId: string): Campaign {
  requireSenior(staffId, 'send messages');
  const name = input.name.trim();
  if (!name) throw new Error('Give the campaign a name');
  if (input.text.trim().length < 10) throw new Error('Write the message');
  if (useCustomers.getState().campaigns.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new Error('A campaign with this name exists. Open it below, or choose another name.');
  const audience = matchSegment(input.segment, staffId).allowed.map((f) => f.customer.id);
  if (audience.length === 0) throw new Error('No customer in this group has said yes to messages');
  const campaign: Campaign = { id: uid(), name, text: input.text.trim(), createdAt: nowIso(), createdBy: staffId, audience };
  useCustomers.setState((s) => ({ campaigns: [campaign, ...s.campaigns] }));
  useData.getState().log('module', `Campaign ${name} started for ${audience.length} customer(s)`, staffId);
  return campaign;
}

/** Checks consent again, writes the log and gives the message to open in WhatsApp. */
export function messageCustomer(campaignId: string, customerId: string, staffId: string): { mobile: string; text: string } {
  requireSenior(staffId, 'send messages');
  const s = useCustomers.getState();
  const campaign = s.campaigns.find((c) => c.id === campaignId);
  if (!campaign?.audience.includes(customerId)) throw new Error('This customer is not in the campaign');
  const c = findCustomer(customerId);
  if (!c.marketingConsent || !c.mobile) throw new Error(`${c.name} does not want messages`);
  if (s.messages.some((m) => m.campaignId === campaignId && m.customerId === customerId)) throw new Error(`${c.name} already got this message`);
  useCustomers.setState({ messages: [{ campaignId, customerId, at: nowIso(), staffId }, ...s.messages] });
  const { businessName, phone } = useData.getState().settings;
  return { mobile: c.mobile, text: campaignText(campaign.text, c, `${businessName}, ${phone}`) };
}

export function customerListRows(staffId: string): (string | number)[][] {
  requireSenior(staffId, 'export the customer list');
  const list = matchSegment({}, staffId).all;
  useData.getState().log('module', `Customer list exported (${list.length})`, staffId);
  return listRows(list.map((f) => ({ ...f, count: f.bills.length })));
}

export function listRows(list: readonly (CustomerFacts & { count: number })[]): (string | number)[][] {
  return [
    ['Name', 'Mobile', 'Birthday', 'Family sizes', 'Bills', 'Spent (₹)', 'Last visit', 'Points', 'Messages allowed'],
    ...list.map((f) => [
      f.customer.name, f.customer.mobile ?? '', f.customer.birthday ?? '',
      Object.entries(f.customer.sizes ?? {}).map(([who, size]) => `${who} ${size}`).join('; '),
      f.count, (f.spent / 100).toFixed(2), f.lastSeen?.slice(0, 10) ?? '', f.points.balance, f.customer.marketingConsent ? 'yes' : 'no',
    ]),
  ];
}

/** Everything kept about one person, for the person. */
export function personalDataRows(customerId: string, staffId: string): (string | number)[][] {
  requireSenior(staffId, "export a customer's data");
  const c = findCustomer(customerId);
  const f = facts(c);
  const d = useData.getState();
  const s = useCustomers.getState();
  const orders = useOnline.getState().orders.filter((o) => c.mobile && o.mobile === c.mobile);
  d.log('module', `Data of ${c.name} exported on request`, staffId);
  return [
    ['What', 'Detail', 'Date'],
    ['Name', c.name, ''],
    ['Mobile', c.mobile ?? '', ''],
    ['Address', c.address ?? '', ''],
    ['Birthday', c.birthday ?? '', ''],
    ...Object.entries(c.sizes ?? {}).map(([who, size]) => ['Family size', `${who}: ${size}`, '']),
    ['WhatsApp messages allowed', c.marketingConsent ? 'yes' : 'no', c.consentAt ?? ''],
    ...s.consents.filter((x) => x.customerId === c.id).map((x) => ['Answer about messages', x.given ? 'yes' : 'no', x.at]),
    ['Points', f.points.balance, ''],
    ...openMoney(allVouchers(d), c.id).map((m) => [m.name, formatINR(m.amount), '']),
    ...openNotes(d.creditNotes, f).map((n) => ['Credit note', `${n.no}: ${formatINR(n.amount - n.used)} left`, n.issuedAt]),
    ...f.bills.map((b) => ['Bill', `${b.billNo}: ${formatINR(b.total)}`, b.billedAt]),
    ...f.returns.map((r) => ['Return', `${r.returnNo}: ${formatINR(r.total)}`, r.at]),
    ...orders.map((o) => ['Online order', `${o.no}: ${formatINR(o.total)}${o.address ? `, ${o.address}` : ''}`, o.at]),
    ...s.messages.filter((m) => m.customerId === c.id).map((m) => ['Message sent', s.campaigns.find((x) => x.id === m.campaignId)?.name ?? '', m.at]),
  ];
}

/** Clears the person, keeps the bills (tax law). Refused while money or an order is open. */
export function deleteCustomer(customerId: string, staffId: string): void {
  requireSenior(staffId, 'delete a customer');
  const c = findCustomer(customerId);
  const d = useData.getState();
  const f = facts(c);
  const money = openMoney(allVouchers(d), c.id)[0];
  if (money) throw new Error(`Not deleted: ${formatINR(Math.abs(money.amount))} is still open (${money.name}). Settle it first.`);
  const note = openNotes(d.creditNotes, f)[0];
  if (note) throw new Error(`Not deleted: credit note ${note.no} still has ${formatINR(note.amount - note.used)}`);
  if (useOnline.getState().orders.some((o) => c.mobile && o.mobile === c.mobile && isOpenOrder(o))) throw new Error('Not deleted: an online order is still open');
  if (hasOpenRepair(c.id, c.mobile)) throw new Error('Not deleted: a pair of this customer is still here for repair');
  if (hasOpenDelivery(c.id, c.mobile)) throw new Error('Not deleted: pairs are on the way to this customer');
  if (hasOpenOrder(c.id)) throw new Error('Not deleted: a wedding order is still open');
  d.saveParty({ id: c.id, kind: 'customer', name: erasedName(c.id), marketingConsent: false }, staffId);
  useCustomers.setState((s) => ({ deletions: [{ customerId: c.id, at: nowIso(), staffId, billIds: f.bills.map((b) => b.id) }, ...s.deletions] }));
  if (c.mobile) eraseFromOrders(c.mobile);
  eraseFromBookings(c.id);
  eraseFromSelling(c.id, c.mobile);
  eraseFromCare(c.id, c.mobile);
  eraseFromCounter(c.id, c.mobile);
}

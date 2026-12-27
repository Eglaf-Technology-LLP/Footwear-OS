/** Customers, staff, online orders and a manager's login on the live shop. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { allVouchers } from '../../src/data/books';
import { useCustomers } from '../../src/data/customersStore';
import { publicCatalog } from '../../src/data/online';
import { useOnline } from '../../src/data/onlineStore';
import { stockByBatch } from '../../src/data/selectors';
import { useCounter, useData } from '../../src/data/store';
import { useTeam } from '../../src/data/teamStore';
import { loyaltyPoints } from '../../src/domain/loyalty';
import * as account from '../../src/live/account';
import * as customers from '../../src/live/actions/customers';
import * as logins from '../../src/live/actions/login';
import * as online from '../../src/live/actions/online';
import * as team from '../../src/live/actions/team';
import { useLive, type Engine } from '../../src/live/engine';
import { useOutbox } from '../../src/live/outbox';
import { LiveShop, person, sellOne, unsent } from './helpers';
import type { Login } from './server';

let shop: LiveShop;
const at = vi.spyOn(account, 'theEngine');
async function open(login: Login, ...routes: string[]): Promise<Engine> {
  const engine = await shop.open(login, ...routes);
  at.mockReturnValue(engine);
  return engine;
}
const counter = () => open(shop.device, 'counter', 'customers', 'team', 'online');
const office = (login = shop.owner) => open(login, 'customers', 'team', 'online');
const priya = () => person('Priya').id;
const me = () => useCounter.getState().activeStaffId!;
const front = () => useLive.getState().snapshot!.devices.find((d) => d.series_prefix === 'S1C1')!.id;
const party = (mobile: string) => useData.getState().parties.find((p) => p.mobile === mobile);
const stock = (size: string) => {
  const d = useData.getState();
  const v = d.variants.find((x) => x.size === size)!;
  const s = stockByBatch(d.movements, d.settings.locationId);
  return d.batches.filter((b) => b.variantId === v.id).reduce((a, b) => a + (s.get(b.id) ?? 0), 0);
};
const month = new Date().toISOString().slice(0, 7);
const lastMonth = (() => {
  const d = new Date(`${month}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();
const today = () => shop.sql<string>("select to_char(public.ist_day(now()), 'YYYY-MM-DD') as v");
const input = (more: object = {}) => ({ name: 'Sunita', mobile: '9811100001', birthday: '1990-05-02', sizes: [{ who: 'Papa', size: '9' }], ...more });

beforeAll(async () => {
  shop = await LiveShop.start();
  await counter();
  useCounter.getState().setActiveStaff(priya());
  useData.getState().openShift(priya(), 100_000);
}, 60_000);
beforeEach(() => {
  shop.network = 'on';
  shop.lose.clear();
});

describe('customers', () => {
  it('are saved with sizes and a birthday from a counter, once when the answer is lost', async () => {
    await counter();
    shop.lose.add('save_customer');
    await expect(customers.saveCustomerLive(input(), priya())).rejects.toThrow('saved only once');
    const id = await customers.saveCustomerLive(input(), priya());
    expect(await shop.sql("select count(*)::int as v from public.parties where mobile = '9811100001'")).toBe(1);
    expect(party('9811100001')).toMatchObject({ id, sizes: { Papa: '9' }, birthday: '1990-05-02' });
    await expect(customers.saveCustomerLive(input({ id, mobile: '9811100009' }), priya())).rejects.toThrow('Only the owner or a manager');
  });

  it('have points and totals from all bills, also those this counter no longer holds', async () => {
    const engine = await counter();
    const id = party('9811100001')!.id;
    const bill = sellOne('7', { customerId: id, mobile: '9811100001' });
    const waitingPoints = loyaltyPoints(useData.getState().bills, useData.getState().salesReturns, id).balance;
    await engine.sync();
    const points = () => loyaltyPoints(useData.getState().bills, useData.getState().salesReturns, id).balance;
    expect(points()).toBe(waitingPoints); // counted once before and after it is sent
    expect(points()).toBeGreaterThan(0);
    const before = points();
    await shop.server.db.exec(`
      set session_replication_role = replica;
      insert into public.shifts select (jsonb_populate_record(x, jsonb_build_object('id', '22222222-2222-4222-8222-222222222222',
        'opened_at', x.opened_at - interval '80 days', 'closed_at', x.opened_at - interval '80 days', 'closed_by', x.opened_by))).* from public.shifts x;
      update public.bills set billed_at = billed_at - interval '80 days', shift_id = '22222222-2222-4222-8222-222222222222' where id = '${bill.id}';
      set session_replication_role = origin;`);
    await counter();
    await account.theEngine().sync({ force: true });
    expect(useData.getState().bills.some((b) => b.id === bill.id)).toBe(false);
    expect(points()).toBe(before);
    const p = await customers.customerProfile(id);
    expect(p).toMatchObject({ count: 1, spent: bill.total });
    expect(p.bills[0]!.billNo).toBe(bill.billNo);
  });

  it('pay with points at the counter, but not without internet, when another counter could spend them too', async () => {
    const engine = await counter();
    const id = party('9811100001')!.id;
    const { balance } = loyaltyPoints(useData.getState().bills, useData.getState().salesReturns, id);
    const pay = (total: number) => [{ mode: 'loyalty' as const, amount: balance * 100 }, { mode: 'cash' as const, amount: total - balance * 100 }];
    useLive.setState({ online: false });
    expect(() => sellOne('7', { customerId: id, mobile: '9811100001', payments: pay })).toThrow('No internet');
    useLive.setState({ online: true });
    sellOne('7', { customerId: id, mobile: '9811100001', payments: pay });
    await engine.sync();
    expect(unsent()).toHaveLength(0);
    const after = loyaltyPoints(useData.getState().bills, useData.getState().salesReturns, id);
    expect(after.used).toBe(balance);
    expect(after.balance).toBe(after.earned - balance);
  });

  it('get messages only after a yes, and only from the owner or a manager', async () => {
    await counter();
    const id = party('9811100001')!.id;
    await customers.recordConsentLive(id, true, priya());
    expect((await customers.customerProfile(id)).answeredBy).toBe(priya());
    await expect(customers.startCampaignLive({ name: 'New', text: 'Namaste {name}, new mojdi', segment: {} })).rejects.toThrow();
    await office();
    const mine = { name: 'New', text: 'Namaste {name}, new mojdi', segment: { size: '7' } };
    shop.lose.add('start_campaign');
    await expect(customers.startCampaignLive(mine)).rejects.toThrow('saved only once');
    const c = await customers.startCampaignLive(mine);
    expect(c.count).toBe(1);
    expect(useCustomers.getState().campaigns).toHaveLength(1);
    const m = await customers.messageCustomerLive(c.id, id);
    expect(m.text).toContain('Namaste Sunita');
    expect(useCustomers.getState().messages).toHaveLength(1);
    const other = await customers.saveCustomerLive(input({ name: 'Ravi', mobile: '9811100002', sizes: [] }), me());
    await expect(customers.messageCustomerLive(c.id, other)).rejects.toThrow();
  });

  it('can have their data, and be deleted when nothing is open', async () => {
    await counter();
    const id = party('9811100002')!.id;
    await expect(customers.personalDataLive(id)).rejects.toThrow();
    await expect(customers.deleteCustomerLive(id)).rejects.toThrow();
    await office();
    const rows = await customers.personalDataLive(party('9811100001')!.id);
    expect(rows.map((r) => r[0])).toEqual(expect.arrayContaining(['Bill', 'Points', 'Message sent', 'Answer about messages']));
    expect((await customers.customerListLive()).length).toBe(2);
    shop.lose.add('delete_customer');
    await expect(customers.deleteCustomerLive(id)).rejects.toThrow('saved only once');
    await customers.deleteCustomerLive(id);
    expect(party('9811100002')).toBeUndefined();
  });
});

describe('staff', () => {
  it('check in once by the server clock, and only with internet', async () => {
    await counter();
    shop.lose.add('punch');
    await expect(team.punchLive('in', priya())).rejects.toThrow('saved only once');
    await team.punchLive('in', priya());
    expect(await shop.sql('select count(*)::int as v from public.attendance_punches')).toBe(1);
    expect(useTeam.getState().punches).toHaveLength(1);
    shop.network = 'off';
    await expect(team.punchLive('out', priya())).rejects.toThrow('No internet');
    shop.network = 'on';
    await team.punchLive('out', priya());
    await expect(team.punchLive('in', priya())).rejects.toThrow('already checked in');
  });

  it('see no pay on a counter', async () => {
    await office();
    await team.saveTermsLive({ staffId: priya(), monthly: 1_500_000, fromMonth: lastMonth, joinedOn: '' });
    await team.saveTargetLive(priya(), month, 5_000_000);
    expect((await team.teamMonth(month)).get(priya())).toMatchObject({ target: 5_000_000, sheet: { terms: { monthly: 1_500_000 } } });
    await counter();
    const mine = (await team.teamMonth(month)).get(priya())!;
    expect(mine.punches.length).toBeGreaterThan(0);
    expect(mine).not.toHaveProperty('sheet');
    expect(mine).not.toHaveProperty('own');
    expect(mine).not.toHaveProperty('target');
    expect(useTeam.getState().runs).toHaveLength(0);
    await expect(team.saveTermsLive({ staffId: priya(), monthly: 1, fromMonth: month, joinedOn: '' })).rejects.toThrow();
    await expect(team.correctDayLive({ staffId: priya(), day: await today(), status: 'present', late: false, reason: 'by hand' })).rejects.toThrow();
  });

  it('are paid once from the drawer, less the advance, and it can be undone', async () => {
    await office();
    await team.saveRulesLive({ ...useTeam.getState().rules, paidDaysOff: 15 });
    expect(useTeam.getState().rules.paidDaysOff).toBe(15);
    expect(await team.markRestPresentLive(priya(), lastMonth, 'Register was on paper')).toBeGreaterThan(27);
    await expect(team.recordAdvanceLive({ staffId: priya(), amount: 20_000, direction: 'out', from: 'drawer' }, 'nowhere')).rejects.toThrow('open shift');
    await team.recordAdvanceLive({ staffId: priya(), amount: 20_000, direction: 'out', from: 'drawer' }, front());
    const sheet = (await team.teamMonth(lastMonth)).get(priya())!.sheet!;
    expect(sheet).toMatchObject({ earned: 1_500_000, advance: 20_000, cut: 0 });
    const pay = { staffId: priya(), month: lastMonth, bonus: 0, bonusNote: '', advanceCut: 20_000, from: 'outside' as const };
    await expect(team.runSalaryLive(pay, 1, front())).rejects.toThrow('₹14,800');
    shop.lose.add('run_salary');
    await expect(team.runSalaryLive(pay, 1_480_000, front())).rejects.toThrow('saved only once');
    await team.runSalaryLive(pay, 1_480_000, front());
    expect(await shop.sql('select count(*)::int as v from public.salary_runs')).toBe(1);
    const after = (await team.teamMonth(lastMonth)).get(priya())!.sheet!;
    expect(after).toMatchObject({ advance: 0, run: { net: 1_480_000, paidBy: 'outside' } });
    const run = useTeam.getState().runs[0]!;
    shop.lose.add('reverse_salary');
    await expect(team.reverseSalaryLive(run.id, 'Wrong month', front())).rejects.toThrow('saved only once');
    await team.reverseSalaryLive(run.id, 'Wrong month', front());
    expect(useTeam.getState().runs[0]!.reversed?.reason).toBe('Wrong month');
    expect((await team.teamMonth(lastMonth)).get(priya())!.sheet).toMatchObject({ advance: 20_000 });
    expect(await shop.booksDifference()).toBe(0);
  });
});

describe('the online shop', () => {
  const visitor = <T>(fn: string, args: Record<string, unknown>) => shop.server.rpc(null, fn, args).then((a) => ({ error: a.error?.message, data: a.data as T }));
  const biz = () => useLive.getState().snapshot!.business.id;
  const variant = (size: string) => useData.getState().variants.find((v) => v.size === size)!.id;
  const place = async (size: string, more: object = {}) => {
    const p = { business_id: biz(), name: 'Meena', mobile: '9822200001', method: 'store', address: '', note: '', consent: true, lines: [{ variant_id: variant(size), qty: 2, seen: 100_000 }], ...more };
    const a = await visitor<{ no: string }>('place_online_order', { p });
    expect(a.error).toBeUndefined();
    return a.data.no;
  };
  const order = (no: string) => useOnline.getState().orders.find((o) => o.no === no)!;

  it('shows a visitor the same shelf as the demo shows, and nothing of the shop', async () => {
    await office();
    expect((await visitor<{ designs: unknown[] }>('online_catalog', { p_business: biz() })).data.designs).toHaveLength(0);
    expect(await online.publishAllLive()).toBe(1);
    const shown = await visitor<{ designs: object[] }>('online_catalog', { p_business: biz() });
    const d = useData.getState();
    expect(shown.data.designs).toEqual(publicCatalog(d, useOnline.getState().published, [], Date.now()));
    expect(JSON.stringify(shown.data)).not.toMatch(/floor|cost|landed/i);
    for (const fn of ['live_online', 'live_customers', 'live_team', 'live_points', 'open_invites']) expect((await visitor(fn, {})).error).toMatch(/permission denied/);
    await counter();
    await expect(online.setPublishedLive(d.designs[0]!.id, false)).rejects.toThrow();
  });

  it('keeps the pairs, bills them at the counter in its own series, and stock and books agree', async () => {
    const engine = await counter();
    const no = await place('8');
    await engine.sync();
    shop.lose.add('accept_online_order');
    await expect(online.acceptOrderLive(order(no).id, priya())).rejects.toThrow('saved only once');
    await online.acceptOrderLive(order(no).id, priya());
    expect(order(no)).toMatchObject({ status: 'accepted', hold: { lots: [{ qty: 2 }] } });
    const before = stock('8');
    const fy = Object.keys(useData.getState().billSeq)[0]!;
    const seq = useData.getState().billSeq[fy]!;
    const bill = { id: order(no).id, mode: 'cash' as const, reference: '', staffId: priya(), expected: online.billTotalLive(order(no), priya()) };
    await expect(online.billOrderLive({ ...bill, expected: 1 }, '')).rejects.toThrow('₹');
    expect(useData.getState().billSeq[fy]).toBe(seq); // a refused bill gives its number back
    shop.lose.add('bill_online_order');
    await expect(online.billOrderLive(bill, '')).rejects.toThrow('saved only once');
    expect(useOutbox.getState().seq[fy]).toBe(seq + 1);
    const billNo = await online.billOrderLive(bill, '');
    expect(Number(billNo.split('/')[2])).toBe(seq + 1);
    expect(order(no)).toMatchObject({ status: 'billed', billNo });
    expect(stock('8')).toBe(before - 2);
    const next = sellOne('8');
    expect(Number(next.billNo.split('/')[2])).toBe(seq + 2);
    await engine.sync();
    expect(party('9822200001')).toMatchObject({ name: 'Meena', marketingConsent: true });
    expect(await shop.booksDifference()).toBe(0);
  });

  it('is billed on an office login in a series of its own, with the cash in the chosen drawer', async () => {
    const engine = await office();
    const no = await place('7');
    await engine.sync();
    await online.acceptOrderLive(order(no).id, me());
    const bill = { id: order(no).id, mode: 'cash' as const, reference: '', staffId: me(), expected: online.billTotalLive(order(no), me()) };
    await expect(online.billOrderLive(bill, 'nowhere')).rejects.toThrow('Open the shift');
    expect(await online.billOrderLive(bill, front())).toMatch(/^OF1\/\d{4}\/0*1$/);
    const drawer = await shop.sql<number>("select coalesce(sum(p.amount), 0)::int as v from public.bills b join public.payments p on p.bill_id = b.id where b.bill_no like 'OF1/%' and b.shift_id is not null");
    expect(drawer).toBe(200_000);
    await counter();
    expect(useData.getState().bills.find((b) => b.billNo.startsWith('OF1/'))?.total).toBe(200_000);
    expect(await shop.booksDifference()).toBe(0);
  });

  it('is sent, rejected with a reason the customer sees, and cancelled by the customer', async () => {
    const engine = await office();
    await online.saveOnlineConfigLive({ takingOrders: true, delivery: true, deliveryNote: 'In the city', holdHours: 12 });
    expect(useOnline.getState().config.holdHours).toBe(12);
    const no = await place('7', { method: 'delivery', address: '12 Main Road, Pune' });
    await engine.sync();
    await online.acceptOrderLive(order(no).id, me());
    await online.sendOutLive(order(no).id, me());
    expect(order(no).status).toBe('out');
    expect(() => online.rejectOrderLive(order(no).id, '', me())).toThrow('reason');
    await online.rejectOrderLive(order(no).id, 'Nobody was home', me());
    const track = (mobile: string) => visitor<{ status: string; reason: string } | null>('track_online_order', { p_business: biz(), p_no: no, p_mobile: mobile });
    expect((await track('9822200001')).data).toMatchObject({ status: 'rejected', reason: 'Nobody was home' });
    expect((await track('9822200009')).data).toBeNull();
    const again = await place('7', { id: '11111111-1111-4111-8111-111111111111' });
    expect(await place('7', { id: '11111111-1111-4111-8111-111111111111' })).toBe(again);
    expect((await visitor('cancel_own_online_order', { p_business: biz(), p_no: again, p_mobile: '9822200001' })).error).toBeUndefined();
    await engine.sync();
    expect(order(again).status).toBe('cancelled');
  });
});

describe("a manager's own login", () => {
  const add = async (name: string, role = 'manager') => {
    await account.theEngine().change((api, s) =>
      api.insert('staff', { business_id: s.business.id, name, role, max_discount_percent: 20, active: true }));
    return person(name).id;
  };
  const redeem = (login: Login | null, code: string) => shop.server.rpc(login, 'redeem_invite', { p_code: code }).then((a) => a.error?.message);

  it('is made with a code that works once, in time, and only for a person with an e-mail', async () => {
    await office();
    const vikram = await add('Vikram');
    await expect(logins.inviteStaff(priya())).rejects.toThrow('managers only');
    const old = await logins.inviteStaff(vikram);
    const { code } = await logins.inviteStaff(vikram);
    expect(await shop.sql(`select count(*)::int as v from public.staff_invites where code_hash like '%${code.replaceAll('-', '')}%'`)).toBe(0);
    expect((await logins.openInvites()).has(vikram)).toBe(true);
    const manager = await shop.server.addLogin();
    expect(await redeem(null, code)).toMatch(/permission denied/);
    expect(await redeem(await shop.server.addLogin(true), code)).toContain('own e-mail');
    expect(await redeem(shop.device, code)).toContain('own e-mail');
    expect(await redeem(manager, old.code)).toContain('wrong, used or too old');
    expect(await redeem(manager, 'AAAA-BBBB-CCCC-DDDD')).toContain('wrong, used or too old');
    expect(await redeem(manager, code.toLowerCase().replaceAll('-', ' '))).toBeUndefined();
    expect(await redeem(manager, code)).toBeUndefined(); // the answer was lost
    expect(await redeem(await shop.server.addLogin(), code)).toContain('wrong, used or too old');

    // The manager works, but sees nobody else's pay.
    await office(manager);
    expect(useLive.getState().snapshot).toMatchObject({ role: 'manager', me: vikram });
    const people = await team.teamMonth(month);
    expect(people.get(priya())).toHaveProperty('own');
    expect(people.get(priya())).not.toHaveProperty('sheet');
    expect(people.get(priya())).not.toHaveProperty('target');
    expect(people.get(vikram)).toHaveProperty('sheet');
    expect(allVouchers(useData.getState()).flatMap((v) => v.lines).some((l) => l.account === 'salary' && l.amount !== 0)).toBe(false);
    await expect(logins.inviteStaff(vikram)).rejects.toThrow();
    await expect(team.recordAdvanceLive({ staffId: vikram, amount: 100, direction: 'out', from: 'outside' }, '')).rejects.toThrow();
    await team.correctDayLive({ staffId: priya(), day: await today(), status: 'half', late: false, reason: 'Left early' });
    await expect(team.correctDayLive({ staffId: vikram, day: await today(), status: 'present', late: false, reason: 'I was here' })).rejects.toThrow('owner corrects');

    // The owner takes it away: it stops at once.
    await office();
    await logins.removeLogin(vikram);
    expect((await shop.server.rpc(manager, 'live_team', {})).error?.message).toContain('Only the shop');
    await open(manager);
    expect(useLive.getState().phase).toBe('no_shop');
  });

  it('is refused with an old or withdrawn code, and other shops stay closed', async () => {
    await office();
    const ritu = await add('Ritu');
    const { code } = await logins.inviteStaff(ritu);
    await shop.server.db.exec("update public.staff_invites set expires_at = now() - interval '1 minute' where used_at is null");
    const stranger = await shop.server.addLogin();
    expect(await redeem(stranger, code)).toContain('wrong, used or too old');
    const second = await logins.inviteStaff(ritu);
    await logins.cancelInvite(ritu);
    expect(await redeem(stranger, second.code)).toContain('wrong, used or too old');
    const third = await logins.inviteStaff(ritu);
    const sunita = party('9811100001')!.id;
    await shop.server.rpc(stranger, 'create_business', { p_name: 'Other', p_legal_name: 'Other', p_state_code: '27', p_gstin: null, p_owner_name: 'Zed' });
    expect(await redeem(stranger, third.code)).toContain('already belongs to a shop');
    expect((await shop.server.rpc(stranger, 'customer_profile', { p_customer: sunita })).error?.message).toBe('Customer not found');
    expect((await shop.server.rpc(stranger, 'invite_staff', { p_staff: ritu })).error?.message).toContain('not in the staff list');
    expect(((await shop.server.rpc(stranger, 'team_month', { p_month: `${month}-01` })).data as unknown[])).toHaveLength(1);
  });
});

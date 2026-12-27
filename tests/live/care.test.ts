/** Sizes that were not here, repairs and old stock on the live shop. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { useCare, useUnsentRequests, type RepairInput } from '../../src/data/care';
import { addDays } from '../../src/data/period';
import { localDay } from '../../src/data/purchase';
import { useCounter, useData } from '../../src/data/store';
import * as account from '../../src/live/account';
import * as care from '../../src/live/actions/care';
import * as stock from '../../src/live/actions/stockPlus';
import { useLive, type Engine } from '../../src/live/engine';
import { migrationsAfter } from '../db/database';
import { LiveShop, person, sellOne, unsent } from './helpers';
import type { Login } from './server';

vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
vi.mock('../../src/data/mode', () => ({ LIVE: true, SUPABASE: null, CAN_LEAVE_DEMO: false, storageName: (n: string) => n, openMode: () => undefined }));

const today = localDay();
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQ';
let shop: LiveShop;
let engine: Engine;
let manager: Login;
const state = () => useData.getState();
const size = (s: string) => state().variants.find((v) => v.size === s)!;
async function as(login: Login, ...routes: string[]): Promise<Engine> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  return engine;
}
const waitingRows = () => useCare.getState().requests.filter((r) => r.mobile);
type Year = { missed: { variant_id: string | null; what: string | null; times: number; bought: number; value: number }[]; repairs: { no: string; outcome: string | null }[] };

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  state().saveParty({ kind: 'customer', name: 'Gita', mobile: '9810000055' }, useCounter.getState().activeStaffId!);
  await engine.sync();
  manager = await shop.server.addLogin();
  const biz = useLive.getState().snapshot!.business.id;
  await shop.server.db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'manager')`, [biz, manager.id]);
  await shop.server.db.query(`insert into public.staff (business_id, name, role, max_discount_percent, active, user_id) values ($1, 'Mohan', 'manager', 20, true, $2)`, [biz, manager.id]);
}, 60_000);
afterAll(() => shop.server.db.close());

it('notes a missed size without internet, sends it once, and the office sees it', async () => {
  await as(shop.device);
  const priya = person('Priya').id;
  shop.network = 'off';
  await engine.sync();
  care.noteRequest({ variantId: size('8').id, name: 'Ravi', mobile: '9810000001' }, priya);
  care.noteRequest({ variantId: size('8').id }, priya);
  care.noteRequest({ what: 'White sports shoes', size: '9' }, priya);
  const wrong = care.noteRequest({ designId: state().designs[0]!.id, size: '12' }, priya);
  await care.moveRequest(wrong.id, 'mistake', priya); // never has to be sent
  expect(useUnsentRequests.getState().items).toHaveLength(3);
  shop.network = 'on';
  await engine.sync();
  shop.lose.add('save_size_request');
  await care.sendRequests();
  await care.sendRequests();
  expect(useUnsentRequests.getState().items).toEqual([]);
  await engine.sync();
  expect(useCare.getState().requests).toHaveLength(3);
  expect(waitingRows()).toMatchObject([{ name: 'Ravi', mobile: '9810000001', size: '8', value: 100_000 }]);
  expect(await shop.sql('select count(*)::int as v from public.size_requests')).toBe(3);

  await as(manager);
  const { missed } = await engine.query<Year>('care_year', {});
  expect(missed).toHaveLength(2);
  expect(missed.find((m) => m.variant_id)).toMatchObject({ times: 2, bought: 0, value: 200_000 });
  expect(missed.find((m) => m.what)).toMatchObject({ what: 'White sports shoes', value: 0 });
  await as(shop.device);
  await expect(engine.query('care_year', {})).rejects.toThrow(/owner or a manager/);
});

it('tells the person, and forgets the number when it is done', async () => {
  await as(shop.device);
  const priya = person('Priya').id;
  const r = waitingRows()[0]!;
  await care.moveRequest(r.id, 'told', priya);
  expect(waitingRows()[0]!.toldAt).toBeTruthy();
  await care.moveRequest(r.id, 'bought', priya);
  expect(waitingRows()).toEqual([]);
  await expect(care.moveRequest(r.id, 'dropped', priya)).rejects.toThrow(/already closed/);
  expect(await shop.sql(`select count(*)::int as v from public.size_requests where mobile is not null or name is not null`)).toBe(0);
  expect(await shop.sql(`select count(*)::int as v from public.audit_events where coalesce(new_data::text, '') || coalesce(old_data::text, '') ~ '9810000001|Ravi'`)).toBe(0);
  await as(shop.owner);
  expect((await engine.query<Year>('care_year', {})).missed.find((m) => m.variant_id)).toMatchObject({ times: 2, bought: 1 });
});

it('takes a pair of a bill for repair, once, and gives it back', async () => {
  await as(shop.device);
  const priya = person('Priya').id;
  state().openShift(priya, 100_000);
  const bill = sellOne('7', { mobile: '9810000055' });
  await engine.sync();
  expect(unsent()).toEqual([]);
  const input: RepairInput = { kind: 'complaint', name: 'Gita', mobile: '9810000055', billId: bill.id, batchId: bill.lines[0]!.batchId, problem: 'sole', note: 'Left foot', charge: 5_000, dueOn: addDays(today, 2) };
  shop.lose.add('save_repair');
  await expect(care.takeRepair(input, PHOTO, priya)).rejects.toThrow();
  const r = await care.takeRepair(input, PHOTO, priya);
  expect(r).toMatchObject({ billNo: bill.billNo, photo: true, charge: 5_000, note: 'Left foot' });
  expect(r.no).toMatch(/^REP\/\d{4}\/0000001$/);
  expect(await shop.sql('select count(*)::int as v from public.repairs')).toBe(1);
  expect(await care.repairPhoto(r)).toBe(PHOTO);
  await care.moveRepair(r.id, { step: 'sent', sentTo: 'Ramu mochi' }, priya);
  await care.moveRepair(r.id, { step: 'day', dueOn: addDays(today, 5) }, priya);
  await care.moveRepair(r.id, { step: 'ready' }, priya);
  expect(useCare.getState().repairs[0]).toMatchObject({ sentTo: 'Ramu mochi', dueOn: addDays(today, 5) });

  // The pair is still with us: the customer cannot be deleted yet
  await as(shop.owner);
  const id = state().parties.find((p) => p.name === 'Gita')!.id;
  await expect(engine.query('delete_customer', { p_customer: id })).rejects.toThrow(/still here for repair/);
  await care.moveRepair(r.id, { step: 'given', outcome: 'repaired' }, person('Asha').id);
  await expect(care.moveRepair(r.id, { step: 'ready' }, person('Asha').id)).rejects.toThrow(/already given back/);
  expect((await engine.query<Year>('care_year', {})).repairs).toMatchObject([{ no: r.no, outcome: 'repaired' }]);
  await engine.query('delete_customer', { p_customer: id });
  expect(await shop.sql(`select count(*)::int as v from public.repairs where name is not null or mobile is not null or note is not null`)).toBe(0);
  expect(await shop.sql('select count(*)::int as v from public.repair_photos')).toBe(0);
  expect(await shop.booksDifference()).toBe(0);
});

it('knows the price before the first cut', async () => {
  await as(shop.owner);
  const v = size('8');
  const row = (list: number) => ({ variantId: v.id, oldList: size('8').listPrice, oldMrp: v.mrp, oldFloor: 80_000, list, mrp: v.mrp, floor: null }) as never;
  await stock.changePrices([row(90_000)], 'Old stock');
  await stock.changePrices([row(85_000)], 'Old stock');
  expect((await engine.query<{ tops: Record<string, number> }>('price_tops', {})).tops).toEqual({ [v.id]: 100_000 });
  await as(manager);
  await expect(engine.query('price_tops', {})).rejects.toThrow(/Only the owner/);
});

it('refuses wrong papers and strangers', async () => {
  await as(shop.owner);
  const asha = person('Asha').id;
  const id = () => crypto.randomUUID();
  const place = state().settings.locationId;
  const batch = state().batches[0]!.id;
  const no = (fn: string, p: object, why: RegExp) => expect(engine.query(fn, { p: { id: id(), location_id: place, staff_id: asha, ...p } }), JSON.stringify(p)).rejects.toThrow(why);
  await no('save_size_request', {}, /what was asked/);
  await no('save_size_request', { design_id: state().designs[0]!.id }, /size/);
  await no('save_size_request', { what: 'x', location_id: id() }, /store/);
  const pair = { kind: 'repair', name: 'A', batch_id: batch, problem: 'sole', due_on: today };
  await no('save_repair', { ...pair, name: '' }, /name or mobile/);
  await no('save_repair', { ...pair, due_on: addDays(today, -1) }, /promised day/);
  await no('save_repair', { ...pair, batch_id: null }, /which pair/);
  await no('save_repair', { ...pair, batch_id: id() }, /lot/);
  await no('save_repair', { ...pair, photo: 'javascript:alert(1)' }, /check/);
  const stranger = await shop.server.addLogin();
  for (const [fn, args] of [['live_care', {}], ['care_year', {}], ['price_tops', {}], ['save_repair', { p: pair }], ['save_size_request', { p: { id: id(), what: 'x' } }], ['move_repair', { p: { id: id(), step: 'ready' } }], ['close_size_request', { p_id: id(), p_step: 'told' }]] as const) {
    expect((await shop.server.rpc(null, fn, args)).error, fn).toBeTruthy();
    expect((await shop.server.rpc(stranger, fn, args)).error, fn).toBeTruthy();
  }
  const slip = await shop.sql<string>('select id as v from public.repairs limit 1');
  expect((await shop.server.rpc(stranger, 'repair_photo', { p_id: slip })).data).toBeNull();
  for (const t of ['size_requests', 'repairs', 'repair_photos']) await expect(shop.api(shop.owner).insert(t, { business_id: useLive.getState().snapshot!.business.id }), t).rejects.toThrow(/permission denied/);
  await shop.server.db.exec('reset role');
  await expect(shop.server.db.exec(`begin; ${migrationsAfter('20261227001999')}; commit;`)).rejects.toThrow(/already run/);
  await shop.server.db.exec('rollback');
});

it('on a database without this SQL the counter bills and keeps the notes', async () => {
  const older = await LiveShop.start('20261227001900');
  engine = await older.open(older.device, 'missed');
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  expect(useLive.getState().modules.care).toBe('old');
  const priya = person('Priya').id;
  state().openShift(priya, 100_000);
  sellOne('7');
  care.noteRequest({ variantId: size('8').id }, priya);
  await engine.sync();
  await care.sendRequests();
  expect(unsent()).toEqual([]);
  expect(useUnsentRequests.getState().items).toHaveLength(1);
  await expect(care.takeRepair({ kind: 'repair', name: 'A', item: 'Boots', problem: 'sole', charge: 0, dueOn: today }, '', priya)).rejects.toThrow(/newest/i);
  await older.server.db.close();
}, 60_000);

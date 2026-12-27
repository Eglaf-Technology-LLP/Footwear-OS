/** A shop that already sells gets the new app first and the new SQL later: nothing may stop or change. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useData } from '../../src/data/store';
import { useLive } from '../../src/live/engine';
import { LIVE_MODULES } from '../../src/live/modules';
import { migrationsAfter } from '../db/database';
import { LiveShop, person, sellOne, unsent } from './helpers';

/** The first shop of the live counter, the shop without reports, GST books, stock papers and quotations, and the one without missed sizes and repairs. */
describe.each(['20261227000900', '20261227001400', '20261227001900'])('a shop at %s', (BEFORE) => {
  let shop: LiveShop;
  beforeAll(async () => {
    shop = await LiveShop.start(BEFORE);
  }, 60_000);
  afterAll(() => shop.server.db.close());

  const totals = () => shop.sql<object>(`select jsonb_build_object('books', (select jsonb_object_agg(account, a) from (select account, sum(amount) as a from public.book_lines group by 1) x),
    'stock', (select sum(qty) from public.stock_movements), 'bills', (select count(*) from public.bills)) as v`);

  it('sells for cash and on udhaar before the new SQL is run', async () => {
    let engine = await shop.open(shop.owner);
    useData.getState().saveParty({ kind: 'customer', name: 'Ravi', mobile: '9810000009', creditLimit: 500_000 }, person('Asha').id);
    await engine.sync();
    engine = await shop.open(shop.device);
    const customer = useData.getState().parties.find((p) => p.name === 'Ravi')!.id;
    useData.getState().openShift(person('Priya').id, 100_000);
    sellOne('7');
    sellOne('8', { customerId: customer, mobile: '9810000009', payments: (total) => [{ mode: 'credit', amount: total }] });
    await engine.sync();
    expect(unsent()).toEqual([]);
    expect(await shop.sql('select count(*)::int as v from public.bills')).toBe(2);
    // The new parts say that their SQL is missing; nothing else is said
    const states = new Set(Object.values(useLive.getState().modules));
    expect(states.delete('old')).toBe(true);
    states.delete('ready');
    expect([...states]).toEqual([]);
  });

  it('takes the new SQL in one go, changes no figure, and refuses it a second time', async () => {
    const before = await totals();
    await shop.server.db.exec('reset role');
    const sql = migrationsAfter(BEFORE);
    expect(sql.length).toBeGreaterThan(10_000);
    await shop.server.db.exec(sql);
    expect(await totals()).toEqual(before);
    await expect(shop.server.db.exec(`begin; ${sql}; commit;`)).rejects.toThrow(/already run/);
    await shop.server.db.exec('rollback');
  });

  it('goes on billing after it, and every screen has its data', async () => {
    let engine = await shop.open(shop.device);
    sellOne('7');
    await engine.sync();
    expect(unsent()).toEqual([]);
    expect(await shop.sql('select count(*)::int as v from public.bills')).toBe(3);
    engine = await shop.open(shop.owner, ...new Set(LIVE_MODULES.flatMap((m) => m.office)));
    expect(new Set(Object.values(useLive.getState().modules))).toEqual(new Set(['ready']));
    expect(await shop.booksDifference()).toBe(0);
  });
});

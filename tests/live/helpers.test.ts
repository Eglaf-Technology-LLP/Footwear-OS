import { afterAll, beforeAll, expect, it } from 'vitest';
import { useData } from '../../src/data/store';
import { useLive } from '../../src/live/engine';
import { LiveShop, person, sellOne, unsent } from './helpers';

let shop: LiveShop;
beforeAll(async () => {
  shop = await LiveShop.start();
});
afterAll(() => shop.server.db.close());

it('gives a module test a shop that can sell', async () => {
  const engine = await shop.open(shop.device);
  useData.getState().openShift(person('Priya').id, 0);
  sellOne('7');
  await engine.sync();
  expect(unsent()).toEqual([]);
  expect(await shop.booksDifference()).toBe(0);
  expect(useData.getState().bills).toHaveLength(1);
});

it('hears of a change in a table without an audit trail', async () => {
  await shop.open(shop.owner);
  const before = useLive.getState().snapshot!.stamp;
  expect((await shop.server.rpc(shop.owner, 'shop_snapshot', { p_stamp: before })).data).toMatchObject({ same: true });
  await shop.server.insert(shop.owner, 'materials', { business_id: useLive.getState().snapshot!.business.id, name: 'Velvet', unit: 'metre' }, null);
  expect((await shop.server.rpc(shop.owner, 'shop_snapshot', { p_stamp: before })).data).not.toHaveProperty('same');
});

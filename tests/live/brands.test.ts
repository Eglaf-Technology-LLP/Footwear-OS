/** The brand of a design: typed in the office, known on every device, and never lost by a device that does not know it. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { gatherFacts, saleFacts } from '../../src/data/reports';
import { quickPeriod } from '../../src/data/period';
import { useData } from '../../src/data/store';
import { LiveShop, person, sellOne } from './helpers';

let shop: LiveShop;
beforeAll(async () => {
  shop = await LiveShop.start();
}, 60_000);
afterAll(() => shop.server.db.close());
const design = () => useData.getState().designs[0]!;
const saved = () => shop.sql<string | null>('select brand as v from public.designs limit 1');

it('goes to the server, to the counter and into the reports', async () => {
  let engine = await shop.open(shop.owner);
  expect(design().brand).toBeUndefined();
  useData.getState().saveDesign({ ...design(), brand: 'Red Chief' }, person('Asha').id);
  expect(design().brand).toBe('Red Chief');
  await engine.sync();
  expect(await saved()).toBe('Red Chief');

  engine = await shop.open(shop.device);
  expect(design().brand).toBe('Red Chief');
  useData.getState().openShift(person('Priya').id, 0);
  sellOne('7');
  await engine.sync();
  const facts = saleFacts(useData.getState(), quickPeriod('today'));
  expect(gatherFacts(facts, (f) => [f.brand, f.brand])).toMatchObject([{ key: 'Red Chief', pairs: 1, sales: 100_000 }]);
});

it('stays when a device without it changes the design, and can be cleared', async () => {
  const engine = await shop.open(shop.owner);
  const { brand: _unknown, ...rest } = design();
  useData.getState().saveDesign({ ...rest, name: 'Velvet mojdi 2' }, person('Asha').id);
  await engine.sync();
  expect(await saved()).toBe('Red Chief');
  expect(design()).toMatchObject({ name: 'Velvet mojdi 2', brand: 'Red Chief' });
  useData.getState().saveDesign({ ...design(), brand: '' }, person('Asha').id);
  await engine.sync();
  expect(await saved()).toBeNull();
  expect(design().brand).toBeFalsy();
});

it('is closed to strangers', async () => {
  expect((await shop.server.rpc(null, 'live_brands', {})).error).toBeTruthy();
  expect((await shop.server.rpc(await shop.server.addLogin(), 'live_brands', {})).error).toBeTruthy();
});

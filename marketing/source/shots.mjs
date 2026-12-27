/**
 * Takes every picture of the app that the ads use, with the place of the parts that matter.
 *   MKT_TMP=<folder with site/> node marketing/source/shots.mjs [flow ...]
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { openApp, serve, launch, TMP } from './app.mjs';

const OUT = `${TMP}/shots`; mkdirSync(OUT, { recursive: true });
const s = await serve(`${TMP}/site`); const b = await launch();
const META = `${OUT}/meta.json`; const meta = existsSync(META) ? JSON.parse(readFileSync(META, 'utf8')) : {};
const only = process.argv.slice(2);
const HIDE = ['link is a preview for now', 'No backup was ever saved']; // notices of the demo only

async function shot(p, name, marks = {}) {
  await p.clock.runFor(700); await p.waitForTimeout(180);
  await p.evaluate((h) => { for (const e of document.querySelectorAll('p,div,button')) if (e.children.length < 3 && e.textContent.length < 260 && h.some((t) => e.textContent.includes(t))) e.style.display = 'none'; }, HIDE);
  const v = p.viewportSize(); const rects = {};
  for (const [k, l] of Object.entries(marks)) {
    const r = await l.first().boundingBox({ timeout: 3000 }).catch(() => null);
    if (r) rects[k] = [r.x, r.y, r.width, r.height].map(Math.round); else console.log('no mark', name, k);
  }
  await p.screenshot({ path: `${OUT}/${name}.png` }); meta[name] = { w: v.width, h: v.height, rects };
}
async function part(p, name, l, pad = 0) {
  await p.clock.runFor(500); await p.waitForTimeout(100);
  const r = await l.first().boundingBox({ timeout: 4000 }).catch(() => null);
  if (!r) return console.log('no part', name);
  const clip = { x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad };
  await p.screenshot({ path: `${OUT}/${name}.png`, clip }).catch((e) => console.log(name, e.message.split('\n')[0]));
  meta[name] = { w: Math.round(clip.width), h: Math.round(clip.height), rects: {} };
}
const btn = (p, name, exact = false) => p.getByRole('button', { name, exact });
const tab = (p, name) => p.getByRole('tab', { name, exact: true });
const open = (o) => openApp(b, s.url, o);
const search = (p) => p.getByPlaceholder(/Search "mojdi kaali 8"/);
const tile = (p, t) => p.locator('button').filter({ hasText: t }).filter({ has: p.locator('.num') });

const FLOWS = {
  async bill() {
    for (const phone of [false, true]) {
      const x = phone ? 'p' : 'd'; const p = await open({ phone, route: 'counter', staff: 'st-priya' });
      const d = p.getByRole('dialog');
      await shot(p, `${x}-counter`, { item: btn(p, /Gold-work Kolhapuri/), search: search(p) });
      await btn(p, /Gold-work Kolhapuri/).first().click();
      await shot(p, `${x}-size`, { size: d.getByRole('button', { name: /^9/ }), box: d });
      await d.getByRole('button', { name: /^9/ }).first().click();
      if (!phone) await shot(p, 'd-picked', { bill: p.locator('aside') });
      await btn(p, /Phulkari juti/).first().click(); await d.getByRole('button', { name: /^6/ }).first().click();
      if (phone) { await shot(p, 'p-picked', { see: btn(p, /See the bill/) }); await btn(p, /See the bill/).click(); }
      await btn(p, 'UPI', true).click(); await shot(p, `${x}-pay`, { upi: btn(p, 'UPI', true), save: btn(p, /Save bill/) });
      if (!phone) await part(p, 'c-bill', p.locator('aside'));
      await btn(p, /Save bill/).click(); await shot(p, `${x}-receipt`, { box: d });
      if (!phone) await part(p, 'c-receipt', d.locator('.font-mono').first(), 10);
      await p.context().close();
    }
  },
  async shiftcard() { const p = await open({ route: 'shift' }); await part(p, 'c-shift', p.locator('section,div').filter({ hasText: 'Close the shift' }).filter({ has: btn(p, 'Close shift') }).last()); await p.context().close(); },
  async search() {
    const p = await open({ route: 'counter', staff: 'st-priya' }); await search(p).fill('jutti kadhai');
    await shot(p, 'd-search', { search: search(p), item: btn(p, /Phulkari juti/) }); await p.context().close();
  },
  async approve() {
    const p = await open({ route: 'counter', staff: 'st-priya' }); const d = p.getByRole('dialog');
    await btn(p, /Gold-work Kolhapuri/).first().click(); await d.getByRole('button', { name: /^8/ }).first().click();
    await btn(p, /₹3,200\.00/).first().click(); await p.getByLabel('Final price per pair').fill('2800');
    await shot(p, 'd-price', { box: d }); await part(p, 'c-price', d);
    await btn(p, 'Use this price').click(); await p.locator('aside').getByRole('button', { name: 'Send for approval' }).click(); await shot(p, 'd-asked', { bill: p.locator('aside') });
    // The owner's phone is another device here: the request is carried over, and the answer back.
    const K = 'fos-approvals-v1'; const asked = await p.evaluate((k) => localStorage.getItem(k), K);
    const o = await open({ phone: true, route: 'home' }); await o.evaluate(([k, v]) => localStorage.setItem(k, v), [K, asked]); await o.goto(`${s.url}/#/owner`); await o.reload(); await o.waitForTimeout(500);
    await shot(o, 'p-approve', { yes: btn(o, 'Approve') });
    await part(o, 'c-approve', o.locator('div').filter({ hasText: 'Priya asks' }).filter({ has: btn(o, 'Approve') }).last());
    await btn(o, 'Approve').click(); await shot(o, 'p-approved');
    const answer = await o.evaluate((k) => localStorage.getItem(k), K); await o.context().close();
    await p.evaluate(([k, v]) => { localStorage.setItem(k, v); window.dispatchEvent(new StorageEvent('storage', { key: k })); }, [K, answer]); await p.waitForTimeout(400);
    await shot(p, 'd-approved', { bill: p.locator('aside') }); await part(p, 'c-approved', p.locator('aside'));
    await p.context().close();
  },
  async owner() {
    for (const look of ['mor', 'jamun', 'neel', 'mehendi']) {
      const q = await open({ phone: true, route: 'home', look }); await shot(q, `p-home${look === 'mor' ? '' : `-${look}`}`); await q.context().close();
      const c = await open({ route: 'counter', look, staff: 'st-priya' }); await shot(c, `d-counter-${look}`); await c.context().close();
    }
    const p = await open({ route: 'home' });
    await shot(p, 'd-home', { hero: tile(p, 'Sold today, less returns'), profit: tile(p, 'Profit on pairs today'), owe: tile(p, 'Customers owe us') });
    for (const [n, t] of [['c-sold', 'Sold today, less returns'], ['c-profit', 'Profit on pairs today'], ['c-upi', 'UPI today'], ['c-cash', 'Cash expected'], ['c-owe', 'Customers owe us'], ['c-month', /^This month/], ['c-late', 'Udhaar past its day']]) await part(p, n, tile(p, t));
    await p.context().close();
    const q = await open({ phone: true, route: 'owner' }); await shot(q, 'p-owner'); await q.context().close();
  },
  async stock() {
    for (const phone of [false, true]) {
      const x = phone ? 'p' : 'd'; const p = await open({ phone, route: 'stock' }); await shot(p, `${x}-stock`);
      if (!phone) { await tab(p, 'Size matrix').click(); await p.waitForTimeout(200); await shot(p, 'd-matrix'); }
      await p.context().close();
      const t = await open({ phone, route: 'transfers' }); await shot(t, `${x}-transfers`); await tab(t, 'Find a size').click(); await t.waitForTimeout(200); await shot(t, `${x}-find`); await t.context().close();
    }
  },
  async missed() {
    for (const phone of [false, true]) {
      const p = await open({ phone, route: 'missed' });
      await shot(p, `${phone ? 'p' : 'd'}-missed`, { tell: p.getByText('Tell on WhatsApp'), first: p.getByText('Zari groom mojdi Golden size 10') }); await p.context().close();
    }
    const p = await open({ phone: true, route: 'counter', staff: 'st-priya' }); const d = p.getByRole('dialog');
    await search(p).fill('KP-401'); await btn(p, /Kolhapuri chappal/).first().click();
    await shot(p, 'p-kolh', { other: d.getByRole('button', { name: 'Another size was asked for' }) });
    await d.getByRole('button', { name: 'Another size was asked for' }).click(); await d.getByLabel('Size').fill('11');
    await shot(p, 'p-note', { note: d.getByRole('button', { name: 'Note: it was not here' }), box: d }); await p.context().close();
  },
  async udhaar() {
    for (const phone of [false, true]) {
      const x = phone ? 'p' : 'd';
      const p = await open({ phone, route: 'parties' }); await shot(p, `${x}-parties`, { first: btn(p, 'Gurpreet Kaur') });
      await btn(p, 'Gurpreet Kaur').first().click(); await shot(p, `${x}-party`, { box: p.getByRole('dialog') }); if (!phone) await part(p, 'c-party', p.getByRole('dialog')); await p.context().close();
      const q = await open({ phone, route: 'home' }); await q.evaluate(() => { const k = 'fos-data-v1'; const v = JSON.parse(localStorage.getItem(k)); v.state.settings.upiVpa = ''; localStorage.setItem(k, JSON.stringify(v)); }); await q.goto(`${s.url}/#/collections`); await q.reload(); await q.waitForTimeout(400); await shot(q, `${x}-collections`, { remind: btn(q, /Remind .* one by one/) });
      await btn(q, /Remind .* one by one/).first().click({ timeout: 4000 }).catch(() => console.log('no remind')); await shot(q, `${x}-remind`, { box: q.getByRole('dialog') }); if (!phone) await part(q, 'c-remind', q.getByRole('dialog')); await q.context().close();
    }
  },
  async pagesA() { await pages('orders karigar online gst reports day-end shift tags'); },
  async pagesB() { await pages('team wholesale customers offers clearance repairs accounts catalog'); },
  async pagesC() { await pages('menu reorder stock-in quotes returns count payables bills'); },
  async wedding() {
    for (const phone of [false, true]) { const p = await open({ phone, route: 'orders' }); await p.getByText('Suhani Kapoor').first().click(); await shot(p, `${phone ? 'p' : 'd'}-order`, { box: p.getByRole('dialog') }); if (!phone) await part(p, 'c-order', p.getByRole('dialog')); await p.context().close(); }
  },
  async tags() {
    for (const [no, name] of [['Gold-work', 'c-tag'], ['Tassel', 'c-tag-tassel']]) {
      const p = await open({ route: 'tags' }); await p.getByPlaceholder(/Filter by design/).fill(no); await p.waitForTimeout(200); await p.getByPlaceholder('0').nth(3).fill('6'); await btn(p, /Print 6 tags/).click();
      if (name === 'c-tag') await shot(p, 'd-tagsready', { box: p.getByRole('dialog') }); await part(p, name, p.getByRole('dialog').locator('.tag-label')); await p.context().close();
    }
  },
  async gst() {
    const p = await open({ route: 'gst' });
    for (const [t, n] of [['GSTR-3B', 'gst3b'], ['Sales register', 'gstsales'], ['HSN', 'gsthsn'], ['Year and CA pack', 'gstca']]) { await tab(p, t).click(); await p.waitForTimeout(200); await shot(p, `d-${n}`); }
    await p.context().close();
    const r = await open({ route: 'reports' }); await tab(r, 'Sales').click(); await r.waitForTimeout(300); await shot(r, 'd-salesreport'); await part(r, 'c-chart', r.locator('section,div').filter({ hasText: 'Sales by day' }).last().locator('..')); await tab(r, 'Profit').click(); await shot(r, 'd-profit'); await r.context().close();
    const a = await open({ route: 'accounts' }); await tab(a, 'Profit and loss').click(); await shot(a, 'd-pnl'); await part(a, 'c-pnl', a.locator('div').filter({ hasText: /^Profit and loss, / }).last().locator('..')); await a.context().close();
  },
  async more() {
    const p = await open({ phone: true, route: 'catalog' }); await p.getByText('Phulkari juti').first().click(); await shot(p, 'p-catitem'); await p.context().close();
    const t = await open({ route: 'team' }); await tab(t, 'Targets').click(); await shot(t, 'd-targets'); await part(t, 'c-target', t.locator('div').filter({ hasText: 'Priya' }).filter({ has: btn(t, 'Set', true) }).last()); await tab(t, 'Salary and advance').click(); await shot(t, 'd-salary'); await t.context().close();
  },
};
async function pages(list) {
  for (const route of list.split(' ')) for (const phone of [false, true]) { const p = await open({ route, phone }); await shot(p, `${phone ? 'p' : 'd'}-${route}`); await p.context().close(); }
}
FLOWS.wideA = () => wide('orders karigar transfers stock wholesale bills');
FLOWS.wideB = () => wide('day-end clearance repairs payables reports gst');
FLOWS.wideC = async () => { await wide('team counter'); const p = await open({ route: 'stock', width: 1060, height: 663 }); await tab(p, 'Size matrix').click(); await p.waitForTimeout(200); await shot(p, 'w-matrix'); await p.context().close(); const g = await open({ route: 'gst', width: 1060, height: 663 }); await tab(g, 'GSTR-3B').click(); await g.waitForTimeout(200); await shot(g, 'w-gst3b', { tiles: g.getByText('GST on sales').locator('..') }); await g.context().close(); };
async function wide(list) { for (const route of list.split(' ')) { const p = await open({ route, width: 1060, height: 663, staff: route === 'counter' ? 'st-priya' : 'st-owner' }); await shot(p, `w-${route}`); await p.context().close(); } }
const names = Object.keys(FLOWS).filter((n) => !only.length || only.includes(n));
await Promise.all([1, 2, 3, 4].map(async () => {
  while (names.length) { const n = names.shift(); try { await FLOWS[n](); } catch (e) { console.log('FAILED', n, e.message.split('\n').slice(0, 4).join(' | ')); } }
}));
writeFileSync(META, JSON.stringify(meta, null, 1)); await b.close(); s.close(); console.log(Object.keys(meta).length, 'shots');

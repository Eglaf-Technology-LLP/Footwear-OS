/** Draws the pictures at 1440 wide. node marketing/source/stills.mjs [part of a name ...] */
import { mkdirSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch, TMP } from './app.mjs';
const here = dirname(fileURLToPath(import.meta.url)), out = join(here, '../photos');
for (const d of ['feed-4x5', 'story-9x16', 'carousel-1x1']) mkdirSync(join(out, d), { recursive: true });
cpSync(join(here, 'photos'), `${TMP}/photos`, { recursive: true });
const meta = readFileSync(`${TMP}/shots/meta.json`, 'utf8');
writeFileSync(`${TMP}/stills.html`, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/kit.css"><div id="stage"></div><script>window.META=${meta}</script><script src="/kit.js"></script><script src="/stills.js"></script>`);
for (const f of ['kit.css', 'kit.js', 'stills.js']) cpSync(join(here, f), `${TMP}/${f}`);
const s = await serve(TMP), b = await launch(); const want = process.argv.slice(2);
let list; const jobs = [];
await Promise.all([1, 2, 3, 4].map(async (n) => {
  const p = await (await b.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 4 / 3 })).newPage(); p.on('pageerror', (e) => console.log('error', e.message));
  await p.goto(`${s.url}/stills.html`); if (!list) { list = await p.evaluate(() => window.STILLS); jobs.push(...list.filter((x) => !want.length || want.some((w) => x.id.includes(w)))); }
  while (jobs.length) { const j = jobs.shift(); try { await p.evaluate((id) => window.draw(id), j.id); await p.screenshot({ path: join(out, j.H === 1350 ? 'feed-4x5' : j.H === 1920 ? 'story-9x16' : 'carousel-1x1', `${j.id}.jpg`), type: 'jpeg', quality: 93, clip: { x: 0, y: 0, width: 1080, height: j.H } }); } catch (e) { console.log('FAILED', j.id, e.message.split('\n')[0]); } }
}));
await b.close(); s.close();

/**
 * Films, 1080 x 1920 at 30 pictures a second, and the same film cut to 4:5 for the feed.
 *   node films.mjs plan            writes plan.json for music.py
 *   node films.mjs look [id ...]   a few still pictures to check
 *   node films.mjs film [id ...]   the films
 *   node films.mjs mix [id ...]    only join the drawn pictures and the sound again
 */
import { mkdirSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { serve, launch, TMP } from './app.mjs';
const here = dirname(fileURLToPath(import.meta.url)), out = join(here, '../videos'), FF = process.env.FFMPEG ?? 'ffmpeg', FPS = 30;
const [mode, ...want] = process.argv.slice(2);
const all = JSON.parse(readFileSync(`${TMP}/films.json`, 'utf8')); const src = readFileSync(join(here, 'films.js'), 'utf8');
for (const f of all) { let at = 0; f.scenes = f.s.map((s) => { const d = Math.max(s.min, s.len + 0.55 + (s.end ? 0.7 : 0)); const r = { at, d, wav: s.wav, say: at + (at ? 0.28 : 0.12), cut: s.cut, taps: [] }; at += d; return r; }); f.total = at; }
mkdirSync(join(out, 'reels-story-9x16'), { recursive: true }); mkdirSync(join(out, 'feed-4x5'), { recursive: true });
for (const f of ['kit.css', 'kit.js', 'films.js']) cpSync(join(here, f), `${TMP}/${f}`); cpSync(join(here, 'photos'), `${TMP}/photos`, { recursive: true });
writeFileSync(`${TMP}/films.html`, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/kit.css"><style id="kf"></style><div id="stage"></div><script>window.META=${readFileSync(`${TMP}/shots/meta.json`, 'utf8')}</script><script src="/kit.js"></script><script src="/films.js"></script>`);
const s = await serve(TMP), b = await launch(); const jobs = all.filter((f) => !want.length || want.some((w) => f.id.includes(w))); const t0 = Date.now();
const page = async () => { const p = await (await b.newContext({ viewport: { width: 1080, height: 1920 } })).newPage(); p.on('pageerror', (e) => console.log('error', e.message)); await p.goto(`${s.url}/films.html`); return p; };
const build = (p, f) => p.evaluate(([id, t]) => window.build(id, t), [f.id, f.scenes.map((x) => [x.at, x.d])]);
if (mode === 'plan') {
  const p = await page();
  for (const f of all) { await build(p, f); const taps = await p.evaluate(() => [...document.querySelectorAll('.tapwave')].map((e) => parseFloat(getComputedStyle(e).animationDelay))); for (const q of taps) f.scenes.findLast((x) => x.at <= q).taps.push(q); console.log(f.id, f.total.toFixed(1), 's, taps', taps.length); }
  writeFileSync(`${TMP}/plan.json`, JSON.stringify(all.map(({ s: _s, ...f }) => f)));
} else if (mode === 'look') {
  mkdirSync(`${TMP}/frames`, { recursive: true });
  await Promise.all([1, 2, 3, 4].map(async () => { const p = await page(); while (jobs.length) { const f = jobs.shift(); try { await build(p, f); for (const [i, x] of f.scenes.entries()) { await p.evaluate((t) => window.seek(t), x.at + x.d * 0.8); await p.screenshot({ path: `${TMP}/frames/${f.id.slice(0, 2)}-${i}.jpg`, type: 'jpeg', quality: 85 }); } } catch (e) { console.log('FAILED', f.id, e.message.split('\n')[0]); } } }));
} else {
  await Promise.all([1, 2, 3, 4].map(async () => { const p = await page(); while (jobs.length) {
    const f = jobs.shift(), n = Math.round(f.total * FPS), raw = `${TMP}/raw-${f.id}.mp4`;
    if (mode === 'film') {
    await build(p, f);
    const ff = spawn(FF, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', raw], { stdio: ['pipe', 'inherit', 'inherit'] });
    const cdp = await p.context().newCDPSession(p);
    for (let i = 0; i < n; i++) { await p.evaluate((t) => window.seek(t), i / FPS); const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true }); if (!ff.stdin.write(Buffer.from(data, 'base64'))) await once(ff.stdin, 'drain'); }
    ff.stdin.end(); await once(ff, 'close');
    }
    for (const [dir, vf] of [['reels-story-9x16', null], ['feed-4x5', 'crop=1080:1350:0:196']]) execFileSync(FF, ['-y', '-loglevel', 'error', '-i', raw, '-i', `${TMP}/sound/${f.id}.wav`, '-vf', `${vf ? vf + ',' : ''}scale=in_range=tv:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-maxrate', '12M', '-bufsize', '24M', '-profile:v', 'high', '-g', '60', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-af', 'loudnorm=I=-15:TP=-1.5:LRA=9', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', join(out, dir, `${f.id}.mp4`)]);
    console.log(f.id, n, 'pictures,', Math.round((Date.now() - t0) / 1000), 's');
  } }));
}
await b.close(); s.close();

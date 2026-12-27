/** Opens the demo build with the made-up shop in it, at 28 Dec 2026, 7:20 pm. Phone numbers are masked on screen. */
import { chromium } from '@playwright/test';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
export const TMP = process.env.MKT_TMP ?? '/tmp/fos-marketing';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };
export function serve(root) {
  return new Promise((ok) => { const s = createServer((q, r) => { let f = join(root, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); r.end(readFileSync(f)); }).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() })); });
}
const shop = JSON.parse(readFileSync(new URL('./shop.json', import.meta.url), 'utf8'));
export async function openApp(browser, base, { phone = false, look = 'mor', route = 'home', staff = 'st-owner', width, height, scale } = {}) {
  const ctx = await browser.newContext({ viewport: { width: width ?? (phone ? 390 : 1366), height: height ?? (phone ? 844 : 854) }, deviceScaleFactor: scale ?? (phone ? 3 : 2), hasTouch: phone, isMobile: phone, timezoneId: 'Asia/Kolkata', locale: 'en-IN', serviceWorkers: 'block' });
  // Nothing may leave this computer.
  await ctx.route((u) => !u.href.startsWith(base), (r) => r.abort());
  await ctx.addInitScript(({ shop, look, staff }) => {
    if (!localStorage.getItem('mkt-filled')) { localStorage.setItem('mkt-filled', '1'); for (const [k, v] of Object.entries(shop)) localStorage.setItem(k, v); localStorage.setItem('fos-mode', 'demo'); localStorage.setItem('fos-look', look);
      const c = JSON.parse(localStorage.getItem('fos-counter-v1') ?? '{"state":{},"version":1}'); c.state = { ...c.state, activeStaffId: staff }; localStorage.setItem('fos-counter-v1', JSON.stringify(c)); }
    const fix = (n) => { const t = n.nodeValue; const m = t.replace(/(?<!\d)([6-9]\d)\d{5}(\d{3})(?!\d)/g, '$1•••••$2'); if (m !== t) n.nodeValue = m; };
    const all = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) fix(w.currentNode); };
    new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') fix(m.target); for (const n of m.addedNodes) n.nodeType === 3 ? fix(n) : n.nodeType === 1 && all(n); } }).observe(document, { subtree: true, childList: true, characterData: true });
  }, { shop, look, staff });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-28T19:20:00+05:30') });
  page.on('pageerror', (e) => console.log('page error', route, e.message));
  await page.goto(`${base}/#/${route}`); await page.waitForTimeout(500);
  return page;
}
/** PW_CHROMIUM_PATH, or a headless Chromium that is already on this computer. */
export const launch = () => {
  const root = join(homedir(), 'Library/Caches/ms-playwright');
  const own = existsSync(root) ? readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort().map((d) => join(root, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')).filter(existsSync).at(-1) : undefined;
  const path = process.env.PW_CHROMIUM_PATH ?? own;
  return chromium.launch(path ? { executablePath: path } : {});
};

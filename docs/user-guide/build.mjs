// Makes index.html (both languages) and one PDF for each language from guide.md and guide.en.md. Run from the repo root: node docs/user-guide/build.mjs
// PW_CHROMIUM_PATH works as in playwright.config.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const TALL = ['phone', 'catalog', 'owner-phone'];
function render(file, prefix) {
const links = [];
let out = '', open = '', section = false, item = false;
const mode = (m) => { if (open === m) return; if (open) out += { table: '</tbody></table>', ol: '</ol>' }[open]; open = m; if (m === 'ol') out += '<ol>'; };
for (const line of readFileSync(at(file), 'utf8').split('\n')) {
  let m;
  if (line.startsWith('| ')) {
    const cells = line.slice(2, -2).split(' | ').map(inline);
    if (open !== 'table') { mode('table'); out += `<table><thead><tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>`; }
    else out += `<tr>${cells.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`;
  } else if ((m = line.match(/^\d+\. (.*)/))) { mode('ol'); out += `<li>${inline(m[1])}</li>`; }
  else {
    mode('');
    if (line.startsWith('### ')) { out += `${item ? '</article>' : ''}<article><h3>${inline(line.slice(4))}</h3>`; item = true; }
    else if (line.startsWith('## ')) { const t = line.slice(3); links.push(t); out += `${item ? '</article>' : ''}${section ? '</section>' : ''}<section id="${prefix}${slug(t)}"><h2>${inline(t)}</h2>`; section = true; item = false; }
    else if ((m = line.match(/^!\[(.*)\]\((.*)\)$/))) out += `<figure${TALL.includes(m[2]) ? ' class="tall"' : ''}><img src="img/${m[2]}.png" alt="${esc(m[1])}" loading="lazy"><figcaption>${inline(m[1])}</figcaption></figure>`;
    else if (line.startsWith('> ')) out += `<p class="note">${inline(line.slice(2))}</p>`;
    else if (line.trim()) out += `<p>${inline(line)}</p>`;
  }
}
mode(''); out += '</article></section>';
return { out, nav: links.map((t) => `<a href="#${prefix}${slug(t)}">${inline(t)}</a>`).join('') };
}
const LANGS = [
  { id: 'hinglish', lang: 'hi-Latn', file: 'guide.md', prefix: '', pdf: 'Footwear-OS-user-guide.pdf', nav: 'Hisse', other: ['english', 'English'], head: [
    'Dukaan ka roz ka kaam teen kadam mein chalta hai: subah <b>shift kholo</b>, din bhar <b>Counter par bill banao</b>, raat ko <b>shift band karke Day end dekho</b>.',
    'Har screen ka photo hai, uske hisson ka matlab hai aur use chalane ka tarika hai. Photo demo dukaan ke hain, naam aur rakam asli nahi hain. 28 December 2026.'] },
  { id: 'english', lang: 'en', file: 'guide.en.md', prefix: 'en-', pdf: 'Footwear-OS-user-guide-English.pdf', nav: 'Sections', other: ['hinglish', 'Hinglish'], head: [
    'A day in the shop has three steps: <b>open the shift</b> in the morning, <b>make bills at the Counter</b> all day, then <b>close the shift and check Day end</b> at night.',
    'Each screen has a photo, what its parts mean and how to use it. The photos are from a demo shop, so the names and amounts are not real. 28 December 2026.'] },
];
const guides = LANGS.map((l) => { const g = render(l.file, l.prefix); return `<div class="guide" id="${l.id}" lang="${l.lang}"${l.id === 'english' ? ' hidden' : ''}>
<header><div><a class="switch" href="#${l.other[0]}">${l.other[1]}</a><h1>Footwear OS user guide</h1>${l.head.map((p) => `<p>${p}</p>`).join('')}</div></header>
<nav aria-label="${l.nav}">${g.nav}</nav><main>${g.out}</main></div>`; }).join('\n');
const html = `<!DOCTYPE html>
<html lang="hi-Latn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Footwear OS user guide</title>
<meta name="claude:search" content="Illustrated user guide in Hinglish and English for the Footwear OS shop app. Shows a screenshot of each screen, what its parts mean and the steps to use it: billing, stock, orders, udhaar, GST, reports, settings. A manual or help book with section links and a language switch.">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0b1a1c);--ink:light-dark(#12282b,#e6f0f0);--soft:light-dark(#50666a,#a3b8ba);--line:light-dark(#d5e0e1,#28474b);--teal:light-dark(#00646b,#6fd0d3)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}html{scroll-padding-top:64px}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 Figtree,system-ui,sans-serif;overflow-x:clip}
header{background:#00363b;color:#fff;padding:48px 20px}header>div,main{max-width:900px;margin:auto}
.switch{float:right;margin:0 0 12px 16px;padding:10px 16px;border:1px solid #ffb52e;border-radius:8px;color:#ffb52e;font-weight:600;text-decoration:none}
h1{font-size:clamp(34px,6vw,52px);line-height:1.05;margin:0 0 16px}header p{max-width:62ch;margin:0 0 12px}header b{color:#ffb52e}
nav{display:flex;gap:4px;overflow-x:auto;background:var(--bg);border-bottom:1px solid var(--line);padding:0 max(12px,calc(50% - 450px));position:sticky;top:0;z-index:1}
nav a{flex:none;padding:12px 10px;color:var(--teal);font-weight:600;text-decoration:none}nav a:hover{text-decoration:underline}
main{padding:0 20px 64px}h2{font-size:34px;line-height:1.1;margin:64px 0 8px;color:var(--teal)}h3{font-size:23px;line-height:1.25;margin:0 0 14px}
article{padding:28px 0;border-top:1px solid var(--line)}p,li{max-width:70ch}ol{padding-left:26px}li{margin:6px 0}
figure{margin:0 0 18px}img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:10px}.tall img{width:min(100%,340px)}
figcaption{font-size:14px;color:var(--soft);margin-top:6px}
table{width:100%;border-collapse:collapse;margin:18px 0;font-size:16px}th,td{text-align:left;vertical-align:top;padding:9px 12px 9px 0;border-bottom:1px solid var(--line)}
thead th{color:var(--soft);font-size:14px}tbody th{width:34%;font-weight:600}
.note{background:#ffb52e;color:#2b1c00;padding:12px 16px;border-radius:8px;font-weight:600}
@media print{:root{color-scheme:light}body{font-size:11pt}nav,.switch{display:none}header,.note{print-color-adjust:exact;-webkit-print-color-adjust:exact}
h2{break-before:page;margin-top:0}section:first-child h2{break-before:auto;margin-top:24px}h2,h3{break-after:avoid}figure,tr,li,.note{break-inside:avoid}img{max-height:105mm;width:auto;max-width:100%}.tall img{width:auto}table{font-size:10pt}}
</style></head><body>
${guides}
<script>{
const show = () => {
  const id = location.hash.slice(1), target = document.getElementById(id), guide = target?.closest('.guide') ?? document.getElementById('hinglish');
  for (const g of document.querySelectorAll('.guide')) g.hidden = g !== guide;
  document.documentElement.lang = guide.lang;
  target?.scrollIntoView();
};
addEventListener('hashchange', show); show();
}</script></body></html>`;
writeFileSync(at('index.html'), html);
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const page = await browser.newPage();
await page.goto(new URL('index.html', import.meta.url).href);
const missing = await page.evaluate(async () => { const all = [...document.images]; for (const i of all) i.loading = 'eager'; await Promise.all(all.map((i) => i.decode().catch(() => {}))); return all.filter((i) => !i.naturalWidth).map((i) => i.src); });
if (missing.length) throw new Error(`Missing: ${missing.join(', ')}`);
for (const l of LANGS) {
  await page.evaluate((id) => { location.hash = id; }, l.id);
  await page.waitForFunction((id) => !document.getElementById(id).hidden, l.id);
  await page.pdf({ path: at(l.pdf), format: 'A4', margin: { top: '14mm', bottom: '14mm', left: '14mm', right: '14mm' } });
}
await browser.close();

/* Building blocks of the ads, used by the pictures and the films. Everything is absolute on a stage 1080 wide. */
const M = window.META, W = 1080;
const px = (n) => `${Math.round(n * 10) / 10}px`;
const mark = (t) => t.replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
const FEET = '<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/></svg>';
const logo = (x = 64, y = 58, s = 1) => `<div class="logo" style="left:${x}px;top:${y}px;transform:scale(${s});transform-origin:0 0"><i>${FEET}</i>Footwear OS</div>`;
const abs = (x, y, inner, css = '', cls = '') => `<div class="abs ${cls}" style="left:${px(x)};top:${px(y)};${css}">${inner}</div>`;
const h1 = (t, x, y, w, size = 122, css = '') => `<h1 data-fit style="left:${x}px;top:${y}px;width:${w}px;font-size:${size}px;${css}">${mark(t)}</h1>`;
const under = (t, w = 940) => t ? `<div class="abs sub" data-under style="left:64px;top:0;width:${w}px">${mark(t)}</div>` : '';
const sub = (t, x, y, w, css = '') => abs(x, y, mark(t), `width:${w}px;${css}`, 'sub');
const phone = (shot, x, y, w, rot = 0, css = '') => { const b = w * 0.034, r = w * 0.15; return `<div class="phone" style="left:${px(x)};top:${px(y)};width:${px(w)};padding:${px(b)};border-radius:${px(r)};transform:rotate(${rot}deg);${css}"><div style="border-radius:${px(r - b)};aspect-ratio:390/844"><img src="/shots/${shot}.png"></div></div>`; };
const laptop = (shot, x, y, w, rot = 0, css = '') => { const b = w * 0.016; return `<div class="lap" style="left:${px(x)};top:${px(y)};width:${px(w)};transform:rotate(${rot}deg);${css}"><div class="scr" style="padding:${px(b)} ${px(b)} ${px(b * 1.3)};border-radius:${px(w * 0.022)} ${px(w * 0.022)} 0 0"><div style="border-radius:${px(w * 0.01)}"><img src="/shots/${shot}.png"></div></div><div class="base"></div></div>`; };
/** A part of a screen, in the app's own pixels [x, y, w, h], drawn `w` wide. No rect: all of it. */
const crop = (shot, x, y, w, rect, rot = 0, css = '') => { const m = M[shot]; const [a, b, c, d] = rect ?? [0, 0, m.w, m.h]; const k = w / c; return `<div class="crop" style="left:${px(x)};top:${px(y)};width:${px(w)};height:${px(d * k)};border-radius:28px;background-image:url(/shots/${shot}.png);background-size:${px(m.w * k)} ${px(m.h * k)};background-position:${px(-a * k)} ${px(-b * k)};transform:rotate(${rot}deg);${css}"></div>`; };
const SHOE = { gold: 'KP-407', juti: 'JT-305', brown: 'KP-401', pom: 'KP-411', braid: 'KP-402', tassel: 'KP-409' };
const shoe = (n, x, y, w, rot = 0, css = '') => `<img class="shoe" src="/photos/${SHOE[n]}.webp" style="left:${px(x)};top:${px(y)};width:${px(w)};transform:rotate(${rot}deg);${css}">`;
const card = (x, y, w, inner, css = '') => `<div class="card" style="left:${px(x)};top:${px(y)};width:${px(w)};padding:34px 38px;${css}">${inner}</div>`;
const pill = (t, x, y, rot = 0, css = '') => `<div class="pill" style="left:${px(x)};top:${px(y)};transform:rotate(${rot}deg);${css}">${mark(t)}</div>`;
const ring = (x, y, d) => `<div class="stitch" style="left:${x}px;top:${y}px;width:${d}px;height:${d}px"></div>`;
const holes = (x, y, w) => `<div class="holes" style="left:${x}px;top:${y}px;width:${w}px"></div>`;
const torn = (shot, x, y, w, rot = 0) => { const m = M[shot]; const h = (w * m.h) / m.w; const n = 26; const z = (yy, up) => Array.from({ length: n + 1 }, (_, i) => `${((up ? i : n - i) / n) * 100}% ${i % 2 ? yy : up ? `calc(${yy} + 14px)` : `calc(${yy} - 14px)`}`).join(','); return `<div class="abs torn" style="left:${x}px;top:${y}px;width:${w}px;transform:rotate(${rot}deg)"><div style="background:#fff;padding:44px 26px;clip-path:polygon(${z('0%', true)},${z('100%', false)})"><img src="/shots/${shot}.png" style="width:100%;display:block;filter:contrast(1.05)"></div></div>`; };
const tag = (x, y, w, rot = 0, css = '', shot = 'c-tag') => `<div class="abs" style="left:${px(x)};top:${px(y)};width:${px(w)};transform:rotate(${rot}deg);${css}"><svg class="abs" style="left:${w / 2 - 70}px;top:-170px" width="140" height="200"><path d="M70 196C10 120 40 40 66 0M70 196C130 120 96 50 78 0" stroke="#e9d7b0" stroke-width="7" fill="none"/></svg><div style="background:#fffdf7;border-radius:30px;padding:${w * 0.16}px ${w * 0.05}px ${w * 0.06}px;box-shadow:0 50px 70px -18px rgba(0,0,0,.5)"><div class="abs" style="left:${w / 2 - 19}px;top:${w * 0.045}px;width:38px;height:38px;border-radius:50%;background:var(--bg);box-shadow:inset 0 5px 8px rgba(0,0,0,.5),0 0 0 7px #d8b56a"></div><img src="/shots/${shot}.png" style="width:100%;display:block"></div></div>`;
const tick = (t, c = 'var(--acc)') => `<div style="display:flex;gap:18px;align-items:flex-start;margin-top:22px"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" style="flex:none;margin-top:2px"><path d="M20 6 9 17l-5-5"/></svg><span>${t}</span></div>`;
const foot = (y = 74) => `<div class="foot" style="right:64px;top:${y}px">Screen mein sample data hai</div>`;
/** Each line of a headline stays one line when a slightly smaller size allows it. What says data-under follows the headline. */
function fit(root) {
  const probe = document.createElement('span'); probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'; root.append(probe);
  for (const e of root.querySelectorAll('[data-fit]')) {
    let s = parseFloat(getComputedStyle(e).fontSize); const c = getComputedStyle(e); probe.style.font = c.font; probe.style.letterSpacing = c.letterSpacing;
    let k = 1; for (const line of e.innerHTML.split('<br>')) { probe.innerHTML = line.replace(/<\/?b>/g, ''); const r = probe.offsetWidth / e.clientWidth; if (r > 1 && r < 1.42) k = Math.min(k, 1 / r); }
    s = Math.floor(s * k * 0.99); e.style.fontSize = `${s}px`;
    const max = Number(e.dataset.max || 9999); while (e.offsetHeight > max && s > 40) { s -= 2; e.style.fontSize = `${s}px`; }
    const u = root.querySelector('[data-under]'); if (u) u.style.top = `${e.offsetTop + e.offsetHeight + 26}px`;
  }
  probe.remove();
}

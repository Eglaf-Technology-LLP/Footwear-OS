/* Every picture: file name, size, colours, and what is on it. */
const FEED = 1350, STORY = 1920, SQ = 1080;
const L = {
  /** Headline on top, laptop running off the bottom. */
  lap: (o, H) => { const t = H === STORY ? 280 : 58, w = o.w ?? 1000; const y = H === STORY ? 900 : 610; return logo(64, t) + h1(o.h, 64, t + 104, 950, o.size ?? 118).replace('data-fit', `data-fit data-max="${o.sub ? 370 : 460}"`) + under(o.sub) + ring(560, y + 60, 760) + laptop(o.shot, o.x ?? 40, y, w, o.rot ?? 0) + (o.more ?? '') + foot(H === STORY ? 296 : 74); },
  /** Words on the left, phone on the right. */
  phone: (o, H) => { if (H === STORY) return logo(64, 280) + h1(o.h, 64, 384, 950, o.size ?? 124).replace('data-fit', 'data-fit data-max="380"') + under(o.sub) + ring(120, 900, 900) + phone(o.shot, 250, 850, 580, o.rot ?? -4) + (o.more ?? '') + foot(H === STORY ? 296 : 74); return logo() + h1(o.h, 64, 170, 520, o.size ?? 104).replace('data-fit', 'data-fit data-max="620"') + ring(470, 300, 900) + phone(o.shot, 560, 128, 500, o.rot ?? 4) + (o.sub ? abs(64, 0, mark(o.sub), 'top:auto;bottom:90px;width:430px', 'sub') : '') + (o.more ?? '') + foot(H === STORY ? 296 : 74); },
  /** A real pair, very large. */
  shoe: (o, H) => { const s = H === STORY; return logo(64, s ? 280 : 58) + h1(o.h, 64, s ? 384 : 160, 950, o.size ?? 128).replace('data-fit', `data-fit data-max="${s ? 420 : 400}"`) + ring(s ? 90 : 340, s ? 860 : 520, 900) + shoe(o.shoe, o.sx ?? 260, o.sy ?? (s ? 860 : 480), o.sw ?? 800, o.sr ?? 0) + (s ? under(o.sub) : o.sub ? abs(64, 0, mark(o.sub), `top:auto;bottom:80px;width:${o.subw ?? 420}px`, 'sub') : '') + (o.more ?? '') + (o.nofoot ? '' : foot(H === STORY ? 296 : 74)); },
  /** One part of the app, enlarged until it can be read on a phone. */
  zoom: (o, H) => { const s = H === STORY; const t = s ? 280 : 58; return logo(64, t) + h1(o.h, 64, t + 104, 950, o.size ?? 122).replace('data-fit', `data-fit data-max="${o.max ?? 400}"`) + under(o.sub) + holes(0, o.hy ?? (s ? 1700 : 1240), 1080) + crop(o.shot, o.cx ?? 64, o.cy ?? (s ? 900 : 700), o.cw ?? 952, o.rect, o.rot ?? -2) + (o.more ?? '') + (o.nofoot ? '' : foot(H === STORY ? 296 : 74)); },
  free: (o, H) => logo(64, H === STORY ? 280 : 58) + o.html(H) + (o.nofoot ? '' : foot(H === STORY ? 296 : 74)),
};
const li = (a, c) => a.map((t) => `<div style="padding:15px 0;border-top:2px solid rgba(0,0,0,.09);font:600 34px/1.2 Fig;${c}">${t}</div>`).join('');
const num = (n) => `<span class="big" style="color:var(--acc)">${n}</span>`;
const S = [
  // ---- the whole shop
  ['01-poori-dukaan', FEED, 'mor', 'lap', { h: 'Joote ki dukaan.\nPoora system *ek jagah.*', sub: 'Bill, stock, udhaar, karigar aur GST.', shot: 'w-counter' }],
  ['02-kolhapuri-se-mojdi', FEED, 'gold', 'shoe', { h: 'Kolhapuri ho ya mojdi. *Har size ka hisaab.*', shoe: 'gold', sx: 210, sy: 500, sw: 830, sub: 'Jodi, size, lot aur daam. Sab likha hua.', subw: 330 }],
  ['03-ek-app', FEED, 'cream', 'free', { html: () => h1('Ek app.\n*Poori dukaan.*', 64, 160, 950, 140) + under('Karigar, wholesale, shaadi orders, staff aur 42 reports bhi.') + crop('c-sold', 64, 560, 560, null, -2) + crop('c-approve', 520, 700, 500, null, 3) + crop('d-matrix', 64, 960, 640, [171, 242, 470, 190], -2) + crop('c-owe', 640, 1120, 390, null, 2) + crop('c-profit', 690, 530, 340, null, 2) }],
  ['04-copy-calculator', FEED, 'mitti', 'free', { nofoot: true, html: () => h1('Copy. Calculator.\nYaaddasht.\n*Ya ek screen?*', 64, 160, 960, 112) + `<div class="paper" style="left:-30px;top:620px;width:560px;height:640px;transform:rotate(-5deg);padding:64px 40px 0 90px">Sharma ji &nbsp; 1,450 ?<br>Kolhapuri 8 no. khatam<br>Salim ko 24 sole diye<br><s>Meena 2,000</s> de diya<br>GST ??<br>Godown: 9 no. dekhna<br>Priya chhutti budh ko</div>` + laptop('d-home', 420, 720, 700, 4) + pill('Kal tak', 90, 560, -5) + pill('Aaj se', 800, 640, 4) }],
  ['05-size-8-hai-kya', FEED, 'jamun', 'zoom', { h: '“Size 8 hai kya?”\n*Godown mat bhaago.*', sub: 'Dono dukaan aur godown, har size, ek hi screen par.', shot: 'd-matrix', rect: [171, 242, 470, 190], cy: 660, more: shoe('gold', 560, 900, 480, -8) }],
  // ---- the counter
  ['06-photo-size-bill', FEED, 'mor', 'free', { html: () => h1('Photo chhuo.\nSize chuno.\n*Bill ban gaya.*', 64, 160, 950, 132) + ring(180, 620, 760) + phone('p-counter', -20, 700, 400, -7) + phone('p-receipt', 700, 700, 400, 7) + phone('p-size', 330, 630, 430, 0) + pill('1', 60, 660) + pill('2', 512, 590) + pill('3', 960, 660) }],
  ['07-gst-khud', FEED, 'rani', 'free', { html: () => h1('GST 5% ya 18%?\n*Bill khud lagata hai.*', 64, 160, 960, 118) + under('Har jodi par sahi rate, ek hi bill mein.') + torn('c-receipt', 230, 500, 640, 4) + pill('18%', 90, 760, -8, 'font-size:60px;padding:22px 40px') + pill('5%', 850, 900, 7, 'font-size:60px;padding:22px 40px') }],
  ['08-jaise-bolte-ho', FEED, 'cream', 'zoom', { h: 'Jaise bolte ho,\n*waise dhoondo.*', sub: '“jutti kadhai” likho, wahi jutti saamne.', suby: 440, shot: 'd-search', rect: [100, 64, 640, 236], cy: 620, rot: -2, more: shoe('juti', 650, 730, 270, 14) }],
  ['09-cash-upi-udhaar', FEED, 'neel', 'free', { html: () => h1('Cash, UPI, card ya *udhaar.*', 64, 170, 460, 116) + ring(420, 260, 900) + crop('c-bill', 520, 130, 500, null, 3) + abs(64, 1090, 'Sab ek hi counter par. Thoda cash, thoda UPI bhi.', 'width:400px', 'sub') }],
  ['10-internet-gaya', FEED, 'mehendi', 'lap', { h: 'Internet gaya?\n*Bill nahi rukega.*', sub: 'Bill counter par bante rahte hain, net aane par chale jaate hain.', shot: 'd-pay', rot: -2 }],
  ['11-exchange', FEED, 'gold', 'shoe', { h: 'Size nahi aaya?\n*Aaram se badlo.*', shoe: 'braid', sx: 300, sy: 430, sw: 760, sub: 'Purana bill dhoondo, jodi wapas lo, credit note do.', subw: 330, more: card(64, 640, 380, '<div style="font:600 28px Fig;opacity:.65">Credit note</div><div style="font:800 76px/1.1 Brico">₹1,199</div><div style="font:500 27px Fig;margin-top:6px">Braided Kolhapuri, size 8</div>', 'transform:rotate(-5deg)') }],
  ['12-new-year-offer', FEED, 'rani', 'free', { html: () => h1('Offer yaad nahi rakhna.\n*Counter bata deta hai.*', 64, 160, 960, 112) + under('Festival, “2 par 1 free” ya seedha discount. Ek tap mein.') + shoe('pom', 260, 560, 800, 4) + crop('c-bill', 64, 560, 640, [6, 344, 388, 42], -4, 'border-radius:22px') }],
  // ---- control
  ['13-chhoot-pehle-phone', FEED, 'neel', 'free', { html: () => h1('₹400 ki chhoot?\n*Pehle aapke phone par.*', 64, 160, 960, 118) + ring(330, 520, 900) + crop('c-price', 50, 560, 470, null, -4) + phone('p-approve', 540, 520, 480, 5) + pill('Counter', 90, 1100, -4) + pill('Aapka phone', 700, 470, 5) }],
  ['14-haan-na-ya-apna-daam', FEED, 'mor', 'zoom', { h: 'Haan. Na.\n*Ya apna daam.*', sub: 'Staff poochhta hai, faisla aap karte ho. Kahin se bhi.', suby: 430, size: 140, shot: 'c-approve', cy: 580, cw: 900, cx: 90, rot: 2 }],
  ['15-galla-milao', FEED, 'gold', 'zoom', { h: 'Galla milao,\n*shaq nahi.*', size: 140, sub: 'Staff pehle note ginta hai. Farak uske baad dikhta hai.', shot: 'c-shift', cw: 680, cx: 200, cy: 600, rot: 3 }],
  ['16-secret-code', FEED, 'jamun', 'free', { html: () => h1('Tag par *LHSE* likha hai.\nMatlab sirf aap jaante ho.', 64, 160, 960, 108) + tag(190, 700, 700, -5) + sub('Sabse kam daam, aapke secret code mein.', 64, 1210, 800, 'font-size:38px') }],
  ['17-bill-cancel', FEED, 'mitti', 'lap', { h: 'Bill cancel?\n*Aapki haan ke bina nahi.*', sub: 'Har bill record mein rehta hai.', shot: 'w-bills' }],
  // ---- the owner
  ['18-aaj-kitna-bika', FEED, 'gold', 'zoom', { h: 'Aaj kitna bika?\n*Puchho mat, dekho.*', shot: 'c-sold', cy: 480, rot: -3, more: crop('c-profit', 90, 960, 460, null, 2) + crop('c-upi', 580, 960, 420, null, -2) }],
  ['19-dukaan-door', FEED, 'mor', 'phone', { h: 'Dukaan door.\n*Nazar paas.*', shot: 'p-home', sub: 'Aaj ki sale, munafa, udhaar aur jo kaam ruka hai.' }],
  ['20-munafa-dekho', FEED, 'mehendi', 'zoom', { h: 'Sale nahi,\n*munafa dekho.*', size: 146, sub: 'Har jodi ka munafa, uske apne lot ke daam se.', suby: 470, shot: 'c-profit', cy: 620, cw: 900, cx: 90, rot: 3 }],
  ['21-din-ek-page', FEED, 'cream', 'lap', { h: 'Shutter down.\n*Poora din ek page par.*', sub: 'Sale, cash, UPI, udhaar aur galle ka farak.', shot: 'w-day-end', rot: 2 }],
  ['22-42-reports', FEED, 'neel', 'free', { html: () => abs(50, 210, '42', 'font-size:560px;line-height:.75;color:var(--acc)', 'big') + h1('reports.\nKhud banti hain.', 64, 640, 700, 96) + laptop('w-reports', 330, 850, 860, -4) + sub('Excel mein bhi.', 700, 660, 340) }],
  ['23-kaunsa-din', FEED, 'rani', 'zoom', { h: 'Kaunsa din *sabse tez?*', size: 140, sub: 'Din, size, brand ya staff. Jaise chaho dekho.', shot: 'd-salesreport', rect: [800, 500, 486, 236], cw: 1000, cx: 40, cy: 560, rot: -3 }],
  // ---- stock
  ['24-kis-dukaan-mein', FEED, 'mor', 'lap', { h: 'Kis dukaan mein *kaunsa size?*', sub: 'Main shop, doosri shop, godown. Sab saath mein.', shot: 'w-matrix', rot: 0 }],
  ['25-size-toot-gaya', FEED, 'mitti', 'free', { nofoot: true, html: () => h1('Khatam hone se *pehle pata chale.*', 64, 160, 960, 122) + shoe('brown', 330, 620, 700, 0) + [['6', 1], ['7', 1], ['8', 1], ['9', 1], ['10', 0]].map(([n, ok], i) => `<div class="card" style="left:${64 + i * 194}px;top:480px;width:172px;height:172px;border-radius:40px;display:grid;place-items:center;font:800 92px Brico;${ok ? '' : 'background:transparent;border:6px dashed var(--acc);color:var(--acc);box-shadow:none'}">${n}</div>`).join('') + sub('Kya mangwana hai aur kitna, app khud suggest karta hai.', 64, 1080, 380) }],
  ['26-godown-se-nikla', FEED, 'gold', 'lap', { h: 'Godown se nikla.\n*Dukaan ne gina.*', sub: 'Beech raaste ka maal bhi dikhta hai.', shot: 'w-transfers', rot: -2 }],
  ['27-haath-ka-kaam', FEED, 'jamun', 'free', { html: () => h1('Haath ke bane joote.\n*Unka bhi barcode.*', 64, 160, 960, 118) + shoe('tassel', 40, 540, 700, 0) + tag(560, 760, 470, 8, '', 'c-tag-tassel') }],
  ['28-purana-maal', FEED, 'mehendi', 'lap', { h: 'Purana maal,\n*fansa hua paisa.*', sub: 'Kitne din se pada hai, dekho aur daam ghatao.', shot: 'w-clearance' }],
  ['29-ginti-phone-se', FEED, 'neel', 'free', { html: () => h1('Stock ki ginti,\n*phone ke camere se.*', 64, 160, 960, 120) + under('Tag dikhao, jodi gin gayi. Farak khud dikh jayega.') + tag(250, 740, 580, -3) + [['0 0', 170, 590, ''], ['1 0', 830, 590, 'scaleX(-1)'], ['0 1', 170, 1140, 'scaleY(-1)'], ['1 1', 830, 1140, 'scale(-1)']].map(([, x, y, t]) => abs(x, y, '', `width:90px;height:90px;border:12px solid var(--acc);border-right:0;border-bottom:0;border-radius:30px 0 0 0;transform:${t || 'none'}`)).join('') + abs(170, 1010, '', 'width:750px;height:8px;border-radius:9px;background:#ff3b30;box-shadow:0 0 34px 8px rgba(255,59,48,.7)') }],
  ['30-do-lot-do-daam', FEED, 'cream', 'free', { nofoot: true, html: () => h1('Jodi wahi.\n*Kharid alag.*', 64, 160, 960, 144) + shoe('gold', -60, 520, 620, 0) + shoe('gold', 500, 520, 620, 0) + card(80, 1080, 420, '<div style="font:600 30px Fig;opacity:.65">Lot 1, September</div><div style="font:800 62px Brico">₹1,800</div>') + card(580, 1080, 420, '<div style="font:600 30px Fig;opacity:.65">Lot 4, December</div><div style="font:800 62px Brico">₹1,950</div>') + sub('Munafa har lot ke apne daam se nikalta hai.', 64, 470, 900) }],
  ['31-excel-se-lao', FEED, 'gold', 'lap', { h: 'Stock Excel mein hai?\n*Wahin se le aao.*', sub: 'Ek-ek jodi dobara likhne ki zaroorat nahi.', shot: 'w-stock', rot: 2 }],
  // ---- customers
  ['32-customer-yaad-raha', FEED, 'rani', 'phone', { h: 'Size nahi tha.\n*Customer yaad raha.*', size: 92, shot: 'p-missed', sub: 'Maal aate hi pata chale, kisko batana hai.' }],
  ['33-nahi-hai-mat-bolo', FEED, 'mor', 'phone', { h: '“Nahi hai” mat bolo.\n*Note karo.*', size: 96, shot: 'p-note', sub: 'Jo baar-baar maanga gaya, agli baar mangwao.' }],
  ['34-udhaar-limit', FEED, 'mitti', 'zoom', { h: 'Udhaar do.\n*Limit ke andar.*', size: 140, sub: 'Kisne liya, kab liya, kitna baaki. Ek naam par sab.', shot: 'c-party', cw: 900, cx: 90, cy: 600, rot: 2 }],
  ['35-yaad-dilana', FEED, 'mehendi', 'zoom', { h: 'Yaad dilana,\n*bina jhijhak.*', size: 136, sub: 'Message taiyar milta hai. WhatsApp kholo, bhej do.', shot: 'c-remind', cw: 860, cx: 110, cy: 610, rot: -2 }],
  ['36-riya-ka-size', FEED, 'cream', 'free', { nofoot: true, html: () => h1('Papa ka 9.\nMummy ka 6.\n*Riya ka 4.*', 64, 160, 960, 146) + shoe('braid', 560, 560, 540, 0) + shoe('juti', 330, 800, 210, -10) + shoe('pom', 40, 800, 260, -4) + sub('Poore parivaar ka size yaad. Agli baar seedha sahi jodi.', 64, 640, 480) }],
  ['37-repair-ki-parchi', FEED, 'jamun', 'lap', { h: 'Repair aayi?\n*Parchi aur tareekh ke saath.*', sub: 'Kiski jodi, kahan hai, kab deni hai.', shot: 'w-repairs' }],
  ['38-catalog-link', FEED, 'gold', 'phone', { h: 'Dukaan ka\ncatalog.\n*Link bhejo,*\n*order lo.*', size: 96, shot: 'p-catalog', sub: 'Customer ghar se dekhe, size chune, order kare.' }],
  // ---- business
  ['39-dulha-dulhan', FEED, 'rani', 'zoom', { h: 'Dulha, dulhan, papa, bhai. *Ek order.*', size: 116, sub: 'Size, advance aur delivery ki date, ek parchi mein.', shot: 'c-order', cw: 880, cx: 100, cy: 580, rot: -2 }],
  ['40-shaadi-ki-date', FEED, 'mor', 'lap', { h: 'Shaadi ki date pakki.\n*Jodi bhi.*', sub: 'Booking se delivery tak, har order kahan pahuncha.', shot: 'w-orders', rot: -2 }],
  ['41-karigar', FEED, 'mitti', 'lap', { h: 'Karigar ko kya diya?\n*Sab likha hua hai.*', sub: 'Maal, jodi, majdoori aur advance.', shot: 'w-karigar' }],
  ['42-retail-wholesale', FEED, 'neel', 'lap', { h: 'Retail bhi.\n*Wholesale bhi.*', size: 140, sub: 'Set mein order, alag rate list, thoda-thoda dispatch.', shot: 'w-wholesale', rot: 2 }],
  ['43-gst-taiyar', FEED, 'cream', 'lap', { h: 'GST ka mahina?\n*CA ke liye file taiyar.*', sub: 'GSTR-1 aur GSTR-3B ka hisaab, seedha aapke bills se.', shot: 'w-gst3b' }],
  ['44-asli-munafa', FEED, 'mehendi', 'zoom', { h: 'Kiraya gaya. Salary gayi.\n*Bacha kya?*', size: 118, sub: 'Poora hisaab, aakhri line tak.', shot: 'd-pnl', rect: [171, 284, 578, 352], cw: 860, cx: 110, cy: 560, rot: -2 }],
  ['45-kisko-kab', FEED, 'jamun', 'lap', { h: 'Kisko dena hai?\n*Kab tak dena hai?*', sub: 'Har vendor ka bill, tareekh ke saath.', shot: 'w-payables', rot: -2 }],
  ['46-kisne-kitna-becha', FEED, 'gold', 'zoom', { h: 'Kisne kitna becha?\n*Sabko pata.*', size: 118, sub: 'Target aur incentive, dono saaf.', shot: 'd-targets', rect: [742, 250, 544, 228], cw: 900, cx: 90, cy: 600, rot: 2 }],
  ['47-haaziri', FEED, 'mor', 'lap', { h: 'Haaziri se *salary tak.*', size: 140, sub: 'Chhutti, late, advance aur incentive. Hisaab ek jagah.', shot: 'w-team' }],
  ['48-rang-aapke', FEED, 'cream', 'free', { html: () => h1('Dukaan aapki.\n*Rang bhi aapke.*', 64, 160, 960, 138) + [['p-home', -40, 640, -9], ['p-home-jamun', 230, 560, -3], ['p-home-neel', 500, 560, 3], ['p-home-mehendi', 770, 640, 9]].map(([s, x, y, r]) => phone(s, x, y, 350, r)).join('') }],
  ['49-staff-utna-hi', FEED, 'neel', 'free', { html: () => h1('Aap sab dekho.\n*Staff utna hi.*', 64, 160, 960, 138) + ring(100, 560, 880) + phone('p-counter', 90, 560, 440, -5) + phone('p-owner', 560, 560, 440, 5) + pill('Staff: bill banao', 80, 1160, -5) + pill('Owner: munafa bhi', 610, 1160, 5) }],
  ['50-demo-dekho', FEED, 'gold', 'shoe', { h: 'Apni dukaan ka\n*demo dekho.*', size: 144, shoe: 'tassel', sx: 340, sy: 540, sw: 700, nofoot: true, more: under('Joote ki dukaan ke liye bana software.') + abs(64, 1180, '<span class="cta">Message karo</span>') }],
  // ---- stories and reels covers
  ['51-story-dukaan-door', STORY, 'mor', 'phone', { h: 'Dukaan door.\n*Nazar paas.*', size: 140, shot: 'p-home', sub: 'Aaj ki sale, abhi ke abhi.' }],
  ['52-story-chhoot', STORY, 'neel', 'phone', { h: 'Chhoot maangi?\n*Aap haan karo.*', size: 130, shot: 'p-approve', sub: 'Counter se seedha aapke phone par.' }],
  ['53-story-jutti', STORY, 'rani', 'shoe', { h: 'Haath ka kaam.\n*Pakka hisaab.*', size: 134, shoe: 'juti', sx: 300, sy: 900, sw: 420, sr: 14, sub: 'Har jodi ka apna tag aur daam.', subw: 900 }],
  ['54-story-teen-tap', STORY, 'gold', 'phone', { h: 'Photo. Size. *Bill.*', size: 156, shot: 'p-receipt', sub: 'Naya staff bhi pehle din se bill banaye.' }],
  ['55-story-udhaar', STORY, 'mitti', 'phone', { h: 'Kiska kitna *baaki hai?*', size: 144, shot: 'p-parties', sub: 'Copy palatna band.' }],
  ['56-story-catalog', STORY, 'cream', 'phone', { h: 'Apni dukaan ka *online catalog.*', size: 126, shot: 'p-catalog', sub: 'Link bhejo, order lo.' }],
  ['57-story-shaadi', STORY, 'jamun', 'phone', { h: 'Poori baraat ke joote. *Ek order.*', size: 122, shot: 'p-order', sub: 'Naam, size, advance aur date.' }],
  ['58-story-kolhapuri', STORY, 'mehendi', 'shoe', { h: 'Kaunsa size *kahan rakha hai?*', size: 126, shoe: 'gold', sx: 130, sy: 960, sw: 880, sub: 'Dukaan, doosri dukaan, godown. Ek nazar mein.', subw: 900 }],
  ['59-story-size-aa-gaya', STORY, 'neel', 'phone', { h: '“Aapka size\n*aa gaya hai.”*', size: 134, shot: 'p-missed', sub: 'Jisko mana kiya tha, usko batao.' }],
  ['60-story-demo', STORY, 'gold', 'shoe', { h: 'Joote ki dukaan?\n*Yeh aapke liye hai.*', size: 124, shoe: 'pom', sx: 120, sy: 960, sw: 860, nofoot: true, more: abs(64, 760, '<span class="cta">Demo ke liye message karo</span>') }],
  // ---- one carousel, five squares, swiped as one strip
  ...[0, 1, 2, 3, 4].map((i) => [`carousel-${i + 1}`, SQ, 'mor', 'free', { nofoot: i === 0 || i === 4, html: () => `<div style="position:absolute;left:${-i * 1080}px;top:0;width:5400px;height:1080px">` + holes(0, 1010, 5400) + [900, 1990, 3080, 4180].map((x) => ring(x - 150, 380, 640)).join('') + '</div>' + [
    () => h1('Ek jodi ka safar.\n*Karigar se customer tak.*', 64, 180, 900, 112) + shoe('gold', 330, 500, 560, 0) + abs(64, 880, '<span class="cta">Swipe karo</span>'),
    () => h1('Maal aaya.\n*Tag laga.*', 64, 180, 900, 118) + tag(330, 600, 560, -4),
    () => h1('Customer ne *size maanga.*', 64, 180, 900, 118) + crop('d-matrix', 64, 500, 952, [171, 242, 470, 190], -2),
    () => h1('Teen tap. *Bill taiyar.*', 64, 180, 480, 118) + phone('p-receipt', 580, 130, 420, 4),
    () => h1('Aur munafa? *Aapke phone par.*', 64, 180, 940, 112) + crop('c-profit', 64, 470, 640, null, -3) + shoe('gold', 600, 520, 460, 0) + abs(64, 850, '<span class="cta">Demo dekho</span>'),
  ][i]() }]),
];
window.STILLS = S.map(([id, H, theme]) => ({ id, H, theme }));
window.draw = async (id) => { const [, H, theme, layout, o] = S.find((x) => x[0] === id); const st = document.getElementById('stage'); st.className = theme; st.style.height = `${H}px`; st.innerHTML = '<div class="bg"></div>' + L[layout](o, H) + '<div class="grain"></div>'; await document.fonts.ready; await Promise.all([...st.querySelectorAll('img')].map((i) => i.decode().catch(() => { throw new Error('missing ' + i.src); }))); fit(st); };

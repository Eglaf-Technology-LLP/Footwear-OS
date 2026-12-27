/**
 * Fills the demo with three months of a made-up shop, through the app's own actions, for marketing screens.
 * Writes marketing/source/shop.json (the browser storage). Never touches Supabase.
 *   npx vitest run --config marketing/source/seed.config.ts
 */
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { it, vi } from 'vitest';

const mem = new Map<string, string>();
let quiet = true; // storage is written once at the end, or every bill would write megabytes
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { if (!quiet) mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); }, clear: () => mem.clear(), key: () => null, length: 0 };
mem.set('fos-mode', 'demo'); // never the live shop
vi.stubGlobal('localStorage', storage);
vi.stubGlobal('window', { localStorage: storage, addEventListener: () => undefined, location: { hash: '' } });

let seed = 20261228;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const R = (n: number) => Math.round(n * 100);
const at = (day: string, h: number, m: number) => vi.setSystemTime(new Date(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}+05:30`));
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

type Row = [no: string, name: string, cat: string, style: string, occasion: string, hex: string, accent: string, colour: string, cost: number, price: number, mrp: number, sizes: string, vendor: string, terms: string, weight: number, brand?: string];
const G = '6 7 8 9 10', L = '4 5 6 7 8', K = '10C 11C 12C 13C 1';
const ROWS: Row[] = [
  ['KP-407', 'Gold-work Kolhapuri', 'kolhapuri', 'kolhapuri', 'wedding', '#b45309', '#fbbf24', 'Tan gold', 1800, 3200, 3200, G, 'kolh', 'kolapuri chappal shaadi golden sunehri', 4],
  ['JT-305', 'Phulkari juti', 'juti', 'juti', 'festive', '#c2410c', '#fef08a', 'Multicolour', 600, 1299, 1299, L, 'raj', 'jutti phulkari punjabi ladies embroidery kadhai', 9],
  ['KP-401', 'Kolhapuri chappal', 'kolhapuri', 'kolhapuri', 'daily', '#a16207', '#fbbf24', 'Brown', 520, 1099, 1199, G, 'kolh', 'kolapuri chappal leather brown bhura', 10],
  ['KP-411', 'Pom-pom Kolhapuri', 'kolhapuri', 'kolhapuri', 'festive', '#b91c1c', '#fef3c7', 'Red', 610, 1249, 1349, L, 'kolh', 'kolapuri ladies laal red pompom', 7],
  ['KP-402', 'Braided Kolhapuri', 'kolhapuri', 'kolhapuri', 'daily', '#7f1d1d', '#fde68a', 'Maroon', 560, 1199, 1299, G, 'kolh', 'kolapuri chappal maroon braided', 7],
  ['KP-409', 'Tassel Kolhapuri', 'kolhapuri', 'kolhapuri', 'festive', '#6b2130', '#f59e0b', 'Wine', 760, 1599, 1699, G, 'kolh', 'kolapuri chappal tassel latkan festive', 5],
  ['WM-101', 'Velvet wedding mojdi', 'mojdi', 'mojdi', 'wedding', '#7f1d1d', '#f59e0b', 'Maroon', 1800, 3200, 3200, G, 'salim', 'mojari jutti shaadi dulha maroon velvet', 5],
  ['WM-102', 'Zari groom mojdi', 'mojdi', 'mojdi', 'wedding', '#b45309', '#fde68a', 'Golden', 2450, 4500, 4500, '7 8 9 10', 'raj', 'mojari sherwani dulha golden sunehri zari', 3],
  ['WM-108', 'Royal blue sherwani mojdi', 'mojdi', 'mojdi', 'wedding', '#1e3a8a', '#fcd34d', 'Royal blue', 1650, 2950, 2950, G, 'salim', 'mojari shaadi neela blue sherwani', 3],
  ['RM-201', 'Regular leather mojdi', 'mojdi', 'mojdi', 'daily', '#92400e', '#d6d3d1', 'Tan', 440, 899, 999, '6 7 8 9 10 11', 'mohan', 'mojari jutti daily leather tan bhura', 9],
  ['RM-204', 'Black leather mojdi', 'mojdi', 'mojdi', 'daily', '#1f2937', '#cbd5e1', 'Black', 470, 949, 1049, G, 'mohan', 'mojari kaali kala black leather', 7],
  ['JT-301', 'Punjabi juti, mirror work', 'juti', 'juti', 'festive', '#be185d', '#e0f2fe', 'Pink', 600, 1299, 1299, L, 'raj', 'jutti punjabi ladies pink gulabi mirror', 9],
  ['JT-309', 'Bridal juti, pearl work', 'juti', 'juti', 'wedding', '#9f1239', '#fff7ed', 'Bridal red', 1250, 2499, 2499, L, 'raj', 'jutti dulhan bridal red laal moti pearl', 4],
  ['JT-312', 'Everyday cotton juti', 'juti', 'juti', 'daily', '#0f766e', '#ccfbf1', 'Teal', 310, 699, 749, L, 'raj', 'jutti cotton daily teal green hari', 8],
  ['SD-501', 'Daily wear sandal', 'sandal', 'sandal', 'daily', '#1f2937', '#9ca3af', 'Black', 300, 649, 699, G, 'city', 'sandle black kala office', 11],
  ['SD-507', 'Comfort sandal', 'sandal', 'sandal', 'daily', '#57534e', '#e7e5e4', 'Grey', 390, 799, 899, G, 'city', 'sandle grey comfort walking', 7],
  ['SD-512', 'Ladies block-heel sandal', 'sandal', 'sandal', 'festive', '#9d174d', '#fbcfe8', 'Wine', 520, 1149, 1299, L, 'city', 'heel sandal ladies party wine', 6],
  ['KD-601', 'Kids embroidered juti', 'kids', 'kids', 'festive', '#dc2626', '#fde047', 'Red', 250, 599, 599, K, 'raj', 'bacche children jutti red laal', 7],
  ['KD-604', 'Kids ethnic mojdi', 'kids', 'kids', 'festive', '#1d4ed8', '#fde68a', 'Blue', 280, 649, 699, K, 'raj', 'bacche children mojari blue neela', 5],
  ['AC-901', 'Polish and brush kit', 'accessory', 'accessory', 'daily', '#334155', '#f8fafc', '', 110, 249, 249, 'Free', 'city', 'polish brush care kit', 5],
];
const VENDORS: Record<string, [string, string, string]> = {
  salim: ['Karigar Salim (Jaipur)', 'karigar', '08'], mohan: ['Karigar Mohan (Agra)', 'karigar', '09'], raj: ['Rajasthan Crafts', 'vendor', '08'],
  kolh: ['Kolhapur Leather Co-op', 'vendor', '27'], city: ['City Distributors', 'vendor', '27'],
};
const PEOPLE = 'Sunita Verma,Amit Joshi,Neha Kulkarni,Rohit Deshmukh,Farida Shaikh,Gurpreet Kaur,Anil Pawar,Meena Shah,Vikram Rathod,Pooja Nair,Suresh Patil,Kavita Iyer,Manish Agarwal,Rekha Jadhav,Arif Khan,Deepa Menon,Sanjay Gupta,Lata Bhosale,Harish Rao,Shabnam Ansari,Nitin More,Asha Thakur,Prakash Jain,Swati Kale,Yusuf Pathan,Geeta Chavan,Mohit Saxena,Ritu Malhotra,Dinesh Solanki,Jyoti Naik'.split(',');

it('makes the shop', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const START = '2026-09-28', TODAY = '2026-12-28';
  at('2026-09-20', 9, 30);
  const { useData, useCounter, useApprovals } = await import('../../src/data/store');
  const { computeBill } = await import('../../src/domain/bill');
  const { resetModuleStores } = await import('../../src/data/moduleStore');
  const team = await import('../../src/data/teamStore');
  const { useWholesale } = await import('../../src/data/wholesaleStore');
  const { packTyped, EMPTY_PACKING } = await import('../../src/data/wholesale');
  const orders = await import('../../src/data/ordersStore');
  const kar = await import('../../src/data/karigarStore');
  const online = await import('../../src/data/onlineStore');
  const { useTransfers } = await import('../../src/data/transfersStore');
  const pay = await import('../../src/data/payablesStore');
  const { useOffers } = await import('../../src/data/offerStore');
  const care = await import('../../src/data/care');
  const { saveQuote, addNote } = await import('../../src/data/sellingStore');
  const { goodUntil } = await import('../../src/data/quotes');
  const { saveEntry } = await import('../../src/data/accounts');
  const { useReorder } = await import('../../src/data/reorderStore');
  const { recordConsent } = await import('../../src/data/customersStore');
  const { stockByBatch, findOpenShift } = await import('../../src/data/selectors');
  const { expectedCash } = await import('../../src/domain/shift');
  const { shiftFigures } = await import('../../src/data/selectors');
  const d = () => useData.getState();
  const skipped = new Map<string, number>();
  const soft = <T,>(what: string, f: () => T): T | undefined => { try { return f(); } catch (e) { const k = `${what}: ${(e as Error).message}`; skipped.set(k, (skipped.get(k) ?? 0) + 1); return undefined; } };

  const { gstinProblem } = (await import('../../src/domain/gstin')) as unknown as Record<string, (x: string) => string | null>;
  void gstinProblem;
  // The sample PAN of every textbook, with the right last letter so the GST page has nothing to correct.
  const gstinOf = (body: string) => { const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; let sum = 0; [...body].forEach((c, i) => { const p = A.indexOf(c) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }); return body + A[(36 - (sum % 36)) % 36]; };
  d().resetDemo(); resetModuleStores();
  useData.setState((s) => ({
    settings: { ...s.settings, businessName: 'Kadam Chaal Footwear', address: 'Shop 12, Main Bazaar, Pune', upiVpa: 'kadamchaal@sample', gstin: gstinOf('27ABCDE1234F1Z'), live: true, hidePins: true },
    staff: [
      { id: 'st-owner', name: 'Rakesh', role: 'owner', pin: '1111', maxDiscountPercent: 15, color: '#4f46e5' },
      { id: 'st-manager', name: 'Imran', role: 'manager', pin: '2222', maxDiscountPercent: 15, color: '#0891b2' },
      { id: 'st-priya', name: 'Priya', role: 'salesperson', pin: '3333', maxDiscountPercent: 10, color: '#db2777' },
      { id: 'st-arjun', name: 'Arjun', role: 'salesperson', pin: '4444', maxDiscountPercent: 8, color: '#ea580c' },
      { id: 'st-kavita', name: 'Kavita', role: 'cashier', pin: '5555', maxDiscountPercent: 5, color: '#16a34a' },
    ],
    designs: [], variants: [], batches: [], movements: [], purchases: [], parties: [], audit: [],
  }));

  // Parties
  const v: Record<string, string> = {};
  let phone = 9811100100;
  for (const [k, [name, kind, stateCode]] of Object.entries(VENDORS)) v[k] = d().saveParty({ kind: kind as 'vendor', name, stateCode, mobile: String(++phone), creditDays: 90 }, 'st-owner').id;
  const cust = PEOPLE.map((name, i) => d().saveParty({ kind: 'customer', name, mobile: String(9811100201 + i), sizes: { [name.split(' ')[0]!]: pick(i % 2 ? ['8', '9', '10'] : ['5', '6', '7']) }, ...(i < 9 ? { creditLimit: R(15000), creditDays: 30 } : {}), birthday: `19${int(70, 99)}-${i % 4 === 0 ? '12' : `0${int(1, 9)}`}-${int(10, 28)}` }, 'st-owner'));
  cust.forEach((c, i) => { if (i % 4 !== 3) recordConsent(c.id, true, 'st-owner'); });
  const broker = d().saveParty({ kind: 'broker', name: 'Mahesh Dalal', mobile: '9811100005' }, 'st-owner');
  const shops = ([['Royal Shoe House, Nashik', '27', 'A'], ['Surat Footwear Mart', '24', 'B'], ['Laxmi Chappal Center, Satara', '27', 'A'], ['New Bombay Shoes, Thane', '27', 'B']] as const)
    .map(([name, stateCode, priceList], i) => d().saveParty({ kind: 'retailer', name, stateCode, priceList, mobile: String(9811100301 + i), creditLimit: R(400000), creditDays: 30 }, 'st-owner'));

  // Catalogue and deliveries. PHOTOS: photos/<design no>-app.webp, when there is one.
  for (const r of [...ROWS].reverse()) {
    const f = `marketing/source/photos/${r[0]}-app.webp`;
    d().saveDesign({ id: `d-${r[0]}`, designNo: r[0], name: r[1], category: r[2], style: r[3] as 'juti', occasion: r[4], colourHex: r[5], accentHex: r[6], taxClass: r[2] === 'accessory' ? 'accessory_18' : 'footwear', hsn: r[2] === 'accessory' ? '3405' : r[2] === 'sandal' ? '6402' : r[2] === 'juti' ? '6405' : '6403', searchTerms: r[13],
      ...(existsSync(f) ? { photos: [`data:image/webp;base64,${readFileSync(f).toString('base64')}`] } : {}) }, 'st-owner');
  }
  const deliver = (day: string, factor: number, only?: (r: Row) => boolean) => {
    for (const [k, id] of Object.entries(v)) {
      const rows = ROWS.filter((r) => r[12] === k && (!only || only(r)));
      if (!rows.length) continue;
      at(day, 11, int(0, 50));
      d().receivePurchase({ kind: 'purchase', vendorId: id, vendorBillNo: `${k.slice(0, 2).toUpperCase()}-${int(200, 980)}`, receivedOn: day, freight: R(int(4, 12) * 50), packing: R(150), otherCharges: 0, gst: R(Math.round(rows.reduce((a, r) => a + r[8] * r[11].split(' ').length * r[14] * factor, 0) * 0.05)),
        lines: rows.flatMap((r) => r[11].split(' ').map((size, i, a) => ({ designId: `d-${r[0]}`, size, colour: r[7], qty: Math.max(2, Math.round(r[14] * factor * (size === 'Free' ? 4 : i === 0 || i === a.length - 1 ? 0.7 : 1.25))), unitCost: R(r[8]), listPrice: R(r[9]), mrp: R(r[10]), floorPrice: R(Math.round((r[9] * 0.84) / 10) * 10) }))) }, 'st-manager');
    }
  };
  deliver('2026-09-21', 1.7);
  d().saveSettings({ locationId: 'loc-station' }, 'st-owner'); deliver('2026-09-22', 0.5);
  d().saveSettings({ locationId: 'loc-godown' }, 'st-owner'); deliver('2026-09-23', 1.05);
  d().saveSettings({ locationId: 'loc-main' }, 'st-owner');
  // A few colours nobody wanted: for "clear old stock".
  // Staff
  team.saveRules({ ...team.useTeam.getState().rules, incentiveBps: 100, perPair: R(5), oldLotPerPair: R(20), latesPerHalfDay: 3 }, 'st-owner');
  const pays: [string, number][] = [['st-manager', 24000], ['st-priya', 15000], ['st-arjun', 14000], ['st-kavita', 13500]];
  for (const [id, m] of pays) team.saveTerms({ staffId: id, monthly: R(m), fromMonth: '2026-09', joinedOn: '2026-09-01' }, 'st-owner');
  for (const m of ['2026-10', '2026-11', '2026-12']) { team.saveTarget('st-priya', m, R(300000), 'st-owner'); team.saveTarget('st-arjun', m, R(250000), 'st-owner'); }
  for (const r of ROWS.filter((x) => x[2] !== 'accessory')) {
    useWholesale.getState().setRate(`d-${r[0]}`, 'A', R(Math.round((r[9] * 0.74) / 5) * 5), 'st-owner');
    useWholesale.getState().setRate(`d-${r[0]}`, 'B', R(Math.round((r[9] * 0.77) / 5) * 5), 'st-owner');
  }

  const weights = ROWS.flatMap((r) => Array.from({ length: r[14] }, () => r));
  const designOf = new Map(d().designs.map((x) => [x.id, x]));
  let stock = new Map<string, number>(); let lots = new Map<string, string[]>();
  const refresh = () => { stock = new Map(stockByBatch(d().movements, 'loc-main')); lots = new Map(); for (const b of d().batches) lots.set(b.variantId, [...(lots.get(b.variantId) ?? []), b.id]); };
  const sell = (staffId: string, by: string, rows: Row[], o: { customer?: (typeof cust)[number]; mode?: string; cut?: boolean } = {}) => {
    const lines: { b: string; v: string; price: number; qty: number }[] = [];
    for (const r of rows) {
      const opts = d().variants.filter((x) => x.designId === `d-${r[0]}` && (lots.get(x.id) ?? []).some((b) => (stock.get(b) ?? 0) > 1));
      if (!opts.length) continue;
      const x = opts[Math.min(opts.length - 1, Math.floor(((rnd() + rnd()) / 2) * opts.length))]!;
      const b = lots.get(x.id)!.find((id) => (stock.get(id) ?? 0) > 1)!;
      if (lines.some((l) => l.b === b)) continue;
      lines.push({ b, v: x.id, qty: 1, price: o.cut && x.listPrice > R(800) ? Math.round((x.listPrice * 0.95) / 1000) * 1000 : x.listPrice });
    }
    if (!lines.length) return;
    const s = d();
    const c = computeBill(lines.map((l, i) => { const b = s.batches.find((q) => q.id === l.b)!; const vv = s.variants.find((q) => q.id === l.v)!; return { key: String(i), qty: 1, listPrice: vv.listPrice, unitPrice: l.price, floorPrice: b.floorPrice, landedCost: b.landedCost, taxRule: s.settings.taxClasses[designOf.get(vv.designId)!.taxClass]! }; }), { billDiscount: 0, mode: 'inclusive', interState: false, composition: false });
    const mode = o.mode ?? pick(['cash', 'cash', 'upi', 'upi', 'upi', 'card']);
    const payments = mode === 'split' && c.total > R(1500) ? [{ mode: 'cash' as const, amount: R(1000) }, { mode: 'upi' as const, amount: c.total - R(1000) }] : [{ mode: (mode === 'split' ? 'upi' : mode) as 'cash', amount: c.total }];
    const bill = s.saveBill({ shiftId: findOpenShift(s.shifts)!.id, createdBy: by, priceMode: 'inclusive', docType: c.docType, channel: 'retail',
      lines: c.lines.map((x, i) => { const l = lines[i]!; const b = s.batches.find((q) => q.id === l.b)!; return { variantId: l.v, batchId: l.b, qty: 1, listPrice: x.listPrice, unitPrice: l.price, mrp: b.mrp, landedCost: b.landedCost, floorPrice: b.floorPrice, billDiscountShare: 0, rate: x.rate, taxable: x.taxable, tax: x.tax, gross: x.gross, salespersonId: staffId }; }),
      listTotal: c.listTotal, lineDiscount: c.lineDiscount, billDiscount: 0, taxable: c.taxable, tax: c.tax, cgst: c.cgst, sgst: c.sgst, igst: c.igst, byRate: c.byRate, roundOff: c.roundOff, total: c.total, profit: c.profit, payments,
      ...(o.customer ? { customerId: o.customer.id, customerMobile: o.customer.mobile! } : {}) });
    for (const l of lines) stock.set(l.b, stock.get(l.b)! - 1);
    return bill;
  };
  const clock = (kind: 'in' | 'out', id: string) => { useCounter.setState({ activeStaffId: id }); soft('punch', () => team.punch(kind, id, new Date())); };
  const place = (id: string) => { d().saveSettings({ locationId: id }, 'st-owner'); };
  const wholesale = (day: string, party: (typeof shops)[number], nos: string[], pairs: number, due: string, send: 'all' | 'part' | 'none', paid = 0) => soft('wholesale', () => {
    at(day, 12, int(0, 59));
    const w = useWholesale.getState();
    const list = party.priceList as 'A' | 'B';
    const lines = nos.flatMap((no) => d().variants.filter((x) => x.designId === `d-${no}`).slice(0, 5).map((x) => ({ variantId: x.id, qty: pairs, rate: w.lists[x.designId]?.[list]?.rate ?? Math.round(x.listPrice * 0.75) })));
    const so = w.createOrder({ partyId: party.id, dueOn: due, note: '', brokerId: party === shops[0] ? broker.id : '', brokerBps: party === shops[0] ? 200 : 0, lines }, 'st-owner');
    if (send === 'none') return;
    let p = EMPTY_PACKING;
    for (const l of lines.slice(0, send === 'all' ? undefined : Math.ceil(lines.length / 2))) p = packTyped(p, 0, l.variantId, l.qty, d().batches);
    useWholesale.getState().setPacking(so.id, p);
    useWholesale.getState().dispatch({ orderId: so.id, place: 'loc-godown', cash: 0, upi: R(paid), upiRef: '', transport: { freight: 0, freightBy: 'party' } } as never, 'st-owner');
  });

  // ------------------------------------------------------------------------------------ day by day
  const days: string[] = []; for (let x = START; x <= TODAY; x = plus(x, 1)) days.push(x);
  for (const day of days) {
    const last = day === TODAY; const wd = new Date(`${day}T12:00:00+05:30`).getDay();
    if (wd === 2 && !last) continue; // weekly off: Tuesday
    if (day === '2026-10-24' || day === '2026-12-05') deliver(day, day === '2026-12-05' ? 1.35 : 1.5, day === '2026-12-05' ? (r) => !['WM-108', 'SD-507'].includes(r[0]) : undefined);
    refresh();
    at(day, 10, int(12, 24)); useCounter.setState({ activeStaffId: 'st-kavita' }); d().openShift('st-kavita', R(3000));
    for (const [id] of pays) { if (!last && rnd() < 0.05) continue; at(day, 10, rnd() < 0.12 ? int(44, 58) : int(18, 38)); clock('in', id); }
    const festive = day >= '2026-10-30' && day <= '2026-11-08' ? 1.6 : day >= '2026-12-01' ? 1.55 : 1;
    const n = last ? 26 : Math.round((wd === 0 || wd === 6 ? 13 : 8) * festive * (0.8 + rnd() * 0.4));
    const times = Array.from({ length: n }, () => int(0, last ? 495 : 600)).sort((a, b) => a - b);
    for (const t of times) {
      at(day, 11 + Math.floor(t / 60), t % 60);
      const who = pick(['st-priya', 'st-priya', 'st-priya', 'st-arjun', 'st-arjun', 'st-manager']);
      const k = rnd(); const rows = Array.from({ length: k < 0.62 ? 1 : k < 0.9 ? 2 : 3 }, () => pick(weights));
      const customer = rnd() < 0.42 ? pick(cust) : undefined;
      const credit = customer?.creditLimit && rnd() < 0.3;
      soft('sale', () => sell(who, pick(['st-kavita', 'st-kavita', who]), rows, { ...(customer ? { customer } : {}), ...(credit ? { mode: 'credit' } : rnd() < 0.08 ? { mode: 'split' } : {}), cut: rnd() < 0.18 }));
    }
    // Udhaar comes back
    if (rnd() < 0.45) { at(day, 18, int(0, 59)); const c = pick(cust.slice(0, 9)); const owed = d().bills.filter((b) => b.customerId === c.id && b.billedAt < `${plus(day, -20)}`).flatMap((b) => b.payments).filter((p) => p.mode === 'credit').reduce((a, p) => a + p.amount, 0) - d().vouchers.filter((x) => x.kind === 'receipt').flatMap((x) => x.lines).filter((l) => l.partyId === c.id).reduce((a, l) => a - l.amount, 0);
      if (owed > 0) d().recordMoney({ direction: 'in', mode: pick(['cash', 'upi']), amount: Math.min(owed, R(int(2, 6) * 500)), account: 'debtors', partyId: c.id, text: `Received from ${c.name}`, staffId: 'st-manager' }); }
    if (!last && rnd() < 0.12) soft('return', () => { at(day, 17, 20); const b = d().bills.find((x) => x.channel === 'retail' && x.billedAt.slice(0, 10) >= plus(day, -5) && x.lines.length === 1 && x.payments[0]!.mode !== 'credit' && !d().salesReturns.some((q) => q.billId === x.id)); if (b) d().saveReturn({ billId: b.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Size did not fit', settle: 'credit_note', staffId: 'st-manager' }); });
    if (rnd() < 0.8) { at(day, 16, 5); d().addCashMovement('out', R(int(4, 12) * 10), 'Tea and water', 'st-kavita'); }
    const m = day.slice(5);
    if (/-05$/.test(day) || (wd === 3 && /-0[67]$/.test(day))) soft('rent', () => { at(day, 13, 0); saveEntry({ kind: 'rent', mode: 'bank', amount: R(28000), note: 'Main Bazaar shop' }, 'st-owner'); saveEntry({ kind: 'electricity', mode: 'bank', amount: R(int(38, 52) * 100), note: '' }, 'st-owner'); });
    if (['2026-11-01', '2026-12-02'].includes(day)) for (const [id] of pays) soft('salary', () => team.runSalary({ staffId: id, month: plus(day, -5).slice(0, 7), bonus: day < '2026-11-15' ? R(1500) : 0, bonusNote: day < '2026-11-15' ? 'Diwali bonus' : '', advanceCut: 0, from: 'upi' }, 'st-owner', day));
    if (['2026-10-19', '2026-11-12', '2026-11-28', '2026-12-17'].includes(day)) for (const [k, a] of [['salim', 60000], ['raj', 120000], ['city', 60000], ['kolh', 95000], ['mohan', 35000]] as const) soft('pay vendor', () => pay.payVendor({ partyId: v[k]!, amount: R(a), pay: { how: 'upi' } as never, asAdvance: false, staffId: 'st-owner' }));
    if (m === '10-14') wholesale(day, shops[0]!, ['RM-201', 'SD-501'], 6, plus(day, 7), 'all', 20000);
    if (m === '11-14') wholesale(day, shops[1]!, ['JT-301', 'KP-401'], 5, plus(day, 10), 'all', 30000);
    if (m === '11-26') wholesale(day, shops[2]!, ['RM-204', 'KP-402'], 4, plus(day, 8), 'all');
    if (m === '12-12') wholesale(day, shops[0]!, ['JT-312', 'SD-501'], 4, plus(day, 20), 'part', 10000);
    if (m === '12-26') wholesale(day, shops[3]!, ['KP-401', 'JT-305'], 4, plus(day, 9), 'none');
    if (last) break;
    for (const [id] of pays) { at(day, 21, int(5, 25)); clock('out', id); }
    at(day, 21, 30);
    const open = findOpenShift(d().shifts)!;
    let left = expectedCash(shiftFigures(open, d().bills, d().cashMovements, d().salesReturns)) + (rnd() < 0.1 ? -R(20) : 0);
    left = Math.max(0, left); const notes: Record<number, number> = {};
    for (const x of [50000, 20000, 10000, 5000, 2000, 1000]) { notes[x] = Math.floor(left / x); left -= notes[x]! * x; }
    d().closeShift('st-kavita', notes, left);
    useData.setState((s) => ({ bills: s.bills.map((b) => ({ ...b, synced: true })), audit: s.audit.slice(0, 120) }));
  }

  // ------------------------------------------------------------------------- what waits today
  const T = TODAY;
  kar.addUsualMaterials('st-owner');
  const mat = (n: string) => kar.useKarigar.getState().materials.find((x) => x.name === n)!.id;
  at('2026-12-02', 12, 0);
  soft('material', () => kar.buyMaterial({ lines: [{ materialId: mat('Velvet'), qty: 40_000, cost: R(14000) }, { materialId: mat('Sole'), qty: 90_000, cost: R(9900) }, { materialId: mat('Leather'), qty: 120_000, cost: R(16800) }, { materialId: mat('Beads'), qty: 1_500_000, cost: R(3000) }], payment: { how: 'upi' } as never, vendorId: v.city!, billNo: 'CT-771', gst: 0, staffId: 'st-owner' }));
  at('2026-12-15', 12, 10);
  const j1 = soft('job', () => kar.giveJob({ karigarId: v.salim!, dueOn: '2026-12-30', material: [{ materialId: mat('Velvet'), qty: 9_000 }, { materialId: mat('Sole'), qty: 24_000 }], advance: R(4000), pay: { how: 'upi' } as never, staffId: 'st-manager', lines: ['7', '8', '9'].map((size) => ({ designId: 'd-WM-101', colour: 'Maroon', size, qty: 8, rate: R(650) })) }));
  at('2026-12-19', 12, 40);
  soft('job', () => kar.giveJob({ karigarId: v.mohan!, dueOn: '2027-01-04', material: [{ materialId: mat('Leather'), qty: 36_000 }, { materialId: mat('Sole'), qty: 30_000 }], advance: R(2500), pay: { how: 'upi' } as never, staffId: 'st-manager', lines: ['7', '8', '9'].map((size) => ({ designId: 'd-RM-201', colour: 'Tan', size, qty: 10, rate: R(180) })) }));
  at('2026-12-24', 16, 40);
  if (j1) soft('job back', () => kar.receiveJob({ jobId: j1.id, lines: [{ lineId: j1.lines[0]!.id, good: 8, rejected: 0 }], material: [], prices: { list: R(3200), mrp: R(3200), floor: R(2690) }, chargeRejected: false, cutAdvance: R(1000) }, 'st-manager'));

  const wed = (day: string, name: string, i: number, fn: string, ready: string, items: [string, string, string, string, number, string?][], adv: number) => { at(day, 15, int(5, 50)); return soft('wedding', () => orders.bookOrder({ customer: { mobile: String(9811100401 + i), name }, occasion: 'Wedding', functionDate: fn, readyBy: ready, note: '', items: items.map(([person, size, designId, colour, price, details]) => ({ person, size, designId, colour, details: details ?? '', price: R(price) })), advance: R(adv), pay: { how: 'upi' } as never, staffId: 'st-priya' })); };
  const w0 = wed('2026-11-24', 'Pallavi Desai', 5, '2026-12-14', '2026-12-10', [['Dulha', '9', 'd-WM-101', 'Maroon', 3200], ['Dulhan', '6', 'd-JT-309', 'Bridal red', 2499]], 2500);
  if (w0) { at('2026-12-08', 13, 0); soft('wedding ready', () => orders.receiveOrderPairs({ orderId: w0.id, vendorId: v.salim!, costs: Object.fromEntries(w0.items.map((i) => [i.id, R(1500)])), gst: 0, staffId: 'st-manager' })); at('2026-12-11', 18, 0); soft('wedding given', () => orders.deliverOrder({ orderId: w0.id, extra: 0, payments: [{ mode: 'upi', amount: R(3200 + 2499 - 2500) }], staffId: 'st-priya' })); }
  const w1 = wed('2026-12-08', 'Aarti Salunkhe', 3, '2027-01-03', '2026-12-31', [['Dulha', '8', 'd-WM-102', 'Golden', 4500], ['Bhai', '9', 'd-WM-108', 'Royal blue', 2950]], 4000);
  if (w1) { at('2026-12-26', 13, 0); soft('wedding ready', () => orders.receiveOrderPairs({ orderId: w1.id, vendorId: v.salim!, costs: Object.fromEntries(w1.items.map((i) => [i.id, R(1700)])), gst: 0, staffId: 'st-manager' })); }
  const w2 = wed('2026-12-12', 'Farhan Qureshi', 4, '2027-01-10', '2027-01-06', [['Dulha', '9', 'd-WM-101', 'Maroon', 3200], ['Abbu', '8', 'd-RM-204', 'Black', 949], ['Ammi', '6', 'd-JT-309', 'Bridal red', 2499]], 3000);
  if (w2) { at('2026-12-14', 13, 0); soft('wedding job', () => orders.sendToKarigar({ orderId: w2.id, karigarId: v.salim!, dueOn: '2027-01-04', rates: Object.fromEntries(w2.items.map((i) => [i.id, R(600)])), advance: 0, pay: { how: 'upi' } as never, staffId: 'st-manager' })); }
  wed('2026-12-12', 'Suhani Kapoor', 0, '2027-01-16', '2027-01-10', [['Dulha', '9', 'd-WM-102', 'Golden', 4500, 'Match with cream sherwani'], ['Dulhan', '5', 'd-JT-309', 'Bridal red', 2499, 'Extra pearl line'], ['Papa', '8', 'd-WM-101', 'Maroon', 3200], ['Bhai', '10', 'd-WM-108', 'Royal blue', 2950]], 5000);
  wed('2026-12-18', 'Imtiyaz Mulla', 1, '2027-01-24', '2027-01-18', [['Dulha', '8', 'd-WM-101', 'Maroon', 3200, 'Name inside the pair'], ['Chacha', '9', 'd-WM-108', 'Royal blue', 2950]], 3000);
  wed('2026-12-22', 'Nandini Rao', 2, '2027-02-06', '2027-01-30', [['Dulhan', '6', 'd-JT-309', 'Bridal red', 2499], ['Didi', '7', 'd-JT-301', 'Pink', 1299], ['Mummy', '6', 'd-JT-305', 'Orange', 1199]], 2000);

  at(T, 9, 50); online.publishAll('st-owner'); online.saveOnlineConfig({ takingOrders: true, delivery: true, deliveryNote: 'Pune city, ₹50', holdHours: 24 }, 'st-owner');
  const vid = (no: string, size: string) => d().variants.find((x) => x.designId === `d-${no}` && x.size === size)!;
  const web = (h: number, m: number, name: string, i: number, method: 'store' | 'delivery', items: [string, string, number][]) => { at(T, h, m); return soft('online', () => { const r = online.placeOrder({ cart: items.map(([no, s, qty]) => ({ variantId: vid(no, s).id, qty, seen: vid(no, s).listPrice })), name, mobile: String(9811100501 + i), method, address: method === 'delivery' ? 'Flat 4, Shanti Nagar, Kothrud, Pune' : '', note: '', consent: true } as never); if (!('order' in r)) throw new Error(r.problems.join()); return r.order; }); };
  const o1 = web(12, 14, 'Ishita Bapat', 0, 'store', [['JT-301', '6', 1]]); if (o1) soft('accept', () => online.acceptOrder(o1.id, 'st-priya'));
  const o2 = web(14, 2, 'Kunal Sethi', 1, 'delivery', [['KP-401', '9', 1], ['RM-201', '9', 1]]); if (o2) soft('accept', () => online.acceptOrder(o2.id, 'st-priya'));
  web(18, 41, 'Tanvi Gokhale', 2, 'store', [['KD-601', '11C', 1], ['KD-604', '12C', 1]]); web(19, 6, 'Rehan Siddiqui', 3, 'delivery', [['WM-101', '9', 1]]);

  at('2026-12-27', 12, 0);
  soft('transfer', () => { const t = useTransfers.getState(); const lines = [vid('KP-401', '8'), vid('KP-401', '9'), vid('SD-501', '8'), vid('JT-301', '6')].map((x) => ({ variantId: x.id, qty: 4 })); const tr = t.request({ from: 'loc-godown', to: 'loc-main', note: 'For the weekend', lines }, 'st-manager'); place('loc-godown'); try { useTransfers.getState().setPicked(tr.id, { count: Object.fromEntries(lines.map((l) => [l.variantId, l.qty])), scans: {} }); useTransfers.getState().dispatch(tr.id, 'Shop tempo', 'st-owner'); } finally { place('loc-main'); } });
  at(T, 11, 20); soft('transfer', () => useTransfers.getState().request({ from: 'loc-godown', to: 'loc-main', note: '', lines: [{ variantId: vid('RM-204', '9').id, qty: 6 }, { variantId: vid('KP-402', '6').id, qty: 5 }] }, 'st-priya'));

  at('2026-12-20', 10, 0);
  soft('offer', () => useOffers.getState().saveOffer({ name: 'New Year Sale, 10% off', type: 'percent', percent: 10, amount: 0, buy: 0, get: 0, categories: ['sandal', 'juti'], minBill: R(999), from: '2026-12-26', to: '2027-01-05', active: true, belowFloor: false }, 'st-owner'));
  soft('offer', () => useOffers.getState().saveOffer({ name: 'Shaadi season, ₹500 off', type: 'flat', percent: 0, amount: R(500), buy: 0, get: 0, categories: ['mojdi'], minBill: R(6000), from: '2026-11-20', to: '2027-02-28', active: true, belowFloor: false }, 'st-owner'));
  soft('offer', () => useOffers.getState().saveOffer({ name: 'Kids: 2 pairs, 1 free', type: 'buy_get', percent: 0, amount: 0, buy: 2, get: 1, categories: ['kids'], minBill: 0, from: '2026-12-15', to: '2027-01-15', active: true, belowFloor: true }, 'st-owner'));

  const ask = (day: string, h: number, w: object) => { at(day, h, int(0, 59)); soft('missed', () => care.addRequest(w as never, 'st-priya')); };
  ask('2026-12-16', 13, { variantId: vid('WM-102', '10').id, name: 'Harish Rao', mobile: '9811100219' }); ask('2026-12-19', 17, { variantId: vid('JT-309', '4').id, name: 'Deepa Menon', mobile: '9811100216' });
  ask('2026-12-21', 12, { designId: 'd-KP-401', size: '11', name: 'Anil Pawar', mobile: '9811100207' }); ask('2026-12-23', 18, { designId: 'd-KP-401', size: '11' }); ask('2026-12-24', 19, { what: 'White sports shoes', size: '9' }); ask('2026-12-26', 16, { designId: 'd-SD-512', size: '3', name: 'Swati Kale', mobile: '9811100224' }); ask(T, 15, { designId: 'd-KP-401', size: '11', name: 'Yusuf Pathan', mobile: '9811100225' });
  const fix = (day: string, i: number, no: string, size: string, kind: string, problem: string, charge: number, due: string, note: string) => { at(day, 13, int(0, 59)); return soft('repair', () => care.addRepair({ kind, name: cust[i]!.name, mobile: cust[i]!.mobile, batchId: d().batches.find((b) => b.variantId === vid(no, size).id)!.id, problem, note, charge: R(charge), dueOn: due } as never, '', 'st-priya')); };
  const PROBLEMS = Object.keys(care.PROBLEMS ?? {}); console.log('problems', PROBLEMS);
  const p = (i: number) => PROBLEMS[i % Math.max(1, PROBLEMS.length)] ?? 'sole';
  const r1 = fix('2026-12-20', 4, 'WM-101', '8', 'repair', p(0), 150, '2026-12-29', 'Sole to be stitched again'); fix('2026-12-26', 7, 'JT-301', '6', 'repair', p(1), 80, '2026-12-30', ''); fix(T, 13, 'KP-401', '9', 'complaint', p(0), 0, '2027-01-02', '');
  if (r1) { at('2026-12-21', 11, 0); soft('repair step', () => care.stepRepair(r1.id, { step: 'sent', sentTo: 'Karigar Mohan' }, 'st-priya')); at(T, 12, 0); soft('repair step', () => care.stepRepair(r1.id, { step: 'ready' }, 'st-priya')); }

  at(T, 13, 30); soft('quote', () => saveQuote({ validUntil: goodUntil(T), name: 'Shree Band Party', mobile: '9811100601', note: '12 members', lines: [{ variantId: vid('RM-204', '8').id, qty: 6, rate: R(880) }, { variantId: vid('RM-204', '9').id, qty: 6, rate: R(880) }] }, 'st-manager'));
  soft('buy', () => useReorder.getState().placeOrder('Kolhapur Leather Co-op', ['7', '8', '9', '10'].map((s) => ({ variantId: vid('KP-401', s).id, qty: 10 })) as never, 'st-manager', { vendorId: v.kolh!, dueOn: '2027-01-03' }));
  at(T, 10, 40); soft('promise', () => addNote({ partyId: cust[5]!.id, by: 'st-manager', kind: 'promise', promisedOn: T, amount: R(2000), note: 'Will pay on Monday' }));
  useCounter.setState({ activeStaffId: 'st-owner', lines: [] } as never); useApprovals.setState({ requests: [] });
  useData.setState((s) => ({ audit: s.audit.slice(0, 120), bills: s.bills.map((b) => ({ ...b, synced: true })) }));

  at(T, 19, 20); quiet = false;
  // Any change writes a store: touch each one.
  const all = import.meta.glob(['../../src/data/*.ts', '!../../src/data/*.test.ts', '!../../src/data/testShop.ts']) as Record<string, () => Promise<Record<string, unknown>>>;
  for (const load of Object.values(all)) for (const s of Object.values(await load())) { const q = s as { persist?: unknown; setState?: (x: object) => void } | null; if (q && typeof q === 'function' && q.persist && q.setState) q.setState({}); }
  writeFileSync('marketing/source/shop.json', JSON.stringify(Object.fromEntries(mem)));
  const today = d().bills.filter((b) => b.billedAt.slice(0, 10) === T);
  console.log([...mem].map(([k, x]) => `${k} ${x.length}`).join('\n'), '\nbills', d().bills.length, 'today', today.length, today.reduce((a, b) => a + b.total, 0) / 100, 'stock', [...stockByBatch(d().movements).values()].reduce((a, b) => a + b, 0));
  console.log('skipped', [...skipped]);
});

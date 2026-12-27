import { formatINR } from '../domain/money';
import type { StaffRole } from '../domain/pricing';
import { compareSizes } from '../domain/sizes';
import { normaliseWord } from '../lib/search';
import { formatDate } from '../lib/util';
import { allVouchers } from './books';
import { drawerCash } from './accounts';
import type { Papers } from './papers';
import { inPeriod, quickPeriod, type Period, type QuickPeriod } from './period';
import { findOpenShift, stockByBatch } from './selectors';
import { EXPENSE_ACCOUNTS, count, groupFacts, namesOf, paymentModes, percent, saleFacts, stockAge, totalFacts, type SaleFact } from './reports';
import type { DataState } from './store';

/*
 * Answers a fixed set of questions by matching words. No AI: a question with a word it does not know
 * is refused, so it never answers something else than what was asked.
 */

type Topic = 'sales' | 'discount' | 'returns' | 'bills' | 'profit' | 'out_of_stock' | 'stock' | 'best' | 'udhaar' | 'cash' | 'upi' | 'expenses' | 'cancelled';

const TOPICS: Record<Topic, { label: string; words: string }> = {
  out_of_stock: { label: 'Sizes that are finished', words: 'khatam khtm finished finish out over nahi खत्म ख़त्म नहीं' },
  discount: { label: 'Discount given', words: 'discount discounts chhoot choot chhut chut छूट डिस्काउंट' },
  returns: { label: 'Returns', words: 'return returns returned wapas wapsi vapas vapsi वापस वापसी रिटर्न' },
  cancelled: { label: 'Cancelled bills', words: 'cancel cancelled canceled radd रद्द कैंसल' },
  profit: { label: 'Profit before expenses', words: 'profit munafa munafaa fayda faayda kamai मुनाफा मुनाफ़ा फायदा कमाई' },
  best: { label: 'Best selling designs', words: 'best top zyada jyada sabse ज्यादा ज़्यादा सबसे' },
  udhaar: { label: 'Udhaar to collect', words: 'udhaar udhar credit baaki baki उधार बाकी बाक़ी' },
  expenses: { label: 'Expenses', words: 'expense expenses kharcha kharch kharche खर्च खर्चा' },
  cash: { label: 'Cash', words: 'cash nakad naqad galla नकद कैश गल्ला' },
  upi: { label: 'UPI', words: 'upi online यूपीआई' },
  bills: { label: 'Number of bills', words: 'bills bill बिल' },
  stock: { label: 'Stock on the shelf', words: 'stock maal bacha bache pada स्टॉक माल बचा बचे' },
  sales: { label: 'Sales', words: 'sale sales sell sold bikri bikree becha beche bika biki bikaa bechi बिक्री सेल बेचा बेची बिका' },
};

const TIMES: { id: QuickPeriod; label: string; re: RegExp }[] = [
  { id: 'last_month', label: 'last month', re: /(?:pichh?le|pichh?la|last|gaye)\s+(?:mahine|mahina|maheene|month)|पिछले\s+महीने/ },
  { id: 'month', label: 'this month', re: /(?:is|iss|this)\s+(?:mahine|mahina|maheene|month)|इस\s+महीने/ },
  { id: 'week', label: 'the last 7 days', re: /(?:is|iss|this|last|pichh?le)\s+(?:hafte|hafta|week)|(?:last|pichh?le)\s+7\s+(?:days|din)|(?:इस|पिछले)\s+हफ्ते/ },
  { id: 'year', label: 'this year, from April', re: /(?:is|iss|this)\s+(?:saal|sal|year)|इस\s+साल/ },
  { id: 'yesterday', label: 'yesterday', re: /(?:^|\s)(?:kal|yesterday|कल)(?=\s|$)/ },
  { id: 'today', label: 'today', re: /(?:^|\s)(?:aaj|aj|today|आज)(?=\s|$)/ },
];

/** Words that carry no meaning of their own. */
const FILLER = new Set(
  ('ne ka ki ke ko mein me mai main se hai hain he h tha thi the kitna kitne kitni kya kaun kaunsa kaunsi konsa konsi kon kis kiska kitnaa hua hui hue gaya gayi gaye ' +
    'diya diye di dia liya aaya aayi aaye raha rahi abhi ab total kul poora pura show me tell give given gave what which who how much many is are was were did does do of in on by for the a an and to from i we our my ' +
    'have has left there any all bika bike wala wale wali size sizes number design designs pair pairs jodi jode joda bhi batao dikhao bata please bhai selling most hamara hamari apna apni kar karo ' +
    'ने का की के को में से है हैं था थी थे कितना कितने कितनी क्या कौन कौनसा कौनसे सा हुआ हुई दिया दिए लिया आया गया गयी साइज नंबर जोड़ी बताओ कुल').split(' '),
);

export type Understanding =
  | { ok: true; topic: Topic; period: QuickPeriod; staffId?: string; designIds?: string[]; what?: string; size?: string; text: string }
  | { ok: false; reason: string };

export function understand(question: string, d: Pick<DataState, 'staff' | 'designs'>): Understanding {
  let q = ` ${question.toLowerCase().replace(/[?!.,।'"]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  if (!q.trim()) return { ok: false, reason: 'Type a question first.' };
  const time = TIMES.find((t) => t.re.test(q));
  if (time) q = q.replace(time.re, ' ');

  let staff: DataState['staff'][number] | undefined;
  for (const s of [...d.staff].sort((a, b) => b.name.length - a.name.length)) {
    const name = ` ${s.name.toLowerCase()} `;
    if (q.includes(name)) {
      if (staff) return { ok: false, reason: `Ask about one person at a time (${staff.name} or ${s.name}).` };
      staff = s;
      q = q.replace(name, ' ');
    }
  }

  const topics = new Set<Topic>();
  const left: string[] = [];
  let size: string | undefined;
  const words = q.trim().split(' ').filter(Boolean);
  for (const w of words) {
    const topic = (Object.keys(TOPICS) as Topic[]).find((t) => TOPICS[t].words.split(' ').includes(w));
    if (topic) topics.add(topic);
    else if (/^\d{1,2}c?$/.test(w)) size = w.toUpperCase();
    else if (!FILLER.has(w)) left.push(w);
  }

  // What is left must name a design, or a kind of footwear.
  let designIds: string[] | undefined;
  if (left.length > 0) {
    const wanted = left.map(normaliseWord);
    const hits = d.designs.filter((x) => {
      const text = `${x.designNo} ${x.name} ${x.category}`.toLowerCase().split(/[\s,()]+/).map(normaliseWord);
      return wanted.every((w) => text.includes(w));
    });
    if (hits.length === 0) return { ok: false, reason: `I do not know "${left.join(' ')}". It is not a staff name in Settings, a design or a word I can answer.` };
    designIds = hits.map((h) => h.id);
  }

  // "sabse zyada discount" asks who gave most, which is another question than the best seller.
  if (topics.has('best')) {
    const others = [...topics].filter((t) => t !== 'best' && t !== 'sales');
    if (others.length > 0) return { ok: false, reason: `I can only find the best selling designs, not the most ${others.map((t) => TOPICS[t].label.toLowerCase()).join(' or ')}. The Staff table shows it.` };
    topics.delete('sales');
  }
  // "kitna maal khatam", "bills cancel", "udhaar bacha": the narrower word decides.
  for (const [narrow, wide] of [['out_of_stock', 'stock'], ['cancelled', 'bills'], ['returns', 'bills'], ['udhaar', 'stock'], ['cash', 'stock'], ['cash', 'sales'], ['upi', 'sales'], ['discount', 'bills'], ['sales', 'bills']] as const) {
    if (topics.has(narrow)) topics.delete(wide);
  }
  if (topics.size === 0) return { ok: false, reason: 'I could not find what you want to know. Use a word like sale, discount, return, udhaar or stock.' };
  if (topics.size > 1) return { ok: false, reason: `Ask one thing at a time: ${[...topics].map((t) => TOPICS[t].label.toLowerCase()).join(' or ')}?` };
  const topic = [...topics][0]!;

  const timed = !['out_of_stock', 'stock', 'udhaar'].includes(topic);
  const bySeller = ['sales', 'discount', 'returns', 'bills', 'profit', 'cancelled', 'best'].includes(topic);
  const byItem = ['sales', 'discount', 'returns', 'profit', 'stock', 'out_of_stock'].includes(topic);
  if (staff && !bySeller) return { ok: false, reason: `${TOPICS[topic].label} is not kept per person, so I cannot answer for ${staff.name}.` };
  if ((designIds || size) && !byItem) return { ok: false, reason: `${TOPICS[topic].label} is not kept per design or size.` };
  if (time && !timed) return { ok: false, reason: `I only know ${TOPICS[topic].label.toLowerCase()} as it is now, not for ${time.label}.` };

  const period = time?.id ?? 'today';
  const text = [
    TOPICS[topic].label,
    staff ? `by ${staff.name}` : '',
    designIds ? `of "${left.join(' ')}"` : '',
    size ? `in size ${size}` : '',
    timed ? (time ? `for ${time.label}` : 'for today (no time was given)') : 'right now',
  ].filter(Boolean).join(' ');
  return {
    ok: true, topic, period, text,
    ...(staff ? { staffId: staff.id } : {}),
    ...(designIds ? { designIds, what: left.join(' ') } : {}),
    ...(size ? { size } : {}),
  };
}

export interface Answer {
  understood: string;
  lines: string[];
}

export function answer(u: Extract<Understanding, { ok: true }>, d: Papers, viewer: StaffRole, today?: string): Answer {
  const p: Period = quickPeriod(u.period, today);
  const names = namesOf(d);
  const inItem = (designId: string, size: string) => (!u.designIds || u.designIds.includes(designId)) && (!u.size || size === u.size);
  const facts = saleFacts(d, p).filter((f: SaleFact) => (!u.staffId || f.staffId === u.staffId) && inItem(f.designId, f.size));
  const t = totalFacts(facts);
  const money = (n: number) => formatINR(n, true);
  const span = p.from === p.to ? formatDate(`${p.from}T12:00:00`) : `${formatDate(`${p.from}T12:00:00`)} to ${formatDate(`${p.to}T12:00:00`)}`;
  const reply = (...lines: string[]): Answer => ({ understood: ['stock', 'out_of_stock', 'udhaar'].includes(u.topic) ? u.text : `${u.text}: ${span}`, lines });
  const mine = <T extends { createdBy: string }>(list: readonly T[]) => list.filter((x) => !u.staffId || x.createdBy === u.staffId);

  switch (u.topic) {
    case 'sales':
      return reply(`${money(t.sales)}, ${count(t.pairs, 'pair')} on ${count(t.bills, 'bill')}${t.returned ? `, after ${count(t.returned, 'pair')} returned` : ''}`);
    case 'discount':
      return reply(`${money(t.discount)}, which is ${percent(t.discount, t.listValue)}% of the price of the pairs sold`);
    case 'returns':
      return reply(`${count(t.returned, 'pair')}, ${money(-facts.filter((f) => f.kind === 'return').reduce((a, f) => a + f.sales, 0))}${u.staffId ? ` (pairs that ${names.staff(u.staffId)} had sold)` : ''}`);
    case 'bills':
      return reply(`${count(mine(d.bills).filter((b) => b.status !== 'cancelled' && inPeriod(b.billedAt, p)).length, 'bill')} made`);
    case 'cancelled': {
      const list = mine(d.bills).filter((b) => b.status === 'cancelled' && inPeriod(b.billedAt, p));
      return reply(`${count(list.length, 'bill')}, ${money(list.reduce((a, b) => a + b.total, 0))}`, ...list.slice(0, 5).map((b) => `${b.billNo}: ${b.cancelReason ?? ''}`));
    }
    case 'profit':
      if (viewer !== 'owner') return reply('Only the owner can see profit.');
      return reply(`${money(t.profit)} after GST and the cost of the pairs, before rent, salary and other expenses`);
    case 'best': {
      const rows = groupFacts(facts, 'design', names).sort((a, b) => b.pairs - a.pairs).filter((r) => r.pairs > 0).slice(0, 5);
      return reply(...(rows.length ? rows.map((r) => `${r.label}: ${count(r.pairs, 'pair')}, ${money(r.sales)}`) : ['Nothing was sold.']));
    }
    case 'udhaar': {
      const books = allVouchers(d);
      const owed = d.parties
        .map((x) => ({ x, due: books.reduce((a, v) => a + v.lines.reduce((s, l) => s + (l.account === 'debtors' && l.partyId === x.id ? l.amount : 0), 0), 0) }))
        .filter((r) => r.due > 0)
        .sort((a, b) => b.due - a.due);
      return reply(`${money(owed.reduce((a, r) => a + r.due, 0))} from ${count(owed.length, 'customer')}`, ...owed.slice(0, 5).map((r) => `${r.x.name}: ${money(r.due)}`));
    }
    case 'cash': {
      const cash = paymentModes(d, p).find((m) => m.mode === 'cash');
      const drawer = !d.drawers && u.period === 'today' && findOpenShift(d.shifts) ? drawerCash(d) : null;
      return reply(
        `${money(cash?.net ?? 0)} in cash from bills, less cash given back`,
        ...(drawer !== null ? [`The drawer should have ${money(drawer)} now`] : []),
        ...(u.period === 'today' ? (d.drawers ?? []) : []).map((x) => `The drawer of ${x.name} should have ${money(x.cash)} now`),
      );
    }
    case 'upi':
      return reply(`${money(paymentModes(d, p).find((m) => m.mode === 'upi')?.net ?? 0)} by UPI from bills`);
    case 'expenses': {
      const sum = allVouchers(d).filter((v) => inPeriod(v.at, p)).flatMap((v) => v.lines).filter((l) => EXPENSE_ACCOUNTS.includes(l.account)).reduce((a, l) => a + l.amount, 0);
      return reply(`${money(sum)} on rent, electricity, transport, salary, commission and other expenses`);
    }
    case 'stock': {
      const stock = stockByBatch(d.movements);
      const variants = new Map(d.variants.map((v) => [v.id, v]));
      const pairs = d.batches.reduce((a, b) => {
        const v = variants.get(b.variantId);
        return v && inItem(v.designId, v.size) ? a + Math.max(0, stock.get(b.id) ?? 0) : a;
      }, 0);
      const old = u.designIds || u.size ? 0 : (stockAge(d).bands.at(-1)?.pairs ?? 0);
      return reply(`${count(pairs, 'pair')} in all stores together`, ...(old ? [`${old} of them are older than 180 days`] : []));
    }
    case 'out_of_stock': {
      const stock = stockByBatch(d.movements);
      const byVariant = new Map<string, number>();
      for (const b of d.batches) byVariant.set(b.variantId, (byVariant.get(b.variantId) ?? 0) + (stock.get(b.id) ?? 0));
      const gone = d.designs.flatMap((design) => {
        if (u.designIds && !u.designIds.includes(design.id)) return [];
        const sizes = d.variants
          .filter((v) => v.designId === design.id && inItem(design.id, v.size) && (byVariant.get(v.id) ?? 0) <= 0)
          .sort((a, b) => compareSizes(a.size, b.size));
        return sizes.length ? [`${design.designNo} ${design.name}: ${sizes.map((v) => (v.colour ? `${v.size} ${v.colour}` : v.size)).join(', ')}`] : [];
      });
      return reply(...(gone.length ? gone : ['No size is finished. Every size has at least one pair in some store.']));
    }
  }
}

export const EXAMPLE_QUESTIONS = ['aaj ki sale', 'is mahine kitna discount diya', 'kaunsa size khatam hai', 'sabse zyada kya bika', 'udhaar kitna baaki hai', 'yesterday returns'];

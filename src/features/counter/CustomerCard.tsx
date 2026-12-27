import { Cake } from 'lucide-react';
import { Modal } from '../../components/ui';
import { useCare } from '../../data/care';
import { useCounterWork } from '../../data/counterWork';
import { itemText } from '../../data/quotes';
import { localDay } from '../../data/purchase';
import { useData } from '../../data/store';
import type { Variant } from '../../data/types';
import { formatINR } from '../../domain/money';
import { LANGUAGES } from '../../lang/say';
import { formatDate } from '../../lib/util';
import { keepLanguage } from '../../live/actions/counterWork';
import type { Bought } from '../../live/actions/selling';
import type { CustomerAccount } from './CustomerBox';

export const birthdayToday = (birthday: string | undefined): boolean => Boolean(birthday) && birthday!.slice(-5) === localDay().slice(-5);

/** All the counter may know about one customer, on one card. */
export function CustomerCard({ account, bought, size, staffId, onAdd, onClose }: { account: CustomerAccount; bought: readonly Bought[]; size: string | undefined; staffId: string; onAdd: (variantId: string) => void; onClose: () => void }) {
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const party = account.party!;
  const language = useCounterWork((s) => s.languages[party.id] ?? 'en');
  const waits = useCare((s) => s.requests).filter((r) => party.mobile && r.mobile === party.mobile && !r.outcome);
  const repairs = useCare((s) => s.repairs).filter((r) => party.mobile && r.mobile === party.mobile && !r.closedAt);
  const known = bought.filter((b) => variants.some((v: Variant) => v.id === b.variantId));
  const sizes = Object.entries(party.sizes ?? {});
  const fact = (label: string, value: string, bad = false) => (
    <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">{label}</div><div className={`num font-bold ${bad ? 'text-rose-700' : ''}`}>{value}</div></div>
  );
  return (
    <Modal title="Customer card" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div>
          <p className="text-lg font-bold">{party.name}</p>
          <p className="num text-slate-600">{party.mobile}</p>
          {birthdayToday(party.birthday) ? <p className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-pink-100 px-2 py-1 font-semibold text-pink-800"><Cake size={15} /> Birthday today</p> : null}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {fact('Udhaar', formatINR(account.owes), account.owes > 0)}
          {fact('Udhaar limit', party.creditLimit ? formatINR(party.creditLimit, true) : 'None')}
          {fact('Points', String(account.points))}
          {fact('Usual size', size ?? 'Not known yet')}
          {fact('Birthday', party.birthday ? formatDate(`${party.birthday}T12:00:00`).replace(/ \d{4}$/, '') : 'Not known yet')}
          {fact('Sizes of the family', sizes.length > 0 ? sizes.map(([n, s]) => `${n} ${s}`).join(', ') : 'Not known yet')}
        </div>
        {waits.length > 0 || repairs.length > 0 ? (
          <ul className="rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
            {waits.length > 0 ? <li>Waits for {waits.length} size(s) that were not here</li> : null}
            {repairs.map((r) => <li key={r.id}>{r.no}: a pair is here for repair</li>)}
          </ul>
        ) : null}
        <section aria-label="Bought before">
          <h3 className="mb-1 font-semibold">Bought before</h3>
          {known.length === 0 ? <p className="text-slate-500">Nothing yet, or no internet.</p> : (
            <ul className="divide-y divide-slate-100">
              {known.map((b, i) => (
                <li key={i} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0"><span className="block truncate">{itemText(b.variantId, { designs, variants })}</span><span className="num text-xs text-slate-500">{formatDate(b.at)}, {formatINR(b.price, true)}</span></span>
                  <button type="button" className="shrink-0 font-semibold text-brand-700 hover:underline" onClick={() => { onAdd(b.variantId); onClose(); }}>Add</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Language of the bill">
          <h3 className="mb-1.5 font-semibold">Language of the bill</h3>
          <BillLanguage value={language} onChange={(id) => void keepLanguage(party.id, id, staffId)} />
        </section>
      </div>
    </Modal>
  );
}

export function BillLanguage({ value, onChange }: { value: string; onChange: (id: (typeof LANGUAGES)[number]['id']) => void }) {
  return (
    <div role="group" aria-label="Language of the bill" className="flex gap-1.5">
      {LANGUAGES.map((l) => <button key={l.id} type="button" lang={l.id} aria-pressed={value === l.id} onClick={() => onChange(l.id)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${value === l.id ? 'bg-brand-700 text-white' : 'ring-1 ring-slate-300 hover:bg-slate-50'}`}>{l.name}</button>)}
    </div>
  );
}

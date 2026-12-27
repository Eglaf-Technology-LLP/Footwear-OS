import { useEffect, useMemo, useState } from 'react';
import { Cake, IdCard, UserPlus } from 'lucide-react';
import { attempt } from '../../components/kit';
import { Button } from '../../components/ui';
import { allVouchers } from '../../data/books';
import { codeOf, useCounterWork } from '../../data/counterWork';
import { LIVE } from '../../data/mode';
import { useOffers } from '../../data/offerStore';
import { useCounter, useData } from '../../data/store';
import { usualSize } from '../../data/fillCart';
import { itemText } from '../../data/quotes';
import type { CreditNote, Party } from '../../data/types';
import { partyBalance } from '../../domain/ledger';
import { hasServerPoints, loyaltyPoints } from '../../domain/loyalty';
import { formatINR, type Paise } from '../../domain/money';
import { formatDate, isValidMobile } from '../../lib/util';
import { lastBought, type Bought } from '../../live/actions/selling';
import { useLive } from '../../live/engine';
import { inputClass } from '../stockin/Field';
import { birthdayToday, CustomerCard } from './CustomerCard';

export function findCustomer(parties: readonly Party[], mobile: string): Party | undefined {
  if (!isValidMobile(mobile)) return undefined;
  return parties.find((p) => p.mobile === mobile && p.kind === 'customer') ?? parties.find((p) => p.mobile === mobile && p.kind === 'retailer');
}

export interface CustomerAccount {
  party: Party | undefined;
  owes: Paise;
  points: number;
}

export function useCustomerAccount(mobile: string): CustomerAccount {
  const data = useData();
  return useMemo(() => {
    const party = findCustomer(data.parties, mobile);
    if (!party) return { party, owes: 0, points: 0 };
    return {
      party,
      owes: partyBalance(allVouchers(data), party.id),
      // Live, this device holds only recent bills, so points need the count of the server.
      points: LIVE && !hasServerPoints() ? 0 : loyaltyPoints(data.bills, data.salesReturns, party.id).balance,
    };
  }, [data, mobile]);
}

/** The credit note typed at the counter, and whether it can still pay for something. */
export function useCreditNote(): { typed: string; found: CreditNote | undefined; usable: CreditNote | null } {
  const notes = useData((s) => s.creditNotes);
  const typed = useCounter((s) => s.creditNoteNo).trim().toUpperCase();
  const found = typed ? notes.find((n) => n.no === typed) : undefined;
  return { typed, found, usable: found && found.amount > found.used && found.expiresAt > new Date().toISOString() ? found : null };
}

/** Who is buying: what they owe, their points, and the credit note they brought. */
export function CustomerBox({
  mobile,
  account,
  points,
  onPoints,
  onAdd,
}: {
  mobile: string;
  account: CustomerAccount;
  points: number;
  onPoints: (n: number) => void;
  onAdd: (variantId: string) => void;
}) {
  const notes = useData((s) => s.creditNotes);
  const saveParty = useData((s) => s.saveParty);
  const noteNo = useCounter((s) => s.creditNoteNo);
  const setNoteNo = useCounter((s) => s.setCreditNoteNo);
  const activeId = useCounter((s) => s.activeStaffId);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { typed, found, usable } = useCreditNote();
  const offers = useOffers((s) => s.offers);
  const codes = useCounterWork((s) => s.codes);
  const hasCodes = offers.some((o) => o.active && codeOf(o, codes));
  const coupon = Boolean(typed) && offers.some((o) => codeOf(o, codes) === typed);

  const { party } = account;
  const offline = useLive((s) => LIVE && !s.online);
  return (
    <div className="space-y-2 text-sm">
      {party ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-semibold">{party.name}</span>
          {account.owes > 0 ? <span className="num text-rose-700">Owes {formatINR(account.owes)}</span> : null}
          {birthdayToday(party.birthday) ? <span className="inline-flex items-center gap-1 font-semibold text-pink-700"><Cake size={13} /> Birthday today</span> : null}
          {party.sizes ? <span className="text-slate-500">Sizes: {Object.entries(party.sizes).map(([n, s]) => `${n} ${s}`).join(', ')}</span> : null}
          {account.points > 0 && offline ? <span className="text-slate-500">{account.points} points, usable when the internet is back</span> : null}
          {account.points > 0 && (!offline || points > 0) ? (
            <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => onPoints(points ? 0 : account.points)}>
              {points ? 'Do not use points' : `Use ${account.points} points (₹${account.points})`}
            </button>
          ) : null}
        </div>
      ) : isValidMobile(mobile) && activeId ? (
        <div className="flex gap-1.5">
          <input
            aria-label="Customer name"
            className={`${inputClass} py-1.5`}
            placeholder="New customer: name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            aria-label="Save customer"
            onClick={() => {
              if (attempt((m) => setError(m), () => void saveParty({ kind: 'customer', name, mobile }, activeId))) {
                setName('');
                setError(null);
              }
            }}
          >
            <UserPlus size={16} />
          </Button>
        </div>
      ) : null}
      {party ? <LastPairs key={party.id} account={account} staffId={activeId} onAdd={onAdd} /> : null}
      {error ? <p className="text-xs font-medium text-rose-700">{error}</p> : null}
      {notes.some((n) => n.amount > n.used) || hasCodes || noteNo ? (
        <div className="flex items-center gap-2">
          <input
            aria-label="Credit note, gift voucher or coupon"
            className={`num ${inputClass} py-1.5 uppercase placeholder:normal-case`}
            placeholder="Credit note, gift voucher or coupon"
            value={noteNo}
            onChange={(e) => setNoteNo(e.target.value)}
          />
          {typed ? (
            <span className={`num shrink-0 text-xs font-medium ${usable || coupon ? 'text-emerald-700' : 'text-rose-700'}`}>
              {usable ? `${formatINR(usable.amount - usable.used)} left` : coupon ? 'Coupon' : found ? 'Used or expired' : 'Not found'}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}


/** What this customer bought last, and the usual size. It comes when it comes; billing does not wait for it. */
function LastPairs({ account, staffId, onAdd }: { account: CustomerAccount; staffId: string | null; onAdd: (variantId: string) => void }) {
  const party = account.party!;
  const [card, setCard] = useState(false);
  const designs = useData((s) => s.designs);
  const variants = useData((s) => s.variants);
  const [bought, setBought] = useState<Bought[]>([]);
  useEffect(() => {
    let gone = false;
    void lastBought(party.id).then((b) => !gone && setBought(b));
    return () => void (gone = true);
  }, [party.id]);
  const known = bought.filter((b) => variants.some((v) => v.id === b.variantId));
  const size = usualSize(known, variants);
  return (
    <div className="text-xs text-slate-600">
      <button type="button" className="mb-1 inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline" onClick={() => setCard(true)}><IdCard size={14} /> Customer card</button>
      {card && staffId ? <CustomerCard account={account} bought={bought} size={size} staffId={staffId} onAdd={onAdd} onClose={() => setCard(false)} /> : null}
      {known.length > 0 ? <><br /><span className="font-semibold">Bought last{size ? `, mostly size ${size}` : ''}:</span></> : null}
      <ul>
        {known.slice(0, 3).map((b, i) => (
          <li key={i} className="flex items-center justify-between gap-2">
            <span className="truncate">{itemText(b.variantId, { designs, variants })}</span>
            <span className="num shrink-0">{formatDate(b.at)}, {formatINR(b.price, true)} <button type="button" className="font-semibold text-brand-700 hover:underline" aria-label={`Add ${itemText(b.variantId, { designs, variants })} again`} onClick={() => onAdd(b.variantId)}>Add</button></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
